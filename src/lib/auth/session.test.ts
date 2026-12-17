import { ErrorResponse, ErrorTimeout, InMemoryWebStorage, User } from 'oidc-client-ts';
import { describe, expect, it, vi } from 'vitest';

import { resolveAuthConfig } from './config';
import {
  AuthSession,
  REDIRECT_COOLDOWN_MS,
  SIGN_IN_AGAIN_STARTED_HINT,
  STEP_UP_STARTED_HINT,
  type UserManagerLike,
} from './session';

const config = resolveAuthConfig({
  oidcIssuer: 'https://auth.example/realms/firebim',
  oidcClientId: 'firebim-web',
  appUrl: 'https://app.example',
});

function user(overrides: Partial<ConstructorParameters<typeof User>[0]> = {}): User {
  return new User({
    access_token: 'access',
    token_type: 'DPoP',
    scope: 'openid profile email',
    profile: { sub: 'u1', iss: 'i', aud: 'a', exp: 0, iat: 0 },
    expires_at: Math.floor(Date.now() / 1000) + 300,
    ...overrides,
  });
}

/** How oidc-client-ts reports each kind of failure. */
const refused = (error: string) => new ErrorResponse({ error });
const offline = () => new TypeError('Failed to fetch');
const iframeTimeout = () => new ErrorTimeout('IFrame timed out without a response');

/** A tab in use. Idle tabs are tested in activity.test.ts. */
const inUse = {
  activeWithin: () => true,
  nextInput: () => new Promise<void>(() => undefined),
  busyWhile: <T>(task: Promise<T>) => task,
};

function fakeManager(overrides: Partial<Record<keyof UserManagerLike, unknown>> = {}) {
  const expiring: Array<() => void> = [];
  const manager = {
    getUser: vi.fn(async () => null),
    signinSilent: vi.fn(async () => user()),
    signinRedirect: vi.fn(async () => undefined),
    signinCallback: vi.fn(async () => undefined),
    signoutRedirect: vi.fn(async () => undefined),
    removeUser: vi.fn(async () => undefined),
    dpopProof: vi.fn(async () => 'proof'),
    clearStaleState: vi.fn(async () => undefined),
    events: {
      addUserLoaded: vi.fn(),
      addUserUnloaded: vi.fn(),
      addAccessTokenExpiring: vi.fn((cb: () => void) => expiring.push(cb)),
    },
    metadataService: { getRevocationEndpoint: vi.fn(async () => undefined) },
    /** Fires the access-token-expiring timer. */
    expire: () => expiring.forEach((cb) => cb()),
    ...overrides,
  };
  return manager;
}

function session(manager: ReturnType<typeof fakeManager>, now = () => 1_000_000) {
  const hints = new InMemoryWebStorage();
  const auth = new AuthSession(manager as unknown as UserManagerLike, config, {
    hints,
    fetch: vi.fn() as unknown as typeof fetch,
    now,
    location: () => 'https://app.example/dashboard',
    navigate: vi.fn(),
    activity: inUse,
  });
  return { auth, hints };
}

describe('AuthSession.restore', () => {
  it('restores silently through the iframe (prompt=none) once per page', async () => {
    const manager = fakeManager();
    const { auth } = session(manager);
    const listener = vi.fn();
    auth.subscribe(listener);

    const [a, b] = await Promise.all([auth.restore(), auth.restore()]);

    expect(a).toBe(b);
    expect(manager.signinSilent).toHaveBeenCalledTimes(1);
    expect(manager.signinSilent).toHaveBeenCalledWith({ forceIframeAuth: true });
    expect(listener).toHaveBeenCalledWith(a);
    expect(auth.currentUser()).toBe(a);
  });

  it('ends signed out when the authorization server has no session', async () => {
    const manager = fakeManager({
      signinSilent: vi.fn(async () => {
        throw refused('login_required');
      }),
    });
    const { auth } = session(manager);
    expect(await auth.restore()).toBeNull();
    expect(await auth.authHeaders('get', '/users/me')).toEqual({});
  });

  it('never asks for the admin scope silently (Keycloak wants the one-time code each time)', async () => {
    const manager = fakeManager();
    const { auth } = session(manager);
    auth.setKnownAdmin(true);

    await auth.restore();

    expect(manager.signinSilent).toHaveBeenCalledTimes(1);
    expect(manager.signinSilent).toHaveBeenCalledWith({ forceIframeAuth: true });
  });
});

describe('AuthSession.refresh', () => {
  it('uses the refresh token, one refresh at a time', async () => {
    const manager = fakeManager({
      getUser: vi.fn(async () => user({ refresh_token: 'r1' })),
      signinSilent: vi.fn(async () => user({ access_token: 'access-2', refresh_token: 'r2' })),
    });
    const { auth } = session(manager);
    await auth.restore();

    const [a, b] = await Promise.all([auth.refresh(), auth.refresh()]);

    expect(a).toBe(b);
    expect(a?.access_token).toBe('access-2');
    expect(manager.signinSilent).toHaveBeenCalledTimes(1);
    expect(manager.signinSilent).toHaveBeenCalledWith();
  });

  it('falls back to the iframe when the refresh token is refused, then waits for a new sign-in', async () => {
    const manager = fakeManager({
      getUser: vi.fn(async () => user({ refresh_token: 'r1' })),
      signinSilent: vi
        .fn()
        .mockRejectedValueOnce(refused('invalid_grant'))
        .mockRejectedValueOnce(refused('login_required')),
    });
    const { auth } = session(manager);
    await auth.restore();
    const listener = vi.fn();
    auth.subscribe(listener);

    const ended = vi.fn();
    auth.onSessionEnded(ended);

    void auth.refresh();
    await vi.waitFor(() => expect(ended).toHaveBeenCalledWith(true));
    expect(manager.signinSilent).toHaveBeenNthCalledWith(1);
    expect(manager.signinSilent).toHaveBeenNthCalledWith(2, { forceIframeAuth: true });
    // The page keeps its user until the user signs in again (sign-in-tab.test.ts).
    expect(auth.hasEnded()).toBe(true);
    expect(auth.isSignedIn()).toBe(true);
    expect(listener).not.toHaveBeenCalled();
    expect(manager.removeUser).not.toHaveBeenCalled();
  });

  // Two tabs hold tokens from separate sign-ins. Should Keycloak still refuse one tab's refresh
  // token after the other tab refreshed (reuse detection per client session), that tab keeps
  // working through the user's session at Keycloak.
  it('gets new tokens through the iframe when a refresh token is refused but the session lives', async () => {
    const manager = fakeManager({
      getUser: vi.fn(async () => user({ refresh_token: 'r1' })),
      signinSilent: vi
        .fn()
        .mockRejectedValueOnce(refused('invalid_grant'))
        .mockResolvedValueOnce(user({ access_token: 'from-iframe', refresh_token: 'r9' })),
    });
    const { auth } = session(manager);
    await auth.restore();

    expect((await auth.refresh())?.access_token).toBe('from-iframe');
    expect(manager.removeUser).not.toHaveBeenCalled();
  });

  it('keeps the tokens when the authorization server cannot be reached, and recovers later', async () => {
    const manager = fakeManager({
      getUser: vi.fn(async () => user({ refresh_token: 'r1' })),
      signinSilent: vi
        .fn()
        .mockRejectedValueOnce(offline())
        .mockRejectedValueOnce(iframeTimeout())
        .mockResolvedValueOnce(user({ access_token: 'access-2', refresh_token: 'r2' })),
    });
    const { auth } = session(manager);
    const restored = await auth.restore();
    const listener = vi.fn();
    auth.subscribe(listener);

    // The network refresh fails, then the iframe times out: no new token, but still signed in.
    expect(await auth.refresh()).toBeNull();
    expect(manager.signinSilent).toHaveBeenNthCalledWith(1);
    expect(manager.signinSilent).toHaveBeenNthCalledWith(2, { forceIframeAuth: true });
    expect(auth.currentUser()).toBe(restored);
    expect(auth.isSignedIn()).toBe(true);
    expect(listener).not.toHaveBeenCalled();
    expect(manager.removeUser).not.toHaveBeenCalled();

    // Back online: the next attempt uses the kept refresh token.
    expect((await auth.refresh())?.access_token).toBe('access-2');
    expect(manager.signinSilent).toHaveBeenNthCalledWith(3);
  });

  it.each([
    ['a server error', refused('temporarily_unavailable')],
    ['a response without an OAuth error', new Error('Bad Gateway (502)')],
  ])('keeps the tokens after %s from the iframe', async (_kind, error) => {
    const manager = fakeManager({
      getUser: vi.fn(async () => user({ refresh_token: 'r1' })),
      signinSilent: vi
        .fn()
        .mockRejectedValueOnce(refused('invalid_grant'))
        .mockRejectedValueOnce(error),
    });
    const { auth } = session(manager);
    await auth.restore();

    expect(await auth.refresh()).toBeNull();
    expect(auth.isSignedIn()).toBe(true);
  });

  it('renews shortly before expiry through the same single refresh as a 401', async () => {
    let finish: (value: User) => void = () => undefined;
    const manager = fakeManager({
      getUser: vi.fn(async () => user({ refresh_token: 'r1' })),
      signinSilent: vi.fn(() => new Promise<User>((r) => (finish = r))),
    });
    const { auth } = session(manager);
    await auth.restore();

    // The expiring timer fires while a 401 asks for a refresh: one refresh-token grant, so the
    // rotating refresh token is never presented twice (which Keycloak treats as a replay).
    manager.expire();
    const fromRequest = auth.refresh();
    finish(user({ access_token: 'access-2', refresh_token: 'r2' }));

    expect((await fromRequest)?.access_token).toBe('access-2');
    expect(manager.signinSilent).toHaveBeenCalledTimes(1);
  });
});

describe('AuthSession.authHeaders', () => {
  it('sends the token as DPoP with a proof for the method and the URL without query', async () => {
    const manager = fakeManager();
    const { auth } = session(manager);
    const restored = await auth.restore();

    const headers = await auth.authHeaders('patch', 'https://api.example/admin/users/1?x=1');

    expect(headers).toEqual({ Authorization: 'DPoP access', DPoP: 'proof' });
    expect(manager.dpopProof).toHaveBeenCalledWith(
      'https://api.example/admin/users/1',
      restored,
      'PATCH',
      undefined,
    );
  });

  it('refreshes an expired access token before the request', async () => {
    const expired = user({ refresh_token: 'r1', expires_at: Math.floor(Date.now() / 1000) - 10 });
    const manager = fakeManager({
      signinSilent: vi
        .fn()
        .mockResolvedValueOnce(expired)
        .mockResolvedValueOnce(user({ access_token: 'access-2', refresh_token: 'r2' })),
    });
    const { auth } = session(manager);
    await auth.restore();

    const headers = await auth.authHeaders('get', 'https://api.example/users/me');

    expect(headers.Authorization).toBe('DPoP access-2');
    // The refresh-token grant (no arguments), not the iframe.
    expect(manager.signinSilent).toHaveBeenLastCalledWith();
  });

  it('replaces an expired token without a refresh token through the iframe', async () => {
    const expired = user({ expires_at: Math.floor(Date.now() / 1000) - 10 });
    const manager = fakeManager({
      signinSilent: vi
        .fn()
        .mockResolvedValueOnce(expired)
        .mockResolvedValueOnce(user({ access_token: 'access-2' })),
    });
    const { auth } = session(manager);
    await auth.restore();

    const headers = await auth.authHeaders('get', 'https://api.example/users/me');

    expect(headers.Authorization).toBe('DPoP access-2');
    expect(manager.signinSilent).toHaveBeenLastCalledWith({ forceIframeAuth: true });
  });

  it('waits for the restore on page load before answering', async () => {
    let resolve: (value: User) => void = () => undefined;
    const manager = fakeManager({
      signinSilent: vi.fn(() => new Promise<User>((r) => (resolve = r))),
    });
    const { auth } = session(manager);
    void auth.restore();
    const pending = auth.authHeaders('get', 'https://api.example/users/me');
    await vi.waitFor(() => expect(manager.signinSilent).toHaveBeenCalled());
    resolve(user({ access_token: 'late' }));
    expect((await pending).Authorization).toBe('DPoP late');
  });
});

describe('AuthSession.accountNotLinked', () => {
  it('tells the listeners once and sends no request after it', async () => {
    const manager = fakeManager();
    const { auth } = session(manager);
    await auth.restore();
    const listener = vi.fn();
    auth.onBlocked(listener);

    auth.accountNotLinked();
    auth.accountNotLinked();

    expect(listener).toHaveBeenCalledTimes(1);
    expect(listener).toHaveBeenCalledWith('account-not-linked');
    expect(auth.blockedReason()).toBe('account-not-linked');
    let answered = false;
    void auth.authHeaders('get', 'https://api.example/ifc-models').then(() => (answered = true));
    await new Promise((resolve) => setTimeout(resolve, 20));
    expect(answered).toBe(false);
    expect(manager.dpopProof).not.toHaveBeenCalled();
    // Still signed in: the page can sign out, which revokes the tokens.
    expect(auth.isSignedIn()).toBe(true);
    expect(auth.hasEnded()).toBe(false);
  });

  it('stops renewing the token', async () => {
    const manager = fakeManager({ getUser: vi.fn(async () => user({ refresh_token: 'r1' })) });
    const { auth } = session(manager);
    await auth.restore();

    auth.accountNotLinked();
    manager.expire();

    expect(manager.signinSilent).not.toHaveBeenCalled();
  });
});

describe('AuthSession.companySignInRequired', () => {
  it('blocks only right after a company sign-in; a later refusal asks for one again', async () => {
    let now = 1_000_000;
    const manager = fakeManager({
      signinCallback: vi.fn(async () =>
        user({ refresh_token: 'r1', userState: { kind: 'company-sign-in', returnTo: '/x' } }),
      ),
    });
    const { auth } = session(manager, () => now);
    await auth.completeSignIn('https://app.example/auth/callback?code=c&state=s');
    auth.noteUserAccepted();

    now += 30_000;
    void auth.companySignInRequired(60, '/x');
    expect(auth.blockedReason()).toBe('company-sign-in-unconfirmed');

    const later = session(fakeManager({ signinCallback: manager.signinCallback }), () => now).auth;
    await later.completeSignIn('https://app.example/auth/callback?code=c2&state=s2');
    later.noteUserAccepted();
    now += REDIRECT_COOLDOWN_MS + 1;
    void later.companySignInRequired(60, '/x');
    expect(later.blockedReason()).toBeNull();
    expect(later.signInAgainReason()).toEqual({ kind: 'company-sign-in', maxAge: 60 });
  });

  it('keeps the renewal timer from refreshing while the page waits (no token request)', async () => {
    const manager = fakeManager({ getUser: vi.fn(async () => user({ refresh_token: 'r1' })) });
    const { auth } = session(manager);
    await auth.restore();
    auth.noteUserAccepted();
    void auth.companySignInRequired(86400, '/x');

    manager.expire();
    const fromUnauthorized = auth.refresh();

    expect(manager.signinSilent).not.toHaveBeenCalled();
    let settled = false;
    void fromUnauthorized.then(() => (settled = true));
    await new Promise((resolve) => setTimeout(resolve, 20));
    expect(settled).toBe(false);
  });
});

describe('AuthSession step-up', () => {
  it('is only allowed for known admins and not again within the cooldown', async () => {
    let now = 1_000_000;
    const manager = fakeManager();
    const { auth, hints } = session(manager, () => now);

    expect(auth.canStartStepUp()).toBe(false);
    auth.setKnownAdmin(true);
    expect(auth.canStartStepUp()).toBe(true);

    await auth.signIn('step-up', '/admin');
    expect(hints.getItem(STEP_UP_STARTED_HINT)).toBe(String(now));
    expect(auth.canStartStepUp()).toBe(false);
    now += REDIRECT_COOLDOWN_MS + 1;
    expect(auth.canStartStepUp()).toBe(true);
  });

  it('starts the step-up asked for by the API only for admins', async () => {
    let now = 1_000_000;
    const manager = fakeManager();
    const { auth } = session(manager, () => now);

    auth.stepUp('/admin');
    expect(manager.signinRedirect).not.toHaveBeenCalled();

    auth.setKnownAdmin(true);
    auth.stepUp('/admin/users');
    await vi.waitFor(() => expect(manager.signinRedirect).toHaveBeenCalledTimes(1));
    expect(manager.signinRedirect).toHaveBeenCalledWith({
      state: { kind: 'step-up', returnTo: '/admin/users' },
      scope: 'openid firebim:admin',
    });
  });

  it('completes a step-up with the admin scope and returns to the page', async () => {
    const manager = fakeManager({
      signinCallback: vi.fn(async () =>
        user({
          scope: 'openid profile email firebim:admin',
          userState: { kind: 'step-up', returnTo: '/admin/users' },
        }),
      ),
    });
    const { auth } = session(manager);

    const state = await auth.completeSignIn('https://app.example/auth/callback?code=c&state=s');

    expect(state).toEqual({ kind: 'step-up', returnTo: '/admin/users' });
    expect(auth.isElevated()).toBe(true);
  });

  it('handles each callback URL once (React strict mode runs effects twice)', async () => {
    const manager = fakeManager({
      signinCallback: vi.fn(async () =>
        user({ userState: { kind: 'login', returnTo: 'https://evil.example/' } }),
      ),
    });
    const { auth } = session(manager);
    const url = 'https://app.example/auth/callback?code=c&state=s';

    const [a, b] = await Promise.all([auth.completeSignIn(url), auth.completeSignIn(url)]);

    expect(manager.signinCallback).toHaveBeenCalledTimes(1);
    expect(a).toBe(b);
    // A return URL that would leave the app is replaced.
    expect(a?.returnTo).toBe('/dashboard');
  });

  it('resolves to null in the silent-restore iframe', async () => {
    const manager = fakeManager({ signinCallback: vi.fn(async () => undefined) });
    const { auth } = session(manager);
    expect(await auth.completeSignIn('https://app.example/auth/callback?code=c')).toBeNull();
  });
});

describe('AuthSession.signInAgain', () => {
  it('signs in again after a refused token, but not again within the cooldown', async () => {
    let now = 1_000_000;
    const manager = fakeManager();
    const { auth, hints } = session(manager, () => now);

    auth.signInAgain('/ifc-models');
    await vi.waitFor(() => expect(manager.signinRedirect).toHaveBeenCalledTimes(1));
    expect(manager.signinRedirect).toHaveBeenCalledWith({
      state: { kind: 'login', returnTo: '/ifc-models' },
    });
    expect(hints.getItem(SIGN_IN_AGAIN_STARTED_HINT)).toBe(String(now));

    // Back from the authorization server (a new page, a new session object), and the API still
    // refuses the token: no second redirect, so the page shows its error instead of looping.
    const again = new AuthSession(manager as unknown as UserManagerLike, config, {
      hints,
      fetch: vi.fn() as unknown as typeof fetch,
      now: () => now,
      location: () => 'https://app.example/ifc-models',
      navigate: vi.fn(),
      activity: inUse,
    });
    again.signInAgain('/ifc-models');
    now += REDIRECT_COOLDOWN_MS + 1;
    again.signInAgain('/ifc-models');
    await vi.waitFor(() => expect(manager.signinRedirect).toHaveBeenCalledTimes(2));
  });
});

describe('AuthSession.signOut', () => {
  it('without an ID token, clears the tokens and goes to the start page', async () => {
    const manager = fakeManager();
    const hints = new InMemoryWebStorage();
    const navigate = vi.fn();
    const auth = new AuthSession(manager as unknown as UserManagerLike, config, {
      hints,
      fetch: vi.fn() as unknown as typeof fetch,
      now: () => 0,
      location: () => 'https://app.example/',
      navigate,
      activity: inUse,
    });
    hints.setItem(STEP_UP_STARTED_HINT, '1');

    await auth.signOut();

    expect(manager.signoutRedirect).not.toHaveBeenCalled();
    expect(manager.removeUser).toHaveBeenCalled();
    expect(navigate).toHaveBeenCalledWith('https://app.example/');
    expect(hints.getItem(STEP_UP_STARTED_HINT)).toBeFalsy();
  });
});
