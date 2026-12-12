import type { NextApiRequest, NextApiResponse } from 'next';

import { Readable } from 'node:stream';
import { afterEach, describe, expect, it, vi } from 'vitest';

import handler, { MAX_REPORT_BODY_BYTES } from '../pages/api/csp-report';

function call(method: string, body = '', headers: Record<string, string> = {}) {
  const req = Object.assign(Readable.from(body ? [Buffer.from(body)] : []), {
    method,
    headers,
  }) as unknown as NextApiRequest;
  const sent: { status?: number; headers: Record<string, string> } = { headers: {} };
  const res = {
    setHeader(name: string, value: string) {
      sent.headers[name.toLowerCase()] = value;
    },
    status(code: number) {
      sent.status = code;
      return res;
    },
    end() {
      return res;
    },
  } as unknown as NextApiResponse;
  return handler(req, res).then(() => sent);
}

const report = JSON.stringify({
  'csp-report': {
    'document-uri': 'https://app.example.org/x?t=1',
    'violated-directive': 'img-src',
  },
});

afterEach(() => vi.restoreAllMocks());

describe('/api/csp-report', () => {
  it('logs a report without its query string and answers 204', async () => {
    const warn = vi.spyOn(console, 'warn').mockImplementation(() => {});
    const sent = await call('POST', report, { 'content-type': 'application/csp-report' });
    expect(sent.status).toBe(204);
    expect(warn).toHaveBeenCalledTimes(1);
    const line = JSON.parse(warn.mock.calls[0][0] as string);
    expect(line).toMatchObject({
      event: 'csp-violation',
      documentUri: 'https://app.example.org/x',
      directive: 'img-src',
    });
  });

  it('only accepts POST', async () => {
    const sent = await call('GET');
    expect(sent.status).toBe(405);
    expect(sent.headers.allow).toBe('POST');
  });

  it('refuses bodies over the cap, declared or streamed', async () => {
    const big = 'x'.repeat(MAX_REPORT_BODY_BYTES + 1);
    expect((await call('POST', big, { 'content-length': String(big.length) })).status).toBe(413);
    expect((await call('POST', big)).status).toBe(413);
  });

  it('throttles logging under a flood', async () => {
    const warn = vi.spyOn(console, 'warn').mockImplementation(() => {});
    for (let i = 0; i < 100; i += 1) await call('POST', report);
    expect(warn.mock.calls.length).toBeLessThanOrEqual(60);
  });
});
