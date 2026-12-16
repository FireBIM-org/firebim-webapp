import { NextRequest } from 'next/server';
import { describe, expect, it } from 'vitest';

import { proxy } from './proxy';

function frameAncestors(csp: string | null): string | undefined {
  return csp
    ?.split('; ')
    .find((directive) => directive.startsWith('frame-ancestors '))
    ?.slice('frame-ancestors '.length);
}

describe('proxy', () => {
  it('sets a fresh nonce policy on every page and forbids framing', () => {
    const first = proxy(new NextRequest('https://app.example/dashboard'));
    const second = proxy(new NextRequest('https://app.example/dashboard'));

    const csp = first.headers.get('Content-Security-Policy');
    expect(csp).toMatch(/script-src 'nonce-[A-Za-z0-9+/]{22}==' 'strict-dynamic'/);
    expect(second.headers.get('Content-Security-Policy')).not.toBe(csp);
    expect(frameAncestors(csp)).toBe("'none'");
    expect(first.headers.get('X-Frame-Options')).toBe('DENY');
  });

  it('lets only the sign-in callback be framed, by the app itself (silent restore)', () => {
    const response = proxy(new NextRequest('https://app.example/auth/callback?code=c&state=s'));

    expect(frameAncestors(response.headers.get('Content-Security-Policy'))).toBe("'self'");
    expect(response.headers.get('X-Frame-Options')).toBe('SAMEORIGIN');
  });
});
