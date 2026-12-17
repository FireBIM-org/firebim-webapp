import {
  InMemoryWebStorage,
  IndexedDbDPoPStore,
  UserManager,
  WebStorageStateStore,
} from 'oidc-client-ts';

import { env } from '../../config/env';
import { UserActivity } from './activity';
import { resolveAuthConfig, userManagerSettings } from './config';
import { AuthSession } from './session';

export type { AuthSession } from './session';
export type { SigninKind, SigninState } from './requests';

let session: AuthSession | null = null;

/**
 * The browser's single auth session, created on first use. Null on the server: nothing
 * server-side holds or sees tokens.
 *
 * Storage:
 * - tokens (the oidc-client-ts user): in memory only (InMemoryWebStorage), lost on reload;
 * - the PKCE verifier and state while the browser is at the authorization server: sessionStorage,
 *   removed when the callback is processed (stale records after 15 minutes);
 * - the DPoP key pair: IndexedDB, as non-extractable WebCrypto keys (the private key cannot be
 *   read by script, only used to sign). It must survive the sign-in redirect because the
 *   authorization code is bound to it.
 */
export function getAuthSession(): AuthSession | null {
  if (typeof window === 'undefined') return null;
  if (!session) {
    const config = resolveAuthConfig(env, window.location.origin);
    const manager = new UserManager(
      userManagerSettings(config, {
        userStore: new WebStorageStateStore({ store: new InMemoryWebStorage() }),
        stateStore: new WebStorageStateStore({
          prefix: 'firebim.oidc.',
          store: window.sessionStorage,
        }),
        dpopStore: new IndexedDbDPoPStore(),
      }),
    );
    session = new AuthSession(manager, config, {
      hints: window.sessionStorage,
      fetch: window.fetch.bind(window),
      now: () => Date.now(),
      location: () => window.location.href,
      navigate: (url) => window.location.assign(url),
      activity: new UserActivity(window, document, () => Date.now()),
    });
  }
  return session;
}

/**
 * Keeps the session renewing while `task` runs: for an operation the user started and is waiting
 * for (UserActivity.busyWhile), never for polling. On the server, just the task.
 */
export function whileUserWaits<T>(task: Promise<T>): Promise<T> {
  return getAuthSession()?.busyWhile(task) ?? task;
}

/** The current path, to return to after a sign-in. */
export function currentPath(): string {
  if (typeof window === 'undefined') return '/dashboard';
  return `${window.location.pathname}${window.location.search}${window.location.hash}`;
}
