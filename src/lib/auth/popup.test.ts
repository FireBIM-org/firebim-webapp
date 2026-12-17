import {
  ErrorResponse,
  InMemoryWebStorage,
  User,
  UserManager,
  WebStorageStateStore,
  type DPoPState,
  type SigninSilentArgs,
} from 'oidc-client-ts';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';

import { resolveAuthConfig, userManagerSettings, type DPoPStore } from './config';
import { isPopupResponse, popupErrorMessage, POPUP_URL_STATE } from './requests';
import { AuthSession } from './session';

/**
 * A signed-in page whose session ends: it waits for a new sign-in in a popup instead of going to
 * the sign-in page. The real oidc-client-ts UserManager, in Node with a minimal `window`: the
 * popup is a stub window, and its callback page's message to the opener is delivered by hand.
 */

const ISSUER = 'https://auth.example/realms/firebim';
const APP = 'https://app.example';
const metadata = {
  issuer: ISSUER,
  authorization_endpoint: `${ISSUER}/protocol/openid-connect/auth`,
  token_endpoint: `${ISSUER}/protocol/openid-connect/token`,
  end_session_endpoint: `${ISSUER}/protocol/openid-connect/logout`,
};
const config = resolveAuthConfig({ oidcIssuer: ISSUER, oidcClientId: 'firebim-web', appUrl: APP });
const API_URL = 'https://api.example/ifc-models';

const base64url = (value: unknown) => Buffer.from(JSON.stringify(value)).toString('base64url');
const idToken = (sub: string) =>
  `${base64url({ alg: 'none' })}.${base64url({ iss: ISSUER, aud: 'firebim-web', sub, iat: 0, exp: 9e9 })}.x`;
const json = (status: number, body: unknown) =>
  new Response(JSON.stringify(body), { status, headers: { 'Content-Type': 'application/json' } });
const decode = (jwt: string) =>
  JSON.parse(Buffer.from(jwt.split('.')[0], 'base64url').toString('utf8')) as {
    jwk: Record<string, string>;
  };

function memoryDPoPStore(): DPoPStore {
  const states = new Map<string, DPoPState>();
  return {
    set: async (key, value) => void states.set(key, value),
    get: async (key) => states.get(key) as DPoPState,
    remove: async (key) => {
      const value = states.get(key) as DPoPState;
      states.delete(key);
      return value;
    },
    getAllKeys: async () => [...states.keys()],
  };
}

/** The window the library opens for the sign-in. */
class FakePopup {
  closed = false;
  url = '';
  readonly location = { replace: (url: string) => void (this.url = url) };
  readonly close = vi.fn(() => void (this.closed = true));
  focus() {}
}

let messageListeners: Set<(event: unknown) => void>;
let navigations: string[];
let openPopup: () => FakePopup | null;
/** The token requests: grant type, the DPoP proof's key, and for a code the code. */
let tokenRequests: Array<{ grant: string | null; jwk: Record<string, string> }>;
let popupSubject: string;

beforeEach(() => {
  messageListeners = new Set();
  navigations = [];
  tokenRequests = [];
  popupSubject = 'u1';
  openPopup = () => new FakePopup();
  const window = {
    crypto: globalThis.crypto,
    location: {
      href: `${APP}/rulebuilder`,
      origin: APP,
      assign: (url: string) => navigations.push(url),
      replace: (url: string) => navigations.push(url),
    },
    open: vi.fn(() => openPopup()),
    addEventListener: (type: string, listener: (event: unknown) => void) => {
      if (type === 'message') messageListeners.add(listener);
    },
    removeEventListener: (type: string, listener: (event: unknown) => void) => {
      if (type === 'message') messageListeners.delete(listener);
    },
    screenX: 0,
    screenY: 0,
    outerWidth: 1440,
    outerHeight: 900,
    stop: () => undefined,
    self: {} as unknown,
  };
  window.self = window;
  vi.stubGlobal('window', window);
  vi.stubGlobal(
    'fetch',
    vi.fn(async (_url: unknown, init?: RequestInit) => {
      const body = new URLSearchParams(String(init?.body));
      const proof = (init?.headers as Record<string, string> | undefined)?.DPoP ?? '';
      tokenRequests.push({ grant: body.get('grant_type'), jwk: decode(proof).jwk });
      // The session at Keycloak has ended: the refresh token is refused.
      if (body.get('grant_type') === 'refresh_token') return json(400, { error: 'invalid_grant' });
      return json(200, {
        access_token: 'access-new',
        token_type: 'DPoP',
        expires_in: 300,
        refresh_token: 'refresh-new',
        id_token: idToken(popupSubject),
        scope: 'openid profile email',
      });
    }),
  );
});

afterEach(() => {
  vi.unstubAllGlobals();
});

/** A page signed in as `u1` whose access token has expired. */
async function signedInPage(claims: Record<string, string> = { email: 'anna@acme.test' }) {
  const manager = new UserManager(
    userManagerSettings(
      config,
      {
        userStore: new WebStorageStateStore({ store: new InMemoryWebStorage() }),
        stateStore: new WebStorageStateStore({ store: new InMemoryWebStorage() }),
        dpopStore: memoryDPoPStore(),
      },
      { metadata },
    ),
  );
  // The hidden iframe needs a DOM: Keycloak's answer, no session, is stubbed.
  const refreshGrant = manager.signinSilent.bind(manager);
  vi.spyOn(manager, 'signinSilent').mockImplementation(async (args?: SigninSilentArgs) => {
    if (args?.forceIframeAuth) throw new ErrorResponse({ error: 'login_required' });
    return refreshGrant(args);
  });
  const session = new AuthSession(manager, config, {
    hints: new InMemoryWebStorage(),
    fetch: vi.fn() as unknown as typeof fetch,
    now: () => Date.now(),
    location: () => `${APP}/rulebuilder`,
    navigate: (url) => navigations.push(url),
    activity: {
      activeWithin: () => true,
      nextInput: async () => undefined,
      busyWhile: <T>(task: Promise<T>) => task,
    },
  });
  await manager.storeUser(
    new User({
      access_token: 'access-old',
      refresh_token: 'refresh-old',
      id_token: idToken('u1'),
      token_type: 'DPoP',
      scope: 'openid profile email',
      profile: { sub: 'u1', iss: ISSUER, aud: 'firebim-web', exp: 0, iat: 0, ...claims },
      expires_at: Math.floor(Date.now() / 1000) + 300,
    }),
  );
  const restored = await session.restore();
  // The tab slept past the token's expiry; meanwhile Keycloak ended the session.
  if (restored) restored.expires_at = Math.floor(Date.now() / 1000) - 10;
  const users: Array<User | null> = [];
  session.subscribe((user) => users.push(user));
  const ended: boolean[] = [];
  session.onSessionEnded((value) => ended.push(value));
  return { manager, session, users, ended };
}

/** The popup's callback page hands Keycloak's answer to the opener, as the library does. */
function answerPopup(popup: FakePopup, params: Record<string, string> = { code: 'code-1' }) {
  const state = new URL(popup.url).searchParams.get('state') ?? '';
  const url = `${APP}/auth/callback?${new URLSearchParams({ ...params, state })}`;
  const data = { source: 'oidc-client', url, keepOpen: false };
  for (const listener of [...messageListeners]) listener({ origin: APP, source: popup, data });
}

/** The `index`th window the library opened, once it shows the authorization request. */
async function untilPopupOpens(index = 0): Promise<FakePopup> {
  const open = vi.mocked(window.open);
  await vi.waitFor(() => expect(open.mock.results[index]?.value?.url).toBeTruthy());
  return open.mock.results[index]?.value as FakePopup;
}

async function pending(promise: Promise<unknown>): Promise<boolean> {
  let done = false;
  void promise.then(
    () => (done = true),
    () => (done = true),
  );
  await new Promise((resolve) => setTimeout(resolve, 20));
  return !done;
}

describe('a signed-in page whose session ends', () => {
  it('keeps the user and holds the requests instead of signing out', async () => {
    const { session, users, ended } = await signedInPage();

    const request = session.authHeaders('get', API_URL);

    await vi.waitFor(() => expect(ended).toEqual([true]));
    expect(session.hasEnded()).toBe(true);
    // The page keeps its user, so it stays as it is: nothing unmounts or redirects.
    expect(session.isSignedIn()).toBe(true);
    expect(users).not.toContain(null);
    expect(navigations).toEqual([]);
    expect(await pending(request)).toBe(true);
    // A 401 elsewhere waits for the same sign-in, without another refresh.
    const fromUnauthorized = session.refresh();
    expect(await pending(fromUnauthorized)).toBe(true);
    expect(tokenRequests.filter((r) => r.grant === 'refresh_token')).toHaveLength(1);
  });

  it('signs in again in a popup and sends the held requests with the new tokens and the same key', async () => {
    const { session, ended, users } = await signedInPage();
    const request = session.authHeaders('get', API_URL);
    await vi.waitFor(() => expect(session.hasEnded()).toBe(true));

    const signIn = session.signInInPopup();
    const popup = await untilPopupOpens();

    const authorize = new URL(popup.url);
    expect(`${authorize.origin}${authorize.pathname}`).toBe(metadata.authorization_endpoint);
    expect(authorize.searchParams.get('redirect_uri')).toBe(`${APP}/auth/callback`);
    expect(authorize.searchParams.get('scope')).toBe('openid');
    // Keycloak fills in who signed in before (and can send a company user to their provider).
    expect(authorize.searchParams.get('login_hint')).toBe('anna@acme.test');
    expect(authorize.searchParams.get('state')).toMatch(new RegExp(`;${POPUP_URL_STATE}$`));
    const jkt = authorize.searchParams.get('dpop_jkt');
    expect(jkt).toMatch(/^[A-Za-z0-9_-]{43}$/);

    answerPopup(popup);
    await signIn;

    // This page exchanged the code, with its own key, and closed the popup.
    const exchange = tokenRequests.find((r) => r.grant === 'authorization_code');
    expect(exchange).toBeDefined();
    expect(popup.close).toHaveBeenCalled();
    const headers = await request;
    expect(headers.Authorization).toBe('DPoP access-new');
    expect(decode(headers.DPoP).jwk).toEqual(exchange?.jwk);
    const thumbprint = Buffer.from(
      await crypto.subtle.digest(
        'SHA-256',
        new TextEncoder().encode(
          JSON.stringify({
            crv: exchange?.jwk.crv,
            kty: 'EC',
            x: exchange?.jwk.x,
            y: exchange?.jwk.y,
          }),
        ),
      ),
    ).toString('base64url');
    expect(thumbprint).toBe(jkt);
    expect(session.hasEnded()).toBe(false);
    expect(ended).toEqual([true, false]);
    expect(users.at(-1)?.access_token).toBe('access-new');
    expect(navigations).toEqual([]);
  });

  it('hints the username when the previous user had no email address', async () => {
    const { session } = await signedInPage({ preferred_username: 'anna' });
    void session.authHeaders('get', API_URL);
    await vi.waitFor(() => expect(session.hasEnded()).toBe(true));

    void session.signInInPopup().catch(() => undefined);
    const popup = await untilPopupOpens();

    expect(new URL(popup.url).searchParams.get('login_hint')).toBe('anna');
    popup.closed = true;
  });

  it('loads the app afresh when someone else signs in, without releasing the page', async () => {
    const { session, users } = await signedInPage();
    const request = session.authHeaders('get', API_URL);
    await vi.waitFor(() => expect(session.hasEnded()).toBe(true));
    popupSubject = 'u2';

    const signIn = session.signInInPopup();
    answerPopup(await untilPopupOpens());
    await signIn;

    expect(navigations).toEqual(['/dashboard']);
    // The previous user's page never gets the new user's token.
    expect(await pending(request)).toBe(true);
    expect(session.hasEnded()).toBe(true);
    expect(users.map((user) => user?.profile.sub)).not.toContain('u2');
  });

  it('says so when the popup is blocked, and a second click works', async () => {
    const { session } = await signedInPage();
    const request = session.authHeaders('get', API_URL);
    await vi.waitFor(() => expect(session.hasEnded()).toBe(true));
    openPopup = () => null;

    const error = await session.signInInPopup().catch((failure: unknown) => failure);

    expect(popupErrorMessage(error)).toMatch(/could not open/);
    expect(session.hasEnded()).toBe(true);
    expect(await pending(request)).toBe(true);

    openPopup = () => new FakePopup();
    const again = session.signInInPopup();
    answerPopup(await untilPopupOpens(1));
    await again;
    expect((await request).Authorization).toBe('DPoP access-new');
  });

  it('says so when the user closes the popup, and a second click works', async () => {
    const { session } = await signedInPage();
    const request = session.authHeaders('get', API_URL);
    await vi.waitFor(() => expect(session.hasEnded()).toBe(true));

    const first = session.signInInPopup().catch((failure: unknown) => failure);
    const popup = await untilPopupOpens();
    popup.closed = true;

    expect(popupErrorMessage(await first)).toMatch(/closed before the sign-in finished/);
    expect(session.hasEnded()).toBe(true);

    const again = session.signInInPopup();
    answerPopup(await untilPopupOpens(1));
    await again;
    expect((await request).Authorization).toBe('DPoP access-new');
  });

  it('shows Keycloak’s refusal in the popup in plain words', async () => {
    const { session } = await signedInPage();
    void session.authHeaders('get', API_URL);
    await vi.waitFor(() => expect(session.hasEnded()).toBe(true));

    const signIn = session.signInInPopup().catch((failure: unknown) => failure);
    answerPopup(await untilPopupOpens(), { error: 'access_denied' });

    expect(popupErrorMessage(await signIn)).toBe('The sign-in was cancelled or refused.');
    expect(session.hasEnded()).toBe(true);
  });

  it('can leave and sign in in this tab instead (the page is lost)', async () => {
    const { session } = await signedInPage();
    void session.authHeaders('get', API_URL);
    await vi.waitFor(() => expect(session.hasEnded()).toBe(true));

    void session.signIn('login', '/rulebuilder');

    await vi.waitFor(() => expect(navigations).toHaveLength(1));
    const url = new URL(navigations[0]);
    expect(`${url.origin}${url.pathname}`).toBe(metadata.authorization_endpoint);
    expect(url.searchParams.get('state')).not.toContain(';');
  });
});

describe('unchanged', () => {
  it('a fresh visit without a session ends signed out, without the dialog', async () => {
    const manager = new UserManager(
      userManagerSettings(
        config,
        {
          userStore: new WebStorageStateStore({ store: new InMemoryWebStorage() }),
          stateStore: new WebStorageStateStore({ store: new InMemoryWebStorage() }),
          dpopStore: memoryDPoPStore(),
        },
        { metadata },
      ),
    );
    vi.spyOn(manager, 'signinSilent').mockRejectedValue(
      new ErrorResponse({ error: 'login_required' }),
    );
    const session = new AuthSession(manager, config, {
      hints: new InMemoryWebStorage(),
      fetch: vi.fn() as unknown as typeof fetch,
      now: () => Date.now(),
      location: () => `${APP}/dashboard`,
      navigate: (url) => navigations.push(url),
      activity: {
        activeWithin: () => true,
        nextInput: async () => undefined,
        busyWhile: <T>(task: Promise<T>) => task,
      },
    });

    expect(await session.restore()).toBeNull();
    expect(session.hasEnded()).toBe(false);
    expect(await session.authHeaders('get', API_URL)).toEqual({});
  });

  it('an explicit sign-out goes to Keycloak’s logout, without the dialog', async () => {
    const { session, ended } = await signedInPage();

    void session.signOut();

    await vi.waitFor(() => expect(navigations).toHaveLength(1));
    expect(new URL(navigations[0]).pathname).toBe(new URL(metadata.end_session_endpoint).pathname);
    expect(ended).toEqual([]);
  });
});

describe('the callback page in the popup', () => {
  it('only hands the response to the page that opened it', async () => {
    const { session, manager } = await signedInPage();
    const postMessage = vi.fn();
    vi.stubGlobal('window', { ...window, opener: { postMessage }, close: vi.fn() });
    const signinCallback = vi.spyOn(manager, 'signinCallback');
    const url = `${APP}/auth/callback?code=c&state=abc%3B${POPUP_URL_STATE}`;

    expect(isPopupResponse(url)).toBe(true);
    expect(await session.completeSignIn(url)).toBeNull();

    // The popup cannot read the request (it is in the opener's sessionStorage) and does not try.
    expect(signinCallback).not.toHaveBeenCalled();
    expect(postMessage).toHaveBeenCalledWith({ source: 'oidc-client', url, keepOpen: false }, APP);
  });

  it('tells a redirect or iframe response apart', () => {
    expect(isPopupResponse(`${APP}/auth/callback?code=c&state=abc`)).toBe(false);
    expect(isPopupResponse(`${APP}/auth/callback?error=login_required&state=abc`)).toBe(false);
  });
});
