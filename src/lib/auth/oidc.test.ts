import {
  DPoPState,
  InMemoryWebStorage,
  User,
  UserManager,
  WebStorageStateStore,
} from 'oidc-client-ts';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';

import { resolveAuthConfig, userManagerSettings, type DPoPStore } from './config';
import { AuthSession, isRefusal } from './session';

/**
 * The auth module with the real oidc-client-ts UserManager (fixed metadata, no network), in Node
 * with a minimal `window`: checks the authorization requests, storage, DPoP and logout it makes.
 */

const ISSUER = 'https://auth.example/realms/firebim';
const metadata = {
  issuer: ISSUER,
  authorization_endpoint: `${ISSUER}/protocol/openid-connect/auth`,
  token_endpoint: `${ISSUER}/protocol/openid-connect/token`,
  end_session_endpoint: `${ISSUER}/protocol/openid-connect/logout`,
  revocation_endpoint: `${ISSUER}/protocol/openid-connect/revoke`,
};

const config = resolveAuthConfig({
  oidcIssuer: ISSUER,
  oidcClientId: 'firebim-web',
  appUrl: 'https://app.example',
});

class MapDPoPStore implements DPoPStore {
  readonly map = new Map<string, DPoPState>();
  async set(key: string, value: DPoPState) {
    this.map.set(key, value);
  }
  async get(key: string) {
    return this.map.get(key) as DPoPState;
  }
  async remove(key: string) {
    const value = this.map.get(key) as DPoPState;
    this.map.delete(key);
    return value;
  }
  async getAllKeys() {
    return [...this.map.keys()];
  }
}

let navigations: string[];

function setup() {
  const userStorage = new InMemoryWebStorage();
  const stateStorage = new InMemoryWebStorage();
  const hints = new InMemoryWebStorage();
  const dpopStore = new MapDPoPStore();
  const manager = new UserManager(
    userManagerSettings(
      config,
      {
        userStore: new WebStorageStateStore({ store: userStorage }),
        stateStore: new WebStorageStateStore({ prefix: 'firebim.oidc.', store: stateStorage }),
        dpopStore,
      },
      { metadata },
    ),
  );
  const fetchMock = vi.fn(async (_url: string | URL | Request, _init?: RequestInit) => {
    return new Response(null, { status: 200 });
  });
  const session = new AuthSession(manager, config, {
    hints,
    fetch: fetchMock as unknown as typeof fetch,
    now: () => Date.now(),
    location: () => 'https://app.example/dashboard',
    navigate: (url) => navigations.push(url),
    activity: {
      activeWithin: () => true,
      nextInput: async () => undefined,
      busyWhile: <T>(task: Promise<T>) => task,
    },
  });
  return { manager, session, userStorage, stateStorage, hints, dpopStore, fetchMock };
}

function lastNavigation(): URL {
  return new URL(navigations[navigations.length - 1]);
}

/** Starts a redirect and waits until it navigates. */
async function redirected(start: () => Promise<void>): Promise<URL> {
  const before = navigations.length;
  void start();
  await vi.waitFor(() => expect(navigations.length).toBe(before + 1));
  return lastNavigation();
}

beforeEach(() => {
  navigations = [];
  const location = {
    href: 'https://app.example/dashboard',
    origin: 'https://app.example',
    assign: (url: string) => navigations.push(url),
    replace: (url: string) => navigations.push(url),
  };
  // The redirect navigator waits for a `pageshow` that never comes here, so the sign-in and
  // sign-out promises stay pending; the tests wait for the navigation instead.
  const window = {
    crypto: globalThis.crypto,
    location,
    addEventListener: () => undefined,
    stop: () => undefined,
    self: {} as unknown,
  };
  window.self = window;
  vi.stubGlobal('window', window);
});

afterEach(() => {
  vi.unstubAllGlobals();
});

describe('sign-in request', () => {
  it('uses Authorization Code with PKCE S256, the exact redirect URI and a DPoP-bound code', async () => {
    const { session, stateStorage, userStorage, dpopStore } = setup();

    const url = await redirected(() => session.signIn('login', '/ifc-models?x=1'));

    expect(`${url.origin}${url.pathname}`).toBe(metadata.authorization_endpoint);
    const params = url.searchParams;
    expect(params.get('response_type')).toBe('code');
    expect(params.get('client_id')).toBe('firebim-web');
    expect(params.get('redirect_uri')).toBe('https://app.example/auth/callback');
    expect(params.get('scope')).toBe('openid');
    expect(params.get('code_challenge_method')).toBe('S256');
    expect(params.get('code_challenge')).toMatch(/^[A-Za-z0-9_-]{43}$/);
    expect(params.get('dpop_jkt')).toMatch(/^[A-Za-z0-9_-]{43}$/);
    expect(params.get('prompt')).toBeNull();
    expect(params.get('acr_values')).toBeNull();
    // Only the sign-in after a session ended names who signed in before.
    expect(params.get('login_hint')).toBeNull();

    // The PKCE verifier waits in the state store (sessionStorage in the browser), keyed by state;
    // the token store (memory) is still empty.
    const stateKey = `firebim.oidc.${params.get('state')}`;
    const stored = JSON.parse(stateStorage.getItem(stateKey) ?? '{}') as {
      code_verifier?: string;
      data?: unknown;
    };
    expect(stored.code_verifier).toMatch(/^[A-Za-z0-9]{43,}$/);
    expect(stored.data).toEqual({ kind: 'login', returnTo: '/ifc-models?x=1' });
    expect(userStorage.length).toBe(0);

    // The DPoP private key cannot be exported.
    const keys = dpopStore.map.get('firebim-web')?.keys;
    expect(keys?.privateKey.extractable).toBe(false);
    expect(keys?.publicKey.extractable).toBe(true);
    if (!keys) throw new Error('no DPoP key');
    await expect(crypto.subtle.exportKey('jwk', keys.privateKey)).rejects.toThrow();
  });

  it('registers with prompt=create', async () => {
    const { session } = setup();
    const url = await redirected(() => session.signIn('register', '/dashboard'));
    expect(url.searchParams.get('prompt')).toBe('create');
  });

  it('steps up with the admin scope alone, for known admins only', async () => {
    const { session } = setup();
    await expect(session.signIn('step-up', '/admin')).rejects.toThrow(/admins/);
    expect(navigations).toHaveLength(0);

    session.setKnownAdmin(true);
    const url = await redirected(() => session.signIn('step-up', '/admin/users'));
    const params = url.searchParams;
    expect(params.get('scope')).toBe('openid firebim:admin');
    // With acr_values Keycloak would ask for the password again, not only the one-time code.
    expect(params.get('acr_values')).toBeNull();
  });
});

describe('DPoP proof', () => {
  it('binds each API request to method, URL without query and the access token hash', async () => {
    const { manager, session, dpopStore } = setup();
    const keys = await crypto.subtle.generateKey({ name: 'ECDSA', namedCurve: 'P-256' }, false, [
      'sign',
      'verify',
    ]);
    await dpopStore.set('firebim-web', new DPoPState(keys));
    const user = new User({
      access_token: 'access-1',
      token_type: 'DPoP',
      profile: { sub: 'u1', iss: ISSUER, aud: 'firebim-web', exp: 0, iat: 0 },
      expires_at: Math.floor(Date.now() / 1000) + 300,
    });
    await manager.storeUser(user);
    await session.restore();

    const headers = await session.authHeaders('post', 'https://api.example/ifc-models?limit=5#x');
    const again = await session.authHeaders('post', 'https://api.example/ifc-models?limit=5#x');

    expect(headers.Authorization).toBe('DPoP access-1');
    const [header, payload] = headers.DPoP.split('.')
      .slice(0, 2)
      .map((part) => JSON.parse(Buffer.from(part, 'base64url').toString('utf8')));
    expect(header).toMatchObject({ typ: 'dpop+jwt', alg: 'ES256', jwk: { kty: 'EC' } });
    expect(header.jwk.d).toBeUndefined();
    expect(payload.htm).toBe('POST');
    expect(payload.htu).toBe('https://api.example/ifc-models');
    const ath = Buffer.from(
      await crypto.subtle.digest('SHA-256', new TextEncoder().encode('access-1')),
    ).toString('base64url');
    expect(payload.ath).toBe(ath);
    // A fresh proof (new jti) every time.
    expect(again.DPoP).not.toBe(headers.DPoP);
  });
});

describe('refresh failures', () => {
  async function failedRefresh(fetchResult: () => Promise<Response>): Promise<unknown> {
    const { manager, dpopStore } = setup();
    const keys = await crypto.subtle.generateKey({ name: 'ECDSA', namedCurve: 'P-256' }, false, [
      'sign',
      'verify',
    ]);
    await dpopStore.set('firebim-web', new DPoPState(keys));
    await manager.storeUser(
      new User({
        access_token: 'access-1',
        refresh_token: 'refresh-1',
        token_type: 'DPoP',
        profile: { sub: 'u1', iss: ISSUER, aud: 'firebim-web', exp: 0, iat: 0 },
        expires_at: Math.floor(Date.now() / 1000) + 300,
      }),
    );
    const fetchMock = vi.fn(fetchResult);
    vi.stubGlobal('fetch', fetchMock);
    const error = await manager.signinSilent().then(
      () => null,
      (failure: unknown) => failure,
    );
    // The refresh grant reached the (stubbed) token endpoint.
    expect(fetchMock).toHaveBeenCalledWith(metadata.token_endpoint, expect.anything());
    return error;
  }

  const json = (status: number, body: unknown) =>
    Promise.resolve(
      new Response(JSON.stringify(body), {
        status,
        headers: { 'Content-Type': 'application/json' },
      }),
    );

  it('treats an OAuth error from the token endpoint as a refusal', async () => {
    const error = await failedRefresh(() => json(400, { error: 'invalid_grant' }));
    expect(isRefusal(error)).toBe(true);
  });

  it.each([
    ['the network is down', () => Promise.reject(new TypeError('Failed to fetch'))],
    ['the server is unavailable', () => json(503, { error: 'temporarily_unavailable' })],
    [
      'a proxy answers with an error page',
      () =>
        Promise.resolve(
          new Response('<html>', { status: 502, headers: { 'Content-Type': 'text/html' } }),
        ),
    ],
  ])('does not treat it as a refusal when %s', async (_case, result) => {
    const error = await failedRefresh(result);
    expect(error).toBeInstanceOf(Error);
    expect(isRefusal(error)).toBe(false);
  });
});

describe('sign-out', () => {
  it('revokes the refresh token, then ends the session with id_token_hint', async () => {
    const { manager, session, dpopStore, fetchMock, userStorage } = setup();
    const keys = await crypto.subtle.generateKey({ name: 'ECDSA', namedCurve: 'P-256' }, false, [
      'sign',
      'verify',
    ]);
    await dpopStore.set('firebim-web', new DPoPState(keys));
    await manager.storeUser(
      new User({
        access_token: 'access-1',
        refresh_token: 'refresh-1',
        id_token: 'id-token-1',
        token_type: 'DPoP',
        profile: { sub: 'u1', iss: ISSUER, aud: 'firebim-web', exp: 0, iat: 0 },
        expires_at: Math.floor(Date.now() / 1000) + 300,
      }),
    );
    await session.restore();

    const logout = await redirected(() => session.signOut());

    expect(fetchMock).toHaveBeenCalledTimes(1);
    const [url, init] = fetchMock.mock.calls[0];
    expect(url).toBe(metadata.revocation_endpoint);
    const body = new URLSearchParams(String(init?.body));
    expect(Object.fromEntries(body)).toEqual({
      client_id: 'firebim-web',
      token: 'refresh-1',
      token_type_hint: 'refresh_token',
    });
    const sent = init?.headers as Record<string, string> | undefined;
    const proof = sent?.DPoP ?? '';
    const payload = JSON.parse(Buffer.from(proof.split('.')[1], 'base64url').toString('utf8'));
    expect(payload).toMatchObject({ htm: 'POST', htu: metadata.revocation_endpoint });
    expect(payload.ath).toBeUndefined();

    expect(`${logout.origin}${logout.pathname}`).toBe(metadata.end_session_endpoint);
    expect(logout.searchParams.get('id_token_hint')).toBe('id-token-1');
    expect(logout.searchParams.get('post_logout_redirect_uri')).toBe('https://app.example/');
    // The tokens and the DPoP key are gone.
    expect(userStorage.length).toBe(0);
    expect(dpopStore.map.size).toBe(0);
  });
});
