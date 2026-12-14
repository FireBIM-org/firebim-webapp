import { describe, expect, it } from 'vitest';

import { buildEndSessionUrl, endSessionEndpoint, isEndSessionUrl } from './authentik-logout';

const ISSUER = 'https://auth.example.org/application/o/firebim/';

describe('endSessionEndpoint', () => {
  it('appends end-session/ to the issuer, with or without a trailing slash', () => {
    const expected = 'https://auth.example.org/application/o/firebim/end-session/';
    expect(endSessionEndpoint(ISSUER)).toBe(expected);
    expect(endSessionEndpoint('https://auth.example.org/application/o/firebim')).toBe(expected);
  });
});

describe('buildEndSessionUrl', () => {
  it('sends the ID token and the post-logout redirect', () => {
    const url = new URL(buildEndSessionUrl(ISSUER, 'id.token.jwt', 'https://app.example.org'));
    expect(url.origin + url.pathname).toBe(endSessionEndpoint(ISSUER));
    expect(url.searchParams.get('id_token_hint')).toBe('id.token.jwt');
    expect(url.searchParams.get('post_logout_redirect_uri')).toBe('https://app.example.org');
  });

  it('leaves out the redirect without an ID token, which Authentik would reject', () => {
    expect(buildEndSessionUrl(ISSUER, undefined, 'https://app.example.org')).toBe(
      endSessionEndpoint(ISSUER),
    );
  });

  it('leaves out the redirect when there is none', () => {
    const url = new URL(buildEndSessionUrl(ISSUER, 'id.token.jwt', undefined));
    expect(url.searchParams.get('id_token_hint')).toBe('id.token.jwt');
    expect(url.searchParams.has('post_logout_redirect_uri')).toBe(false);
  });
});

describe('isEndSessionUrl', () => {
  it('accepts the end-session endpoint with its parameters', () => {
    expect(
      isEndSessionUrl(buildEndSessionUrl(ISSUER, 'a', 'https://app.example.org'), ISSUER),
    ).toBe(true);
  });

  it('rejects other hosts and other paths on the Authentik host', () => {
    expect(isEndSessionUrl('https://evil.example/application/o/firebim/end-session/', ISSUER)).toBe(
      false,
    );
    expect(
      isEndSessionUrl('https://auth.example.org/application/o/other/end-session/', ISSUER),
    ).toBe(false);
    expect(isEndSessionUrl('https://auth.example.org/', ISSUER)).toBe(false);
  });

  it('rejects something that is not a URL', () => {
    expect(isEndSessionUrl('/dashboard', ISSUER)).toBe(false);
  });
});
