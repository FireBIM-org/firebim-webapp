import type { JWT } from 'next-auth/jwt';

import { afterEach, beforeAll, describe, expect, it, vi } from 'vitest';

type JwtCallback = (params: { token: JWT }) => Promise<JWT>;
let jwt: JwtCallback;

beforeAll(async () => {
  vi.stubEnv('AUTHENTIK_ISSUER_URL', 'https://auth.example.test/application/o/firebim/');
  vi.stubEnv('AUTHENTIK_CLIENT_ID', 'client');
  vi.stubEnv('AUTHENTIK_CLIENT_SECRET', 'secret');
  const { authOptions } = await import('../pages/api/auth/[...nextauth]');
  jwt = authOptions.callbacks!.jwt as unknown as JwtCallback;
});

afterEach(() => {
  vi.unstubAllGlobals();
});

const now = () => Math.floor(Date.now() / 1000);

describe('next-auth jwt callback', () => {
  it('keeps a token that has not expired', async () => {
    const token: JWT = { accessToken: 'a', expiresAt: now() + 300 };
    expect(await jwt({ token })).toEqual(token);
  });

  it('ends an expired session that has no refresh token', async () => {
    // Sessions from before Authentik issued refresh tokens looked signed in, while every API
    // call got 401; the error makes the client sign in again.
    const result = await jwt({ token: { accessToken: 'a', expiresAt: now() - 60 } });
    expect(result.error).toBe('RefreshAccessTokenError');
  });

  it('refreshes an expired session that has a refresh token', async () => {
    const fetchMock = vi.fn(async (url: string) =>
      url.endsWith('/.well-known/openid-configuration')
        ? Response.json({ token_endpoint: 'https://auth.example.test/token' })
        : Response.json({ access_token: 'b', refresh_token: 'r2', expires_in: 300 }),
    );
    vi.stubGlobal('fetch', fetchMock);

    const result = await jwt({
      token: { accessToken: 'a', refreshToken: 'r1', expiresAt: now() - 60 },
    });
    expect(result.error).toBeUndefined();
    expect(result.accessToken).toBe('b');
    expect(result.refreshToken).toBe('r2');
  });
});
