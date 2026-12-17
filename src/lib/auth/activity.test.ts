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

import { UserActivity } from './activity';
import { ADMIN_SCOPE, resolveAuthConfig, userManagerSettings, type DPoPStore } from './config';
import { AuthSession, RENEW_WHILE_ACTIVE_MS } from './session';

/**
 * Background renewal only while the user uses the tab, with the real oidc-client-ts UserManager
 * (its expiry timers, refresh grant and DPoP proofs) under fake timers, against a fake Keycloak.
 */

const ISSUER = 'https://auth.example/realms/firebim';
const metadata = {
  issuer: ISSUER,
  authorization_endpoint: `${ISSUER}/protocol/openid-connect/auth`,
  token_endpoint: `${ISSUER}/protocol/openid-connect/token`,
};
const config = resolveAuthConfig({
  oidcIssuer: ISSUER,
  oidcClientId: 'firebim-web',
  appUrl: 'https://app.example',
});
const API_URL = 'https://api.example/async/check-result/c1';
const USER_SCOPE = 'openid profile email';
const ADMIN = `${USER_SCOPE} ${ADMIN_SCOPE}`;

const MINUTE = 60_000;
/**
 * The fake Keycloak's idle limit, shorter than the realm's so that the tests reach it; the app
 * behaves the same for any limit longer than RENEW_WHILE_ACTIVE_MS.
 */
const SESSION_IDLE_MS = 30 * MINUTE;
/** The realm's accessTokenLifespan. */
const TOKEN_SECONDS = 300;

const json = (status: number, body: unknown) =>
  new Response(JSON.stringify(body), { status, headers: { 'Content-Type': 'application/json' } });

const profile = { sub: 'u1', iss: ISSUER, aud: 'firebim-web', exp: 0, iat: 0 };

/**
 * One Keycloak user session, which ends 30 minutes after its last use (a refresh or a sign-in).
 * Refresh tokens rotate (each works once) and expire 30 minutes after they were issued.
 */
class FakeKeycloak {
  private lastUse = Date.now();
  private issuedAt = new Map<string, number>();
  private serial = 0;
  /** The refresh tokens presented at the token endpoint, in order. */
  readonly presented: string[] = [];

  issue(scope: string) {
    this.lastUse = Date.now();
    this.serial += 1;
    const refresh_token = `refresh-${this.serial}`;
    this.issuedAt.set(refresh_token, Date.now());
    return {
      access_token: `access-${this.serial}`,
      refresh_token,
      token_type: 'DPoP',
      expires_in: TOKEN_SECONDS,
      scope,
    };
  }

  private sessionAlive(): boolean {
    return Date.now() - this.lastUse < SESSION_IDLE_MS;
  }

  readonly tokenEndpoint = async (_url: unknown, init?: RequestInit) => {
    const body = new URLSearchParams(String(init?.body));
    const token = body.get('refresh_token') ?? '';
    this.presented.push(token);
    const issued = this.issuedAt.get(token);
    this.issuedAt.delete(token);
    if (issued === undefined || Date.now() - issued >= SESSION_IDLE_MS || !this.sessionAlive()) {
      return json(400, { error: 'invalid_grant' });
    }
    return json(200, this.issue(body.get('scope') ?? ''));
  };

  /** Keycloak's answer to the hidden iframe (prompt=none, ordinary scope). */
  silentSignIn(): User {
    if (!this.sessionAlive()) throw new ErrorResponse({ error: 'login_required' });
    const { expires_in, ...tokens } = this.issue(USER_SCOPE);
    return new User({ ...tokens, profile, expires_at: Math.floor(Date.now() / 1000) + expires_in });
  }
}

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

/**
 * `window` and `document` as far as UserActivity uses them. Delivers events as the browser does
 * for real input (`isTrusted`), which Node's own events cannot be.
 */
function fakeBrowser() {
  type Name = 'window' | 'document';
  const listeners: Array<{ name: Name; type: string; capture: boolean; listener: EventListener }> =
    [];
  const target = (name: Name) => ({
    addEventListener: (
      type: string,
      listener: EventListenerOrEventListenerObject,
      options?: AddEventListenerOptions | boolean,
    ) => {
      const capture = typeof options === 'object' ? !!options.capture : !!options;
      listeners.push({ name, type, capture, listener: listener as EventListener });
    },
  });
  const document = Object.assign(target('document'), {
    visibilityState: 'visible' as DocumentVisibilityState,
  });
  /** `captureOnly`: an event on an element that does not bubble, seen here only on its way down. */
  const fire = (name: Name, type: string, init: object, captureOnly = false) => {
    const event = { type, isTrusted: true, ...init } as unknown as Event;
    for (const entry of listeners) {
      if (entry.name === name && entry.type === type && (entry.capture || !captureOnly)) {
        entry.listener(event);
      }
    }
  };
  let position = 0;
  return {
    window: target('window'),
    document,
    /** Input in the window; a pointer move goes to a new position unless `init` says where. */
    input: (type = 'pointermove', init: object = {}) => {
      position += 1;
      fire('window', type, { screenX: position, screenY: position, ...init });
    },
    /** A script moving the focus to an element. */
    focusElement: () => fire('window', 'focus', {}, true),
    setVisible: (visible: boolean) => {
      document.visibilityState = visible ? 'visible' : 'hidden';
      fire('document', 'visibilitychange', {});
    },
  };
}

/** A browser tab with its own tokens from a sign-in to `keycloak` with `scope`. */
async function openTab(keycloak: FakeKeycloak, scope = USER_SCOPE) {
  const browser = fakeBrowser();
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
  // The hidden iframe needs a browser: Keycloak's answer to it is stubbed, the refresh grant is
  // the library's own.
  const refreshGrant = manager.signinSilent.bind(manager);
  const silent = vi
    .spyOn(manager, 'signinSilent')
    .mockImplementation(async (args?: SigninSilentArgs) => {
      if (!args?.forceIframeAuth) return refreshGrant(args);
      const user = keycloak.silentSignIn();
      await manager.storeUser(user);
      await manager.events.load(user);
      return user;
    });
  const navigate = vi.fn();
  const session = new AuthSession(manager, config, {
    hints: new InMemoryWebStorage(),
    fetch: vi.fn() as unknown as typeof fetch,
    now: () => Date.now(),
    location: () => 'https://app.example/analysis/results',
    navigate,
    activity: new UserActivity(browser.window, browser.document, () => Date.now()),
  });
  const { expires_in, ...tokens } = keycloak.issue(scope);
  await manager.storeUser(
    new User({ ...tokens, profile, expires_at: Math.floor(Date.now() / 1000) + expires_in }),
  );
  await session.restore();
  const users: Array<User | null> = [];
  session.subscribe((user) => users.push(user));
  silentCalls.push(silent);
  return {
    session,
    navigate,
    /** The refresh grants and iframe sign-ins this tab started. */
    silent,
    /** Every user the session switched to (new tokens, or null when signed out). */
    users,
    input: browser.input,
    setVisible: browser.setVisible,
  };
}

/** Every tab's signinSilent, to wait for the renewals in flight. */
let silentCalls: Array<{ mock: { results: Array<{ value: unknown }> } }>;

/**
 * Lets the renewals in flight finish (the real WebCrypto signs their DPoP proofs, outside the
 * fake clock), including an iframe attempt that follows a refused refresh.
 */
async function settle(): Promise<void> {
  const running = () => silentCalls.flatMap((spy) => spy.mock.results.map((r) => r.value));
  for (let count = -1; count !== running().length;) {
    count = running().length;
    await Promise.allSettled(running());
    await vi.advanceTimersByTimeAsync(0);
  }
}

/** Moves the clock on in the library's 5-second timer steps, settling after each. */
async function elapse(ms: number): Promise<void> {
  for (let left = ms; left > 0; left -= 5000) {
    await vi.advanceTimersByTimeAsync(Math.min(5000, left));
    await settle();
  }
}

/** Resolves to `true` once `promise` has settled, `false` while it is pending. */
async function settled(promise: Promise<unknown>): Promise<boolean> {
  let done = false;
  void promise.finally(() => (done = true));
  await elapse(5000);
  return done;
}

let keycloak: FakeKeycloak;

beforeEach(() => {
  vi.useFakeTimers();
  vi.setSystemTime(new Date('2026-12-17T09:00:00Z'));
  // oidc-client-ts takes WebCrypto from `window`.
  vi.stubGlobal('window', { crypto: globalThis.crypto });
  keycloak = new FakeKeycloak();
  silentCalls = [];
  vi.stubGlobal('fetch', vi.fn(keycloak.tokenEndpoint));
});

afterEach(() => {
  vi.useRealTimers();
  vi.unstubAllGlobals();
});

describe('UserActivity', () => {
  function tracker() {
    const browser = fakeBrowser();
    const activity = new UserActivity(browser.window, browser.document, () => Date.now());
    const idle = () => vi.advanceTimersByTime(RENEW_WHILE_ACTIVE_MS);
    const active = () => activity.activeWithin(RENEW_WHILE_ACTIVE_MS);
    return { activity, browser, idle, active };
  }

  it.each([
    'pointerdown',
    'pointermove',
    'keydown',
    'wheel',
    'touchstart',
    'click',
    'input',
    'change',
    'drop',
    'paste',
    'focus',
  ])('counts %s', (type) => {
    const { browser, idle, active } = tracker();
    idle();
    expect(active()).toBe(false);
    browser.input(type);
    expect(active()).toBe(true);
  });

  it('counts the tab becoming visible, not it being hidden', () => {
    const { browser, idle, active } = tracker();
    idle();
    browser.setVisible(false);
    expect(active()).toBe(false);
    browser.setVisible(true);
    expect(active()).toBe(true);
  });

  it('does not count a pointer that rests while the page changes under it', () => {
    const { browser, idle, active } = tracker();
    browser.input('pointermove', { screenX: 400, screenY: 300 });
    idle();
    // The browser's own moves to update hover, as content scrolls or re-lays-out.
    browser.input('pointermove', { screenX: 400, screenY: 300 });
    browser.input('pointermove', { screenX: 400, screenY: 300 });
    expect(active()).toBe(false);
    browser.input('pointermove', { screenX: 401, screenY: 300 });
    expect(active()).toBe(true);
  });

  it('does not count scrolling, element focus or events dispatched by scripts', () => {
    const { browser, idle, active } = tracker();
    idle();
    browser.input('scroll');
    browser.input('mouseover');
    browser.focusElement();
    browser.input('keydown', { isTrusted: false });
    browser.input('click', { isTrusted: false });
    browser.input('pointermove', { isTrusted: false });
    expect(active()).toBe(false);
  });

  describe('busyWhile', () => {
    function deferred() {
      let resolve: (value: string) => void = () => undefined;
      let reject: (error: unknown) => void = () => undefined;
      const promise = new Promise<string>((res, rej) => {
        resolve = res;
        reject = rej;
      });
      return { promise, resolve, reject };
    }

    it('counts as use until the task succeeds, then not', async () => {
      const { activity, idle, active } = tracker();
      const task = deferred();
      const busy = activity.busyWhile(task.promise);
      idle();
      expect(active()).toBe(true);
      task.resolve('done');
      expect(await busy).toBe('done');
      // The end of the task is not input: the tab is idle again at once.
      expect(active()).toBe(false);
    });

    it('ends when the task fails', async () => {
      const { activity, idle, active } = tracker();
      const task = deferred();
      const busy = activity.busyWhile(task.promise);
      idle();
      task.reject(new Error('upload failed'));
      await expect(busy).rejects.toThrow('upload failed');
      expect(active()).toBe(false);
    });

    it('ends when the task is aborted', async () => {
      const { activity, idle, active } = tracker();
      const controller = new AbortController();
      const task = new Promise((_, reject) => {
        controller.signal.addEventListener('abort', () => reject(controller.signal.reason));
      });
      const busy = activity.busyWhile(task);
      idle();
      expect(active()).toBe(true);
      controller.abort();
      await expect(busy).rejects.toThrow(/abort/i);
      expect(active()).toBe(false);
    });

    it('counts while any of several tasks runs', async () => {
      const { activity, idle, active } = tracker();
      const first = deferred();
      const second = deferred();
      const both = [activity.busyWhile(first.promise), activity.busyWhile(second.promise)];
      idle();
      first.resolve('a');
      await both[0];
      expect(active()).toBe(true);
      second.resolve('b');
      await both[1];
      expect(active()).toBe(false);
    });

    it('wakes a renewal that is already waiting for the user', async () => {
      const { activity, idle } = tracker();
      idle();
      const waiting = activity.nextInput();
      void activity.busyWhile(new Promise(() => undefined));
      await waiting;
    });
  });

  it('wakes everyone waiting for the next input once', async () => {
    const { activity, browser } = tracker();
    const first = activity.nextInput();
    expect(activity.nextInput()).toBe(first);
    browser.input('keydown');
    await first;
    expect(activity.nextInput()).not.toBe(first);
  });
});

describe('background renewal', () => {
  it('renews before expiry while the user is using the tab', async () => {
    const tab = await openTab(keycloak);

    for (let minute = 0; minute < 60; minute += 3) {
      await elapse(3 * MINUTE);
      expect(tab.session.currentUser()?.expired).toBe(false);
      tab.input();
    }

    // A new token every 4 minutes (5-minute tokens, renewed a minute before expiry).
    expect(keycloak.presented).toHaveLength(15);
    expect(tab.silent.mock.calls.every(([args]) => args === undefined)).toBe(true);
    expect(tab.session.isSignedIn()).toBe(true);
  });

  it('stops 15 minutes after the last input: no token requests, no timers, no redirect', async () => {
    const tab = await openTab(keycloak);
    const resting = { screenX: 400, screenY: 300 };
    tab.input('pointermove', resting);

    // The page updates under the resting pointer; the browser's hover moves are not input.
    for (let minute = 0; minute < 3 * 60; minute += 1) {
      await elapse(MINUTE);
      tab.input('pointermove', resting);
    }

    // Renewed at 4, 8 and 12 minutes; the renewal due at 16 waits for the user.
    expect(keycloak.presented).toEqual(['refresh-1', 'refresh-2', 'refresh-3']);
    expect(tab.silent).toHaveBeenCalledTimes(3);
    expect(vi.getTimerCount()).toBe(0);
    // Still signed in as far as the page knows: nothing is shown or redirected while away.
    expect(tab.session.isSignedIn()).toBe(true);
    expect(tab.users).not.toContain(null);
    expect(tab.navigate).not.toHaveBeenCalled();
  });

  it('lets a background request with an expired token wait for the user, then send it', async () => {
    const tab = await openTab(keycloak);
    await elapse(20 * MINUTE);

    const request = tab.session.authHeaders('get', API_URL);
    expect(await settled(request)).toBe(false);
    await elapse(5 * MINUTE);
    expect(await settled(request)).toBe(false);
    expect(keycloak.presented).toHaveLength(3);

    tab.input();

    expect((await request).Authorization).toBe('DPoP access-5');
    expect(keycloak.presented).toEqual(['refresh-1', 'refresh-2', 'refresh-3', 'refresh-4']);
  });

  it('renews on the first input when the user returns within the session', async () => {
    const tab = await openTab(keycloak);
    await elapse(25 * MINUTE);
    expect(tab.session.currentUser()?.expired).toBe(true);

    tab.input('keydown');

    await settle();
    expect(tab.session.currentUser()?.access_token).toBe('access-5');
    expect(tab.session.currentUser()?.expired).toBe(false);
    // The renewal is the refresh grant; the iframe is not needed.
    expect(tab.silent).toHaveBeenLastCalledWith();
  });

  it('asks to sign in again when Keycloak has ended the session meanwhile', async () => {
    const tab = await openTab(keycloak);
    // The last renewal was at 12 minutes, so the session ends at 42.
    await elapse(45 * MINUTE);

    tab.input();

    await settle();
    // The refresh token was refused, then the iframe found no session.
    expect(keycloak.presented.at(-1)).toBe('refresh-4');
    expect(tab.silent).toHaveBeenLastCalledWith({ forceIframeAuth: true });
    // The page stays signed in as far as it knows and waits for the sign-in in another tab.
    expect(tab.session.hasEnded()).toBe(true);
    expect(tab.users).not.toContain(null);
    expect(await settled(tab.session.authHeaders('get', API_URL))).toBe(false);
  });

  it('makes one refresh for requests that wait at the same time', async () => {
    const tab = await openTab(keycloak);
    await elapse(20 * MINUTE);

    const requests = [
      tab.session.authHeaders('get', API_URL),
      tab.session.authHeaders('get', 'https://api.example/users/me'),
    ];
    // A 401 on a third request asks for the same refresh.
    const fromUnauthorized = tab.session.refresh();
    tab.input('wheel');

    const [a, b] = await Promise.all(requests);
    expect(a.Authorization).toBe('DPoP access-5');
    expect(b.Authorization).toBe('DPoP access-5');
    expect((await fromUnauthorized)?.access_token).toBe('access-5');
    expect(keycloak.presented).toHaveLength(4);
  });

  it('treats the token with the admin scope the same way, and keeps the scope', async () => {
    const tab = await openTab(keycloak, ADMIN);
    expect(tab.session.isElevated()).toBe(true);

    await elapse(25 * MINUTE);
    expect(keycloak.presented).toHaveLength(3);
    tab.input('pointerdown');

    await settle();
    expect(keycloak.presented).toHaveLength(4);
    expect(tab.session.currentUser()?.expired).toBe(false);
    expect(tab.session.isElevated()).toBe(true);
    const lastBody = new URLSearchParams(
      String(vi.mocked(fetch).mock.calls.at(-1)?.[1]?.body ?? ''),
    );
    expect(lastBody.get('scope')).toBe(ADMIN);
  });

  it('does not renew for a hidden tab, and renews when it is shown again', async () => {
    const tab = await openTab(keycloak);
    await elapse(MINUTE);
    tab.setVisible(false);
    await elapse(25 * MINUTE);
    // Hiding is not use: the renewals stop 15 minutes after the tab was opened.
    expect(keycloak.presented).toHaveLength(3);
    const request = tab.session.authHeaders('get', API_URL);
    expect(await settled(request)).toBe(false);

    tab.setVisible(true);

    expect((await request).Authorization).toBe('DPoP access-5');
  });
});

describe('an operation the user started and waits for', () => {
  it('keeps renewing while it runs past the window, and stops when it ends', async () => {
    const tab = await openTab(keycloak);
    let finish: () => void = () => undefined;
    // An upload: parsing and sending the file take an hour after the drop, without input.
    const upload = tab.session.busyWhile(
      new Promise<void>((resolve) => (finish = resolve)).then(() =>
        tab.session.authHeaders('post', 'https://api.example/ifc-models/m1/data-payload'),
      ),
    );

    await elapse(60 * MINUTE);
    // Renewed every 4 minutes throughout, so the last step finds a valid token and does not
    // wait for the mouse.
    expect(keycloak.presented).toHaveLength(15);
    finish();
    expect((await upload).Authorization).toBe('DPoP access-16');

    // The upload is over and nobody has touched the tab since the drop: renewals stop.
    await elapse(25 * MINUTE);
    expect(keycloak.presented).toHaveLength(15);
  });

  it('lets a renewal that is already waiting for the user go ahead', async () => {
    const tab = await openTab(keycloak);
    await elapse(20 * MINUTE);
    const request = tab.session.authHeaders('get', API_URL);
    expect(await settled(request)).toBe(false);

    void tab.session.busyWhile(new Promise(() => undefined));

    expect((await request).Authorization).toBe('DPoP access-5');
  });
});

describe('two tabs in one Keycloak session', () => {
  it('brings an idle tab back through the session that the active tab kept alive', async () => {
    const active = await openTab(keycloak);
    const idle = await openTab(keycloak);

    for (let minute = 0; minute < 60; minute += 3) {
      await elapse(3 * MINUTE);
      active.input();
    }
    // The idle tab renewed three times, at 4, 8 and 12 minutes, then stopped.
    expect(active.silent).toHaveBeenCalledTimes(15);
    expect(idle.silent).toHaveBeenCalledTimes(3);

    idle.input();

    // Its refresh token is older than 30 minutes and refused, but the session lives: the
    // hidden iframe gets new tokens and the tab stays signed in.
    await settle();
    expect(idle.silent).toHaveBeenLastCalledWith({ forceIframeAuth: true });
    expect(idle.session.currentUser()?.expired).toBe(false);
    expect(idle.users).not.toContain(null);
    expect(idle.navigate).not.toHaveBeenCalled();
    expect(active.session.isSignedIn()).toBe(true);
  });

  it('asks both to sign in again once neither has been used for longer than the session lasts', async () => {
    const first = await openTab(keycloak);
    const second = await openTab(keycloak);
    await elapse(3 * 60 * MINUTE);

    first.input();
    second.input();

    await settle();
    expect(first.session.hasEnded()).toBe(true);
    expect(second.session.hasEnded()).toBe(true);
  });
});
