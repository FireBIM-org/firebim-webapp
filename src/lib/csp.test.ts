import { describe, expect, it } from 'vitest';

import { buildCsp, createNonce, originOf } from './csp';

function directives(csp: string): Record<string, string[]> {
  return Object.fromEntries(
    csp.split('; ').map((part) => {
      const [name, ...values] = part.split(' ');
      return [name, values];
    }),
  );
}

const production = {
  nonce: 'abc123==',
  apiUrl: 'https://api.firebim.org',
  issuerUrl: 'https://auth.firebim.org/realms/firebim',
};

describe('buildCsp', () => {
  it('allows scripts only by nonce, without unsafe-inline or eval', () => {
    const csp = directives(buildCsp(production));
    expect(csp['script-src']).toEqual([
      "'nonce-abc123=='",
      "'strict-dynamic'",
      "'wasm-unsafe-eval'",
      "'self'",
      'https://cloud.umami.is',
    ]);
    expect(csp['script-src']).not.toContain("'unsafe-inline'");
    expect(csp['script-src']).not.toContain("'unsafe-eval'");
    expect(csp['object-src']).toEqual(["'none'"]);
    expect(csp['base-uri']).toEqual(["'self'"]);
  });

  it('adds unsafe-eval only for the development server', () => {
    expect(directives(buildCsp({ ...production, dev: true }))['script-src']).toContain(
      "'unsafe-eval'",
    );
  });

  it('connects only to the app, the configured API and issuer origins, and Umami', () => {
    const csp = directives(buildCsp(production));
    expect(csp['connect-src']).toEqual([
      "'self'",
      'blob:',
      'data:',
      'https://api.firebim.org',
      'https://auth.firebim.org',
      'https://cloud.umami.is',
      'https://api-gateway.umami.dev',
    ]);
    expect(csp['frame-src']).toEqual(["'self'", 'https://auth.firebim.org']);
  });

  it('leaves out addresses that are not configured', () => {
    const csp = directives(buildCsp({ nonce: 'n', apiUrl: '', issuerUrl: '' }));
    expect(csp['connect-src']).toEqual([
      "'self'",
      'blob:',
      'data:',
      'https://cloud.umami.is',
      'https://api-gateway.umami.dev',
    ]);
    expect(csp['frame-src']).toEqual(["'self'"]);
  });

  it('forbids framing except for the silent-restore callback page', () => {
    expect(directives(buildCsp(production))['frame-ancestors']).toEqual(["'none'"]);
    expect(
      directives(buildCsp({ ...production, allowSameOriginFraming: true }))['frame-ancestors'],
    ).toEqual(["'self'"]);
  });

  it('keeps the IFC viewer working and the report endpoint', () => {
    const csp = directives(buildCsp(production));
    expect(csp['worker-src']).toEqual(["'self'", 'blob:']);
    expect(csp['img-src']).toEqual(["'self'", 'data:', 'blob:']);
    expect(csp['form-action']).toEqual(["'self'"]);
    expect(csp['report-uri']).toEqual(['/api/csp-report']);
    expect(csp['report-to']).toEqual(['csp-endpoint']);
  });
});

describe('originOf', () => {
  it.each([
    ['https://auth.example/realms/firebim', 'https://auth.example'],
    ['https://api.example:8443/v1/', 'https://api.example:8443'],
    ['/relative', null],
    ['', null],
    [undefined, null],
    ['javascript:alert(1)', null],
    ['_NEXT_PUBLIC_API_HOST_', null],
  ])('%s -> %s', (url, origin) => {
    expect(originOf(url)).toBe(origin);
  });
});

describe('createNonce', () => {
  it('is 128 random bits in base64, new every time', () => {
    const a = createNonce();
    expect(a).toMatch(/^[A-Za-z0-9+/]{22}==$/);
    expect(createNonce()).not.toBe(a);
  });
});
