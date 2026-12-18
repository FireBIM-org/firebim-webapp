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
import { AuthSession } from './session';
import { handOver, isSignInTabResponse, SIGN_IN_TAB_URL_STATE } from './sign-in-tab';

/**
 * A signed-in page whose session ends: it waits while the user signs in again in another tab,
 * opened by a link to a request the page prepared. The real oidc-client-ts UserManager in Node
 * with a minimal `window`; the other tab's callback page is `handOver`, over a real
 * BroadcastChannel.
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

let navigations: string[];
/** The token requests: grant type and the DPoP proof's key. */
let tokenRequests: Array<{ grant: string | null; jwk: Record<string, string> }>;
let signedInSubject: string;
let failExchange = false;
let exchangeHangs = false;

beforeEach(() => {
  navigations = [];
  tokenRequests = [];
  signedInSubject = 'u1';
  const window = {
    crypto: globalThis.crypto,
    location: {
      href: `${APP}/rulebuilder`,
      origin: APP,
      assign: (url: string) => navigations.push(url),
      replace: (url: string) => navigations.push(url),
    },
    addEventListener: () => undefined,
    stop: () => undefined,
    // The library's redirect navigator uses window.self.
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
      if (body.get('grant_type') === 'authorization_code' && exchangeHangs) {
        return new Promise<Response>(() => undefined);
      }
      if (body.get('grant_type') === 'authorization_code' && failExchange) {
        return json(400, { error: 'invalid_grant', error_description: 'Code not valid' });
      }
      return json(200, {
        access_token: 'access-new',
        token_type: 'DPoP',
        expires_in: 300,
        refresh_token: 'refresh-new',
        id_token: idToken(signedInSubject),
        scope: 'openid profile email',
      });
    }),
  );
});

afterEach(() => {
  vi.unstubAllGlobals();
});

function userManager(stateStorage = new InMemoryWebStorage()) {
  return new UserManager(
    userManagerSettings(
      config,
      {
        userStore: new WebStorageStateStore({ store: new InMemoryWebStorage() }),
        stateStore: new WebStorageStateStore({ store: stateStorage }),
        dpopStore: memoryDPoPStore(),
      },
      { metadata },
    ),
  );
}

function authSession(manager: UserManager) {
  return new AuthSession(manager, config, {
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
}

/** A page signed in as `u1` whose session has just ended, with a request waiting. */
async function endedPage(claims: Record<string, string> = { email: 'anna@acme.test' }) {
  const stateStorage = new InMemoryWebStorage();
  const manager = userManager(stateStorage);
  // The hidden iframe needs a DOM: Keycloak's answer, no session, is stubbed.
  const refreshGrant = manager.signinSilent.bind(manager);
  vi.spyOn(manager, 'signinSilent').mockImplementation(async (args?: SigninSilentArgs) => {
    if (args?.forceIframeAuth) throw new ErrorResponse({ error: 'login_required' });
    return refreshGrant(args);
  });
  const session = authSession(manager);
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
  const failures: unknown[] = [];
  session.onSignInAgainFailed((error) => failures.push(error));
  const request = session.authHeaders('get', API_URL);
  await vi.waitFor(() => expect(session.hasEnded()).toBe(true));
  return { manager, session, users, ended, failures, request, stateStorage };
}

/** Keycloak's answer on the redirect URI, for the prepared request at `authorizeUrl`. */
function callbackFor(authorizeUrl: string, params: Record<string, string> = { code: 'code-1' }) {
  const state = new URL(authorizeUrl).searchParams.get('state') ?? '';
  return `${APP}/auth/callback?${new URLSearchParams({ ...params, state })}`;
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
    const { session, users, ended, request } = await endedPage();

    expect(ended).toEqual([true]);
    // The page keeps its user, so it stays as it is: nothing unmounts or redirects.
    expect(session.isSignedIn()).toBe(true);
    expect(users).not.toContain(null);
    expect(navigations).toEqual([]);
    expect(await pending(request)).toBe(true);
    // A 401 elsewhere waits for the same sign-in, without another refresh.
    expect(await pending(session.refresh())).toBe(true);
    expect(tokenRequests.filter((r) => r.grant === 'refresh_token')).toHaveLength(1);
  });

  it('prepares a link to Keycloak with the previous user as hint and its request stored', async () => {
    const { session, stateStorage } = await endedPage();

    const link = new URL(await session.prepareSignInAgain());

    expect(`${link.origin}${link.pathname}`).toBe(metadata.authorization_endpoint);
    expect(link.searchParams.get('redirect_uri')).toBe(`${APP}/auth/callback`);
    expect(link.searchParams.get('scope')).toBe('openid');
    expect(link.searchParams.get('code_challenge_method')).toBe('S256');
    expect(link.searchParams.get('dpop_jkt')).toMatch(/^[A-Za-z0-9_-]{43}$/);
    expect(link.searchParams.get('login_hint')).toBe('anna@acme.test');
    expect(link.searchParams.get('prompt')).toBeNull();
    const [id, mark] = (link.searchParams.get('state') ?? '').split(';');
    expect(mark).toBe(SIGN_IN_TAB_URL_STATE);
    expect(stateStorage.getItem(`oidc.${id}`)).toContain('code_verifier');
  });

  it('hints the username when the previous user had no email address', async () => {
    const { session } = await endedPage({ preferred_username: 'anna' });

    const link = new URL(await session.prepareSignInAgain());

    expect(link.searchParams.get('login_hint')).toBe('anna');
  });

  it('completes the sign-in from the tab and sends the held requests with the same key', async () => {
    const { session, ended, users, request, stateStorage } = await endedPage();
    const link = await session.prepareSignInAgain();
    const jkt = new URL(link).searchParams.get('dpop_jkt');

    // The new tab's callback page.
    expect(await handOver(callbackFor(link))).toEqual({ kind: 'signed-in' });

    // This page exchanged the code, with its own key.
    const headers = await request;
    const exchange = tokenRequests.find((r) => r.grant === 'authorization_code');
    expect(exchange).toBeDefined();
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
    // The request's state, verifier included, is gone.
    expect(stateStorage.length).toBe(0);
  });

  it('keeps the last links valid when it prepares a new one, and drops older ones', async () => {
    const { session, request, stateStorage } = await endedPage();
    // Four rounds of the dialog's two links.
    const links: string[] = [];
    for (let round = 0; round < 4; round += 1) {
      links.push(await session.prepareSignInAgain());
      links.push(await session.prepareSignInAgain({ anotherAccount: true }));
    }

    // The last three rounds are kept; the first round's state is gone and nobody answers for it.
    expect(stateStorage.length).toBe(6);
    expect(await handOver(callbackFor(links[0]), { ackTimeoutMs: 50 })).toEqual({ kind: 'gone' });
    expect(await handOver(callbackFor(links[1]), { ackTimeoutMs: 50 })).toEqual({ kind: 'gone' });
    // A tab opened from a link of an earlier round that is still kept completes the sign-in.
    expect(await handOver(callbackFor(links[2]))).toEqual({ kind: 'signed-in' });
    expect((await request).Authorization).toBe('DPoP access-new');
    expect(stateStorage.length).toBe(0);
  });

  it('prepares a link for another account that names nobody to Keycloak', async () => {
    const { session, request } = await endedPage();
    const link = new URL(await session.prepareSignInAgain({ anotherAccount: true }));

    expect(link.searchParams.get('login_hint')).toBeNull();
    expect(link.searchParams.get('state')).toMatch(new RegExp(`;${SIGN_IN_TAB_URL_STATE}$`));
    expect(link.searchParams.get('dpop_jkt')).toMatch(/^[A-Za-z0-9_-]{43}$/);
    expect(session.previousAccount()).toBe('anna@acme.test');

    // Someone else signs in through it: the app loads afresh for them.
    signedInSubject = 'u2';
    expect(await handOver(callbackFor(link.href))).toEqual({ kind: 'signed-in' });
    await vi.waitFor(() => expect(navigations).toEqual(['/dashboard']));
    expect(await pending(request)).toBe(true);
  });

  it('loads the app afresh when someone else signs in, without releasing the page', async () => {
    const { session, users, request } = await endedPage();
    signedInSubject = 'u2';

    expect(await handOver(callbackFor(await session.prepareSignInAgain()))).toEqual({
      kind: 'signed-in',
    });

    await vi.waitFor(() => expect(navigations).toEqual(['/dashboard']));
    // The previous user's page never gets the new user's token.
    expect(await pending(request)).toBe(true);
    expect(session.hasEnded()).toBe(true);
    expect(users.map((user) => user?.profile.sub)).not.toContain('u2');
  });

  it('reports Keycloak’s refusal and stays ready for a new link', async () => {
    const { session, failures, request } = await endedPage();
    const link = await session.prepareSignInAgain();

    // The tab hears the failure itself, so it does not say "You are signed in".
    const outcome = await handOver(callbackFor(link, { error: 'access_denied' }));
    expect(outcome.kind).toBe('failed');
    expect(outcome.kind === 'failed' && outcome.error.error).toBe('access_denied');

    expect(failures).toHaveLength(1);
    expect((failures[0] as ErrorResponse).error).toBe('access_denied');
    expect(session.hasEnded()).toBe(true);
    expect(await handOver(callbackFor(await session.prepareSignInAgain()))).toEqual({
      kind: 'signed-in',
    });
    expect((await request).Authorization).toBe('DPoP access-new');
  });

  it('tells the tab when the code exchange fails, and stays ready for a new link', async () => {
    const { session, failures, request } = await endedPage();
    failExchange = true;

    const outcome = await handOver(callbackFor(await session.prepareSignInAgain()));

    expect(outcome.kind).toBe('failed');
    expect(outcome.kind === 'failed' && outcome.error.error).toBe('invalid_grant');
    expect(failures).toHaveLength(1);
    expect(session.hasEnded()).toBe(true);
    failExchange = false;
    expect(await handOver(callbackFor(await session.prepareSignInAgain()))).toEqual({
      kind: 'signed-in',
    });
    expect((await request).Authorization).toBe('DPoP access-new');
  });

  it('gives the tab a neutral outcome when the page takes the response but reports nothing', async () => {
    const { session } = await endedPage();
    const link = await session.prepareSignInAgain();
    exchangeHangs = true;

    expect(await handOver(callbackFor(link), { resultTimeoutMs: 100 })).toEqual({
      kind: 'no-result',
    });
    exchangeHangs = false;
  });

  it('ignores a response whose request it did not prepare', async () => {
    const { session, request } = await endedPage();
    const link = await session.prepareSignInAgain();
    const forged = callbackFor(link).replace(/state=[^;&]+/, 'state=someone-else');

    expect(await handOver(forged, { ackTimeoutMs: 50 })).toEqual({ kind: 'gone' });
    expect(await pending(request)).toBe(true);
    expect(tokenRequests.filter((r) => r.grant === 'authorization_code')).toHaveLength(0);
  });

  it('ignores a message on its channel whose URL answers another request', async () => {
    const { session, request } = await endedPage();
    const link = await session.prepareSignInAgain();
    const id = (new URL(link).searchParams.get('state') ?? '').split(';')[0];
    const channel = new BroadcastChannel(`firebim.sign-in-tab.${id}`);
    const answers: unknown[] = [];
    channel.onmessage = (event) => answers.push(event.data);

    channel.postMessage({ type: 'response', url: `${APP}/auth/callback?code=c&state=other%3Btab` });
    await new Promise((resolve) => setTimeout(resolve, 50));

    channel.close();
    expect(answers).toEqual([]);
    expect(await pending(request)).toBe(true);
  });
});

/** A page signed in as `u1` (a company user), its token valid; `inUse`: the API accepted a request. */
async function livePage({ inUse = true } = {}) {
  const stateStorage = new InMemoryWebStorage();
  const manager = userManager(stateStorage);
  const session = authSession(manager);
  await manager.storeUser(
    new User({
      access_token: 'access-old',
      refresh_token: 'refresh-old',
      id_token: idToken('u1'),
      token_type: 'DPoP',
      scope: 'openid profile email',
      profile: {
        sub: 'u1',
        iss: ISSUER,
        aud: 'firebim-web',
        exp: 0,
        iat: 0,
        email: 'anna@acme.test',
      },
      expires_at: Math.floor(Date.now() / 1000) + 300,
    }),
  );
  await session.restore();
  if (inUse) session.noteUserAccepted();
  const blocked: string[] = [];
  session.onBlocked((reason) => blocked.push(reason));
  return { manager, session, stateStorage, blocked };
}

describe('a company sign-in older than the API accepts (401 REAUTH_REQUIRED)', () => {
  it('on a page in use: waits, offers links with max_age, and resumes after the new sign-in', async () => {
    const { session, blocked } = await livePage();

    const waiting = session.companySignInRequired(86400, '/rulebuilder');

    expect(session.hasEnded()).toBe(true);
    expect(session.signInAgainReason()).toEqual({ kind: 'company-sign-in', maxAge: 86400 });
    expect(navigations).toEqual([]);
    // No token renewal: it would keep the old sign-in's time.
    expect(tokenRequests).toEqual([]);
    const link = new URL(await session.prepareSignInAgain());
    expect(link.searchParams.get('max_age')).toBe('86400');
    expect(link.searchParams.get('login_hint')).toBe('anna@acme.test');
    expect(link.searchParams.get('scope')).toBe('openid');
    const another = new URL(await session.prepareSignInAgain({ anotherAccount: true }));
    expect(another.searchParams.get('max_age')).toBe('86400');
    expect(another.searchParams.get('login_hint')).toBeNull();

    expect(await handOver(callbackFor(link.href))).toEqual({ kind: 'signed-in' });
    expect((await waiting).access_token).toBe('access-new');
    expect(session.hasEnded()).toBe(false);

    // The API refuses again right after it: no second round, the app is blocked.
    let settled = false;
    void session.companySignInRequired(86400, '/rulebuilder').then(() => (settled = true));
    expect(blocked).toEqual(['company-sign-in-unconfirmed']);
    expect(session.hasEnded()).toBe(false);
    expect(await pending(session.authHeaders('get', API_URL))).toBe(true);
    expect(settled).toBe(false);
  });

  it('while the app is starting: a full-page sign-in with max_age and the address, no dialog', async () => {
    const { session, stateStorage, blocked } = await livePage({ inUse: false });

    const waiting = session.companySignInRequired(60, '/rulebuilder?x=1');
    void session.companySignInRequired(60, '/rulebuilder?x=1');

    await vi.waitFor(() => expect(navigations).toHaveLength(1));
    const url = new URL(navigations[0]);
    expect(`${url.origin}${url.pathname}`).toBe(metadata.authorization_endpoint);
    expect(url.searchParams.get('max_age')).toBe('60');
    expect(url.searchParams.get('login_hint')).toBe('anna@acme.test');
    expect(url.searchParams.get('scope')).toBe('openid');
    expect(url.searchParams.get('prompt')).toBeNull();
    const stored = JSON.parse(
      stateStorage.getItem(`oidc.${url.searchParams.get('state')}`) ?? '{}',
    ) as {
      data?: unknown;
    };
    expect(stored.data).toEqual({ kind: 'company-sign-in', returnTo: '/rulebuilder?x=1' });
    expect(session.hasEnded()).toBe(false);
    expect(await pending(waiting)).toBe(true);

    // Back on the callback, the same page: the API refusing again now blocks instead of looping.
    const callback = `${APP}/auth/callback?${new URLSearchParams({ code: 'code-1', state: url.searchParams.get('state') ?? '' })}`;
    expect(await session.completeSignIn(callback)).toEqual({
      kind: 'company-sign-in',
      returnTo: '/rulebuilder?x=1',
    });
    void session.companySignInRequired(60, '/rulebuilder?x=1');
    expect(blocked).toEqual(['company-sign-in-unconfirmed']);
    expect(navigations).toHaveLength(1);
  });

  it('asks an administrator for the code without max_age (the step-up never carries it)', async () => {
    const { session } = await livePage({ inUse: false });
    session.setKnownAdmin(true);

    void session.signIn('step-up', '/admin/users', { maxAge: 60 });

    await vi.waitFor(() => expect(navigations).toHaveLength(1));
    const url = new URL(navigations[0]);
    expect(url.searchParams.get('scope')).toBe('openid firebim:admin');
    expect(url.searchParams.get('max_age')).toBeNull();
    expect(url.searchParams.get('login_hint')).toBeNull();
  });

  it('changes nothing once the app is blocked, and joins a session that already ended', async () => {
    const notLinked = await livePage();
    notLinked.session.accountNotLinked();
    expect(await pending(notLinked.session.companySignInRequired(60, '/rulebuilder'))).toBe(true);
    expect(notLinked.session.hasEnded()).toBe(false);
    expect(navigations).toEqual([]);

    const { session, request } = await endedPage();
    void session.companySignInRequired(60, '/rulebuilder');
    // The page already waits for a sign-in, which re-authenticates in any case.
    expect(session.signInAgainReason()).toEqual({ kind: 'session-ended' });
    expect(await handOver(callbackFor(await session.prepareSignInAgain()))).toEqual({
      kind: 'signed-in',
    });
    expect((await request).Authorization).toBe('DPoP access-new');
  });
});

describe('the callback page in the sign-in tab', () => {
  it('learns that the page that prepared the request is gone', async () => {
    const url = `${APP}/auth/callback?code=c&state=nobody%3B${SIGN_IN_TAB_URL_STATE}`;
    expect(await handOver(url, { ackTimeoutMs: 50 })).toEqual({ kind: 'gone' });
  });

  it('tells a tab response from a redirect or iframe response', () => {
    expect(isSignInTabResponse(`${APP}/auth/callback?code=c&state=abc%3Btab`)).toBe(true);
    expect(isSignInTabResponse(`${APP}/auth/callback?code=c&state=abc`)).toBe(false);
    expect(isSignInTabResponse(`${APP}/auth/callback?error=login_required&state=abc`)).toBe(false);
  });
});

describe('unchanged', () => {
  it('a fresh visit without a session ends signed out, without the dialog', async () => {
    const manager = userManager();
    vi.spyOn(manager, 'signinSilent').mockRejectedValue(
      new ErrorResponse({ error: 'login_required' }),
    );
    const session = authSession(manager);

    expect(await session.restore()).toBeNull();
    expect(session.hasEnded()).toBe(false);
    expect(await session.authHeaders('get', API_URL)).toEqual({});
  });

  it('an explicit sign-out goes to Keycloak’s logout, without the dialog', async () => {
    const manager = userManager();
    const session = authSession(manager);
    await manager.storeUser(
      new User({
        access_token: 'a',
        id_token: idToken('u1'),
        token_type: 'DPoP',
        profile: { sub: 'u1', iss: ISSUER, aud: 'firebim-web', exp: 0, iat: 0 },
        expires_at: Math.floor(Date.now() / 1000) + 300,
      }),
    );
    await session.restore();
    const ended: boolean[] = [];
    session.onSessionEnded((value) => ended.push(value));

    void session.signOut();

    await vi.waitFor(() => expect(navigations).toHaveLength(1));
    expect(new URL(navigations[0]).pathname).toBe(new URL(metadata.end_session_endpoint).pathname);
    expect(ended).toEqual([]);
  });
});
