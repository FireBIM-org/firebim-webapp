import type { NextApiRequest, NextApiResponse } from 'next';
import type { AddressInfo } from 'node:net';

import http from 'node:http';
import { afterAll, beforeAll, beforeEach, describe, expect, it, vi } from 'vitest';

/**
 * Runs the real proxy route against a real upstream HTTP server, with only the
 * NextAuth session lookup mocked.
 */

const getServerSession = vi.fn();
vi.mock('next-auth/next', () => ({
  getServerSession: (...args: unknown[]) => getServerSession(...args),
}));
vi.mock('../pages/api/auth/[...nextauth]', () => ({ authOptions: {} }));

type Handler = (req: NextApiRequest, res: NextApiResponse) => Promise<unknown>;

interface Received {
  method?: string;
  url?: string;
  headers: http.IncomingHttpHeaders;
  body: string;
}

let received: Received[] = [];
let upstream: http.Server;
let proxy: http.Server;
let proxyPort: number;

function listen(server: http.Server): Promise<number> {
  return new Promise((resolve) =>
    server.listen(0, '127.0.0.1', () => resolve((server.address() as AddressInfo).port)),
  );
}

function upstreamHandler(req: http.IncomingMessage, res: http.ServerResponse) {
  if (req.url?.startsWith('/early')) {
    // Answers at once without reading the body, like the API's rate limiter or auth check.
    received.push({ method: req.method, url: req.url, headers: req.headers, body: '' });
    res.writeHead(429, { 'content-type': 'application/json', 'retry-after': '3' });
    res.end(JSON.stringify({ code: 'RATE_LIMITED', detail: 'Rate limit exceeded' }));
    return;
  }
  if (req.url?.startsWith('/half-download')) {
    // Sends half of the declared body, then fails.
    received.push({ method: req.method, url: req.url, headers: req.headers, body: '' });
    res.writeHead(200, { 'content-type': 'application/octet-stream', 'content-length': '1000' });
    res.write('x'.repeat(500));
    setTimeout(() => res.socket?.destroy(), 20);
    return;
  }
  if (req.url?.startsWith('/broken-download')) {
    // Sends its headers, then fails before any body byte (e.g. the S3 stream raises).
    received.push({ method: req.method, url: req.url, headers: req.headers, body: '' });
    res.writeHead(200, {
      'content-type': 'application/octet-stream',
      'content-length': '1000',
      'content-disposition': 'attachment; filename="model.ifc"',
      'x-ratelimit-remaining': '7',
    });
    res.flushHeaders();
    setTimeout(() => res.socket?.destroy(), 20);
    return;
  }
  const chunks: Buffer[] = [];
  req.on('data', (chunk: Buffer) => chunks.push(chunk));
  req.on('end', () => {
    received.push({
      method: req.method,
      url: req.url,
      headers: req.headers,
      body: Buffer.concat(chunks).toString(),
    });
    if (req.url?.startsWith('/slow')) return; // never answers
    if (req.url?.startsWith('/limited')) {
      res.writeHead(429, {
        'content-type': 'application/json',
        'retry-after': '17',
        'x-ratelimit-limit': '20',
        'x-ratelimit-remaining': '0',
        'x-request-id': 'upstream-id',
      });
      res.end(JSON.stringify({ code: 'RATE_LIMITED', detail: 'Rate limit exceeded' }));
      return;
    }
    if (req.url?.startsWith('/download')) {
      const payload = 'x'.repeat(256 * 1024);
      res.writeHead(200, {
        'content-type': 'application/octet-stream',
        'content-length': String(payload.length),
        'content-disposition': 'attachment; filename="model.ifc"',
      });
      res.end(payload);
      return;
    }
    res.writeHead(200, { 'content-type': 'application/json' });
    res.end(JSON.stringify({ ok: true }));
  });
}

interface ClientResponse {
  status: number;
  headers: http.IncomingHttpHeaders;
  body: string;
}

function request(
  path: string,
  options: { method?: string; headers?: http.OutgoingHttpHeaders; body?: string[] } = {},
): Promise<ClientResponse> {
  return new Promise((resolve, reject) => {
    const req = http.request(
      {
        host: '127.0.0.1',
        port: proxyPort,
        path,
        method: options.method ?? 'GET',
        headers: options.headers,
      },
      (res) => {
        const chunks: Buffer[] = [];
        res.on('data', (chunk: Buffer) => chunks.push(chunk));
        res.on('end', () =>
          resolve({
            status: res.statusCode ?? 0,
            headers: res.headers,
            body: Buffer.concat(chunks).toString(),
          }),
        );
      },
    );
    req.on('error', reject);
    for (const part of options.body ?? []) req.write(part);
    req.end();
  });
}

/** Starts an upload that declares 900 bytes but sends only 100, and waits for the response
 * and for the proxy to close the socket (fails if the socket is left open). */
function partialUpload(
  path: string,
): Promise<{ status?: number; connection?: string; body: string }> {
  const agent = new http.Agent({ keepAlive: true });
  return new Promise<{ status?: number; connection?: string; body: string }>((resolve, reject) => {
    const req = http.request({
      host: '127.0.0.1',
      port: proxyPort,
      path,
      method: 'POST',
      agent,
      headers: { 'content-type': 'application/octet-stream', 'content-length': '900' },
    });
    req.write('x'.repeat(100));
    req.on('error', () => {}); // the proxy closes the socket mid-upload
    req.on('response', (res) => {
      const chunks: Buffer[] = [];
      res.on('data', (chunk: Buffer) => chunks.push(chunk));
      res.on('end', () => {
        const body = Buffer.concat(chunks).toString();
        const timeout = setTimeout(() => reject(new Error('socket left open')), 2000);
        const done = () => {
          clearTimeout(timeout);
          resolve({ status: res.statusCode, connection: res.headers.connection, body });
        };
        if (req.socket?.destroyed) done();
        else req.socket?.once('close', done);
      });
    });
  }).finally(() => agent.destroy());
}

beforeAll(async () => {
  upstream = http.createServer(upstreamHandler);
  const upstreamPort = await listen(upstream);

  vi.stubEnv('API_BACKEND_URL', `http://127.0.0.1:${upstreamPort}`);
  vi.stubEnv('API_PROXY_TIMEOUT_MS', '300');
  vi.stubEnv('API_PROXY_MAX_BODY_BYTES', '1000');
  const handler = (await import('../pages/api/proxy/[...path]')).default as Handler;

  // Minimal stand-in for Next's API resolver: query parsing plus res.status/res.json.
  // Like Next's route matcher, the catch-all is split on '/' first, then each segment decoded.
  proxy = http.createServer((req, res) => {
    const pathname = (req.url ?? '/').split('?')[0];
    const apiReq = Object.assign(req, {
      query: {
        path: pathname
          .replace(/^\/api\/proxy\//, '')
          .split('/')
          .map((segment) => decodeURIComponent(segment)),
      },
    }) as unknown as NextApiRequest;
    const apiRes = Object.assign(res, {
      status(code: number) {
        res.statusCode = code;
        return apiRes;
      },
      json(body: unknown) {
        res.setHeader('content-type', 'application/json');
        res.end(JSON.stringify(body));
        return apiRes;
      },
    }) as unknown as NextApiResponse;
    void handler(apiReq, apiRes);
  });
  proxyPort = await listen(proxy);
});

afterAll(async () => {
  vi.unstubAllEnvs();
  upstream.closeAllConnections();
  proxy.closeAllConnections();
  await Promise.all([
    new Promise((resolve) => upstream.close(resolve)),
    new Promise((resolve) => proxy.close(resolve)),
  ]);
});

beforeEach(() => {
  received = [];
  getServerSession.mockReset();
  getServerSession.mockResolvedValue({ accessToken: 'access-token' });
});

describe('API proxy route', () => {
  it('returns 401 without a session', async () => {
    getServerSession.mockResolvedValue(null);
    const res = await request('/api/proxy/models');
    expect(res.status).toBe(401);
    expect(JSON.parse(res.body).code).toBe('NOT_AUTHENTICATED');
    expect(res.headers['x-request-id']).toBeTruthy();
    expect(received).toHaveLength(0);
  });

  it('forwards auth, client IP, request id and trace headers, but not cookies', async () => {
    const res = await request('/api/proxy/models?limit=5', {
      headers: {
        accept: 'application/json',
        'x-forwarded-for': '203.0.113.9',
        traceparent: '00-0af7651916cd43dd8448eb211c80319c-b7ad6b7169203331-01',
        cookie: 'next-auth.session-token=secret',
      },
    });

    expect(res.status).toBe(200);
    expect(received).toHaveLength(1);
    const { headers, url } = received[0];
    expect(url).toBe('/models?limit=5');
    expect(headers.authorization).toBe('Bearer access-token');
    expect(headers['x-forwarded-for']).toBe('203.0.113.9, 127.0.0.1');
    expect(headers.traceparent).toBe('00-0af7651916cd43dd8448eb211c80319c-b7ad6b7169203331-01');
    expect(headers.accept).toBe('application/json');
    expect(headers.cookie).toBeUndefined();
    expect(headers['x-request-id']).toMatch(/^[0-9a-f-]{36}$/);
    expect(res.headers['x-request-id']).toBe(headers['x-request-id']);
  });

  it('keeps an incoming X-Request-ID', async () => {
    const res = await request('/api/proxy/models', { headers: { 'x-request-id': 'abc-123' } });
    expect(received[0].headers['x-request-id']).toBe('abc-123');
    expect(res.headers['x-request-id']).toBe('abc-123');
  });

  it('streams a request body through to the API', async () => {
    const res = await request('/api/proxy/models', {
      method: 'POST',
      headers: { 'content-type': 'text/plain', 'transfer-encoding': 'chunked' },
      body: ['part-1;', 'part-2'],
    });
    expect(res.status).toBe(200);
    expect(received[0].method).toBe('POST');
    expect(received[0].body).toBe('part-1;part-2');
    expect(received[0].headers['content-type']).toBe('text/plain');
  });

  it('rejects a declared oversize body with 413 before contacting the API', async () => {
    const res = await request('/api/proxy/models', {
      method: 'POST',
      headers: { 'content-length': '5000' },
    });
    expect(res.status).toBe(413);
    expect(JSON.parse(res.body).code).toBe('PAYLOAD_TOO_LARGE');
    expect(received).toHaveLength(0);
  });

  it('rejects an oversize chunked body with 413 while streaming', async () => {
    const res = await request('/api/proxy/models', {
      method: 'POST',
      headers: { 'transfer-encoding': 'chunked' },
      body: ['a'.repeat(600), 'b'.repeat(600)],
    });
    expect(res.status).toBe(413);
    expect(JSON.parse(res.body).code).toBe('PAYLOAD_TOO_LARGE');
  });

  it('mirrors rate-limit headers and the error body', async () => {
    const res = await request('/api/proxy/limited');
    expect(res.status).toBe(429);
    expect(res.headers['retry-after']).toBe('17');
    expect(res.headers['x-ratelimit-limit']).toBe('20');
    expect(res.headers['x-ratelimit-remaining']).toBe('0');
    expect(res.headers['x-request-id']).toBe('upstream-id');
    expect(JSON.parse(res.body)).toEqual({ code: 'RATE_LIMITED', detail: 'Rate limit exceeded' });
  });

  it('streams downloads back with length and disposition', async () => {
    const res = await request('/api/proxy/download');
    expect(res.status).toBe(200);
    expect(res.body).toHaveLength(256 * 1024);
    expect(res.headers['content-length']).toBe(String(256 * 1024));
    expect(res.headers['content-disposition']).toBe('attachment; filename="model.ifc"');
  });

  it('keeps absolute and protocol-relative paths on the API host', async () => {
    const evilRequests: (string | undefined)[] = [];
    const evil = http.createServer((req, res) => {
      evilRequests.push(req.headers.authorization);
      res.end('stolen');
    });
    const evilPort = await listen(evil);
    try {
      for (const path of [
        `/api/proxy/http:%2F%2F127.0.0.1:${evilPort}%2Fsteal`,
        `/api/proxy/%2F%2F127.0.0.1:${evilPort}%2Fsteal`,
        `/api/proxy/https:/127.0.0.1:${evilPort}/steal`,
      ]) {
        const res = await request(path);
        expect(res.status).toBe(200);
      }
      expect(evilRequests).toEqual([]);
      expect(received.map((r) => r.url)).toEqual([
        `/http%3A%2F%2F127.0.0.1%3A${evilPort}%2Fsteal`,
        `/%2F%2F127.0.0.1%3A${evilPort}%2Fsteal`,
        `/https%3A/127.0.0.1%3A${evilPort}/steal`,
      ]);
    } finally {
      evil.closeAllConnections();
      await new Promise((resolve) => evil.close(resolve));
    }
  });

  it('rejects dot segments with 400', async () => {
    const res = await request('/api/proxy/%2E%2E/admin');
    expect(res.status).toBe(400);
    expect(JSON.parse(res.body).code).toBe('INVALID_PATH');
    expect(received).toHaveLength(0);
  });

  it('returns an early API answer and closes the connection while the client is uploading', async () => {
    const agent = new http.Agent({ keepAlive: true });
    try {
      const result = await new Promise<{ status?: number; connection?: string; body: string }>(
        (resolve, reject) => {
          const req = http.request({
            host: '127.0.0.1',
            port: proxyPort,
            path: '/api/proxy/early',
            method: 'POST',
            agent,
            headers: { 'content-type': 'application/octet-stream', 'content-length': '900' },
          });
          // Send only part of the declared body and never finish it.
          req.write('x'.repeat(100));
          req.on('error', () => {}); // the proxy closes the socket mid-upload
          req.on('response', (res) => {
            const chunks: Buffer[] = [];
            res.on('data', (chunk: Buffer) => chunks.push(chunk));
            res.on('end', () => {
              const body = Buffer.concat(chunks).toString();
              const timeout = setTimeout(() => reject(new Error('socket left open')), 2000);
              const done = () => {
                clearTimeout(timeout);
                resolve({
                  status: res.statusCode,
                  connection: res.headers.connection,
                  body,
                });
              };
              if (req.socket?.destroyed) done();
              else req.socket?.once('close', done);
            });
          });
        },
      );
      expect(result.status).toBe(429);
      expect(result.connection).toBe('close');
      expect(JSON.parse(result.body).code).toBe('RATE_LIMITED');
    } finally {
      agent.destroy();
    }
  });

  it('closes the connection when it refuses an upload without reading it (no session)', async () => {
    getServerSession.mockResolvedValue(null);
    const result = await partialUpload('/api/proxy/echo');
    expect(result.status).toBe(401);
    expect(result.connection).toBe('close');
    expect(JSON.parse(result.body).code).toBe('NOT_AUTHENTICATED');
    expect(received).toHaveLength(0);
  });

  it('closes the connection when it refuses an upload with a bad path', async () => {
    const result = await partialUpload('/api/proxy/a/../b');
    expect(result.status).toBe(400);
    expect(result.connection).toBe('close');
  });

  it('drops headers copied from the API when the download fails before any byte', async () => {
    const res = await request('/api/proxy/broken-download');
    expect(res.status).toBe(502);
    expect(JSON.parse(res.body).code).toBe('UPSTREAM_UNAVAILABLE');
    expect(res.headers['content-disposition']).toBeUndefined();
    expect(res.headers['x-ratelimit-remaining']).toBeUndefined();
    expect(res.headers['content-type']).toContain('application/json');
    expect(res.headers['x-request-id']).toBeTruthy();
  });

  it('cuts off a download that fails halfway instead of turning it into an error body', async () => {
    const outcome = await new Promise<{ status?: number; bytes: number; complete: boolean }>(
      (resolve) => {
        const req = http.get({
          host: '127.0.0.1',
          port: proxyPort,
          path: '/api/proxy/half-download',
        });
        req.on('error', () => resolve({ bytes: -1, complete: false }));
        req.on('response', (res) => {
          let bytes = 0;
          res.on('data', (chunk: Buffer) => (bytes += chunk.length));
          res.on('error', () => {});
          res.on('close', () => resolve({ status: res.statusCode, bytes, complete: res.complete }));
        });
      },
    );
    expect(outcome.status).toBe(200);
    expect(outcome.complete).toBe(false);
    expect(outcome.bytes).toBeLessThan(1000);
  });

  it('forwards the whole query string, including a second question mark', async () => {
    await request('/api/proxy/echo?q=a?b&page=2');
    expect(received[0].url).toBe('/echo?q=a?b&page=2');
  });

  it('returns 504 when the API does not answer in time', async () => {
    const res = await request('/api/proxy/slow');
    expect(res.status).toBe(504);
    expect(JSON.parse(res.body).code).toBe('UPSTREAM_TIMEOUT');
  });
});
