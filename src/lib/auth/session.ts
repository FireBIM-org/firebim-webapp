import { ErrorResponse, OidcClient, User, type UserManager } from 'oidc-client-ts';

import type { UserActivity } from './activity';
import type { AuthConfig } from './config';

import {
  dpopTargetUri,
  hasScope,
  isSigninState,
  safeReturnTo,
  signinRedirectArgs,
  type SigninKind,
  type SigninState,
} from './requests';
import { listenForSignIn, SIGN_IN_TAB_URL_STATE, type SignInResult } from './sign-in-tab';

/** The parts of oidc-client-ts's UserManager that the session uses (a seam for tests). */
export type UserManagerLike = Pick<
  UserManager,
  | 'getUser'
  | 'signinSilent'
  | 'signinRedirect'
  | 'signinCallback'
  | 'signinRedirectCallback'
  | 'generateDPoPJkt'
  | 'settings'
  | 'signoutRedirect'
  | 'removeUser'
  | 'dpopProof'
  | 'clearStaleState'
  | 'events'
  | 'metadataService'
>;

/** sessionStorage in the browser. Holds hints, never a token. */
export type HintStore = Pick<Storage, 'getItem' | 'setItem' | 'removeItem'>;

export interface AuthSessionDeps {
  hints: HintStore;
  fetch: typeof fetch;
  now: () => number;
  /** The current page URL, the base for relative request URLs. */
  location: () => string;
  navigate: (url: string) => void;
  /** When the user last used this tab. */
  activity: Pick<UserActivity, 'activeWithin' | 'nextInput' | 'busyWhile'>;
}

/**
 * When the last automatic redirect of each kind started. If the API still refuses the tokens the
 * browser came back with, the same redirect would run again at once, in a loop through the
 * authorization server; these stop that.
 */
export const STEP_UP_STARTED_HINT = 'firebim.auth.step-up-started';
export const SIGN_IN_AGAIN_STARTED_HINT = 'firebim.auth.sign-in-again-started';
export const REDIRECT_COOLDOWN_MS = 60_000;

/**
 * Tokens are renewed only while the user has used the tab within this time. Every renewal also
 * counts as use of the Keycloak session, so without this rule an open tab that nobody uses would
 * keep its session alive up to the realm's maximum session length, and keep calling the API. With
 * it, an unused tab stops renewing and polling after this time plus the rest of the token's life,
 * and its session ends after the realm's idle limit (`ssoSessionIdleTimeout`) unless the user
 * comes back. Someone watching a page that updates itself keeps getting updates meanwhile.
 */
export const RENEW_WHILE_ACTIVE_MS = 15 * 60_000;

export type AuthListener = (user: User | null) => void;
export type SessionEndedListener = (ended: boolean) => void;
export type SignInAgainFailedListener = (error: unknown) => void;

/**
 * How many prepared sign-in requests stay valid: the dialog prepares its two links ("Sign in
 * again" and "Use another account") again from time to time, and a tab opened from the links of
 * the last two rounds before must still be able to finish.
 */
const PREPARED_SIGN_INS_KEPT = 6;

/**
 * Who signed in before, for the sign-in after the session ended: Keycloak fills in the address
 * (a password user only types the password) and can send a company user straight to their
 * company's sign-in. The email address, else the username. Someone else signs in through a
 * request without it (prepareSignInAgain with `anotherAccount`).
 */
function loginHint(user: User | null): string | undefined {
  return user?.profile.email ?? user?.profile.preferred_username ?? undefined;
}

/** OAuth error codes that mean "not now, try later", not "no". */
const TRANSIENT_ERRORS = new Set(['server_error', 'temporarily_unavailable']);

/**
 * Whether a failed refresh or silent sign-in is the authorization server's answer "no" (an OAuth
 * error response such as `invalid_grant` or `login_required`), not "could not find out". The
 * library throws an ErrorResponse for an OAuth error from the token endpoint or in the redirect,
 * an ErrorTimeout when the request or the hidden iframe got no answer in time, the browser's
 * TypeError when fetch could not reach the server, and a plain Error for a response without an
 * OAuth error (such as a 502 page).
 */
export function isRefusal(error: unknown): boolean {
  return error instanceof ErrorResponse && !TRANSIENT_ERRORS.has(error.error ?? '');
}

/**
 * All token handling of the web app. Tokens live only in the UserManager's in-memory store
 * (and in this object); nothing writes them to localStorage, sessionStorage or cookies. Each tab
 * has its own tokens from its own sign-in or silent restore, so tabs never share a refresh token.
 *
 * - restore(): on page load, gets tokens without user interaction (hidden iframe, prompt=none)
 *   if the user still has a session at the authorization server.
 * - authHeaders(): `Authorization: DPoP <token>` and a fresh DPoP proof for one API request.
 * - refresh(): a new access token with the (rotating) refresh token, one at a time; also runs
 *   shortly before the access token expires. Waits for the user's next input when nobody has
 *   used the tab for RENEW_WHILE_ACTIVE_MS.
 * - signIn()/completeSignIn(): Authorization Code with PKCE through a full-page redirect.
 * - signOut(): revokes the refresh token and ends the session at the authorization server.
 */
export class AuthSession {
  private user: User | null = null;
  private listeners = new Set<AuthListener>();
  private restoring: Promise<User | null> | null = null;
  private refreshing: Promise<User | null> | null = null;
  private callbacks = new Map<string, Promise<SigninState | null>>();
  private redirecting = false;
  private knownAdmin = false;
  /** Set while a page that was signed in waits for the user to sign in again (prepareSignInAgain). */
  private ended: { promise: Promise<User>; resume: (user: User) => void } | null = null;
  private endedListeners = new Set<SessionEndedListener>();
  /** oidc-client-ts's protocol client on the manager's settings, for prepareSignInAgain. */
  private client: OidcClient | null = null;
  /** The prepared sign-in requests (state id) still listened for, newest last. */
  private prepared: Array<{ id: string; stop: () => void }> = [];
  private signInAgainFailedListeners = new Set<SignInAgainFailedListener>();
  /** Set once the API said this sign-in is not linked to the FireBIM account (accountNotLinked). */
  private notLinked = false;
  private notLinkedListeners = new Set<() => void>();

  constructor(
    private readonly manager: UserManagerLike,
    readonly config: AuthConfig,
    private readonly deps: AuthSessionDeps,
  ) {
    manager.events.addUserLoaded((user) => {
      // After the session ended, completeSignInAgain decides what the new user's tokens are for.
      if (!this.ended) this.setUser(user);
    });
    manager.events.addUserUnloaded(() => {
      this.setUser(null);
    });
    manager.events.addAccessTokenExpiring(() => {
      // A sign-in the API does not accept is not kept alive: its page sends no requests.
      if (!this.notLinked) void this.refresh();
    });
  }

  currentUser(): User | null {
    return this.user;
  }

  isSignedIn(): boolean {
    return this.user !== null;
  }

  /** Whether the session of this signed-in page has ended and the user has to sign in again. */
  hasEnded(): boolean {
    return this.ended !== null;
  }

  /** Whether the API refused this sign-in as not linked to the FireBIM account with its username. */
  isAccountNotLinked(): boolean {
    return this.notLinked;
  }

  onAccountNotLinked(listener: () => void): () => void {
    this.notLinkedListeners.add(listener);
    return () => {
      this.notLinkedListeners.delete(listener);
    };
  }

  /**
   * The API answered 409 ACCOUNT_NOT_LINKED: every request with this sign-in would get the same
   * answer, so none is sent any more (authHeaders never resolves) until the page is loaded again,
   * by which time an administrator may have linked the account.
   */
  accountNotLinked(): void {
    if (this.notLinked) return;
    this.notLinked = true;
    for (const listener of this.notLinkedListeners) listener();
  }

  onSessionEnded(listener: SessionEndedListener): () => void {
    this.endedListeners.add(listener);
    return () => {
      this.endedListeners.delete(listener);
    };
  }

  subscribe(listener: AuthListener): () => void {
    this.listeners.add(listener);
    return () => {
      this.listeners.delete(listener);
    };
  }

  /** The issuer's token endpoint (from its discovery document), for developer documentation. */
  async tokenEndpoint(): Promise<string | undefined> {
    return this.manager.metadataService.getTokenEndpoint();
  }

  /** Whether the current tokens carry the admin scope. */
  isElevated(): boolean {
    return hasScope(this.user?.scope, this.config.adminScope);
  }

  /** From GET /users/me `is_admin`. Only admins are ever sent to a step-up login. */
  setKnownAdmin(isAdmin: boolean): void {
    this.knownAdmin = isAdmin;
  }

  /**
   * Restores the session on page load, once. Resolves to null when the user is not signed in at
   * the authorization server (login_required), or when that cannot be found out in time.
   */
  restore(): Promise<User | null> {
    if (!this.restoring) {
      this.restoring = (async () => {
        const existing = await this.manager.getUser();
        if (existing && !existing.expired) return this.setUser(existing);
        void this.manager.clearStaleState().catch(() => undefined);
        return this.silentSignin();
      })();
    }
    return this.restoring;
  }

  /**
   * A new access token: with the refresh token when there is one, else through the iframe.
   * Resolves to null when there is none; the user stays signed in with the current tokens if the
   * authorization server could not be reached, so the next request or expiry tries again.
   *
   * When nobody has used the tab for RENEW_WHILE_ACTIVE_MS, it first waits for the user's next
   * input, and so do the requests that need the new token: a page that polls on its own does not
   * keep the session alive, and the user's return renews the token or finds the session ended.
   */
  refresh(): Promise<User | null> {
    if (this.ended) return this.ended.promise;
    if (!this.refreshing) {
      const { activity } = this.deps;
      const renewal = activity.activeWithin(RENEW_WHILE_ACTIVE_MS)
        ? this.silentSignin()
        : activity.nextInput().then(() => this.silentSignin());
      this.refreshing = renewal.finally(() => {
        this.refreshing = null;
      });
    }
    return this.refreshing;
  }

  private async silentSignin(): Promise<User | null> {
    // With a refresh token: the refresh grant, which keeps the granted scopes. Keycloak rotates
    // the refresh token; oidc-client-ts stores the new one (in memory).
    if (this.user?.refresh_token) {
      try {
        const user = await this.manager.signinSilent();
        if (user) return this.setUser(user);
      } catch {
        // Refused (expired, revoked or reused) or not answered: try the server's session instead.
      }
    }
    // Without one: a hidden iframe with prompt=none. It never asks for the admin scope: Keycloak
    // wants the one-time code for every request that does, so an admin steps up again after a
    // reload.
    try {
      return this.setUser(await this.manager.signinSilent({ forceIframeAuth: true }));
    } catch (error) {
      // Offline, a timeout or a server error: keep the tokens (and the page) for the next try.
      if (!isRefusal(error)) return null;
      // A page that was signed in keeps its state: the requests wait until the user has signed
      // in again (prepareSignInAgain) and then go on with the new tokens.
      if (this.user) return this.waitForSignIn();
      // No session at the authorization server: signed out. Drop the dead tokens as well.
      await this.manager.removeUser().catch(() => undefined);
      return this.setUser(null);
    }
  }

  private waitForSignIn(): Promise<User> {
    if (!this.ended) {
      let resume: (user: User) => void = () => undefined;
      const promise = new Promise<User>((resolve) => (resume = resolve));
      this.ended = { promise, resume };
      for (const listener of this.endedListeners) listener(true);
    }
    return this.ended.promise;
  }

  /**
   * After the session of this signed-in page ended, for the dialog's "Sign in again" link: an
   * authorization request prepared ahead (state, PKCE verifier and the DPoP key's thumbprint), so
   * the link can be a plain link that opens Keycloak in a new tab. That tab's callback page hands
   * the response back (sign-in-tab.ts) and this page completes the sign-in. Call it again to
   * replace an old link; the last few prepared requests stay valid, older ones are dropped.
   *
   * The request names the previous user (`login_hint`), so Keycloak skips its address page; with
   * `anotherAccount` it names nobody, for someone else to sign in (Keycloak's "Restart login"
   * keeps the hint and cannot switch the account).
   */
  async prepareSignInAgain({ anotherAccount = false } = {}): Promise<string> {
    const { settings } = this.manager;
    this.client ??= new OidcClient(settings, this.manager.metadataService);
    const dpopJkt = settings.dpop?.bind_authorization_code
      ? await this.manager.generateDPoPJkt(settings.dpop)
      : undefined;
    const request = await this.client.createSigninRequest({
      request_type: 'si:r',
      url_state: SIGN_IN_TAB_URL_STATE,
      login_hint: anotherAccount ? undefined : loginHint(this.user),
      dpopJkt,
    });
    const id = request.state.id;
    this.prepared.push({
      id,
      stop: listenForSignIn(id, (url, reply) => void this.completeSignInAgain(url, reply)),
    });
    const dropped = this.prepared.splice(
      0,
      Math.max(0, this.prepared.length - PREPARED_SIGN_INS_KEPT),
    );
    for (const old of dropped) this.forgetPrepared(old);
    return request.url;
  }

  /** Who "Sign in again" signs in: the address (or username) sent as `login_hint`. */
  previousAccount(): string | undefined {
    return loginHint(this.user);
  }

  /** A sign-in through the link that did not complete (Keycloak's refusal, a failed exchange). */
  onSignInAgainFailed(listener: SignInAgainFailedListener): () => void {
    this.signInAgainFailedListeners.add(listener);
    return () => {
      this.signInAgainFailedListeners.delete(listener);
    };
  }

  private forgetPrepared(prepared: { id: string; stop: () => void }): void {
    prepared.stop();
    void this.manager.settings.stateStore.remove(prepared.id).catch(() => undefined);
  }

  /**
   * The response from the sign-in tab. The same user: the waiting requests go on with the new
   * tokens. Another user: the app loads afresh for them, without this page's state. Either way,
   * and on a failure, the tab hears the result (`reply`) before its channel closes.
   */
  private async completeSignInAgain(
    url: string,
    reply: (result: SignInResult) => void,
  ): Promise<void> {
    const ended = this.ended;
    if (!ended) {
      // Already signed in again through another link.
      reply({ ok: true });
      return;
    }
    const previous = this.user?.profile.sub;
    let user: User;
    try {
      // The library's own completion of a redirect sign-in: reads and removes the request's state,
      // exchanges the code with a DPoP proof and stores the tokens in memory.
      user = await this.manager.signinRedirectCallback(url);
    } catch (error) {
      const code = (error as { error?: unknown } | null)?.error;
      reply({
        ok: false,
        error: typeof code === 'string' ? code : undefined,
        message: error instanceof Error ? error.message : '',
      });
      for (const listener of this.signInAgainFailedListeners) listener(error);
      return;
    }
    reply({ ok: true });
    for (const prepared of this.prepared.splice(0)) this.forgetPrepared(prepared);
    if (user.profile.sub !== previous) {
      this.deps.navigate(safeReturnTo(undefined));
      return;
    }
    this.ended = null;
    this.setUser(user);
    for (const listener of this.endedListeners) listener(false);
    ended.resume(user);
  }

  /**
   * Headers for one API request: the access token as a DPoP token and a fresh proof bound to the
   * method, the URL without query (htu) and the token's hash (ath). An expired token (e.g. after
   * the computer slept past the renewal) is refreshed first; after the session ended, the request
   * waits for the new sign-in. Empty when signed out.
   */
  async authHeaders(method: string, url: string, nonce?: string): Promise<Record<string, string>> {
    if (this.restoring) await this.restoring;
    if (this.ended) await this.ended.promise;
    if (this.notLinked) await new Promise<never>(() => undefined);
    const user = this.user?.expired ? await this.refresh() : this.user;
    if (!user?.access_token) return {};
    const htu = dpopTargetUri(url, this.deps.location());
    const proof = await this.manager.dpopProof(htu, user, method.toUpperCase(), nonce);
    const scheme = proof ? 'DPoP' : user.token_type || 'Bearer';
    return {
      Authorization: `${scheme} ${user.access_token}`,
      ...(proof ? { DPoP: proof } : {}),
    };
  }

  /** See UserActivity.busyWhile: only for an operation the user started and is waiting for. */
  busyWhile<T>(task: Promise<T>): Promise<T> {
    return this.deps.activity.busyWhile(task);
  }

  /** Whether a step-up may start now: only for admins, and not again right after one. */
  canStartStepUp(): boolean {
    return this.knownAdmin && this.cooledDown(STEP_UP_STARTED_HINT);
  }

  /**
   * After the API refused a token that a refresh could not replace: a new sign-in that returns
   * to `returnTo`. Not again right after one, so a token the API keeps refusing ends in an error
   * on the page instead of a redirect loop.
   */
  signInAgain(returnTo: string): void {
    if (!this.cooledDown(SIGN_IN_AGAIN_STARTED_HINT)) return;
    this.deps.hints.setItem(SIGN_IN_AGAIN_STARTED_HINT, String(this.deps.now()));
    void this.signIn('login', returnTo).catch(() => undefined);
  }

  /** After the API asked for the admin scope or a second factor: the step-up, if allowed now. */
  stepUp(returnTo: string): void {
    if (!this.canStartStepUp()) return;
    void this.signIn('step-up', returnTo).catch(() => undefined);
  }

  private cooledDown(hint: string): boolean {
    const started = Number(this.deps.hints.getItem(hint) ?? 0);
    return !started || this.deps.now() - started > REDIRECT_COOLDOWN_MS;
  }

  /** Sends the browser to the authorization server. At most one redirect per page. */
  async signIn(kind: SigninKind, returnTo: string): Promise<void> {
    if (this.redirecting) return;
    if (kind === 'step-up') {
      if (!this.knownAdmin) throw new Error('Only admins can request the admin scope');
      this.deps.hints.setItem(STEP_UP_STARTED_HINT, String(this.deps.now()));
    }
    this.redirecting = true;
    try {
      await this.manager.signinRedirect(signinRedirectArgs(this.config, kind, returnTo));
    } catch (error) {
      this.redirecting = false;
      throw error;
    }
  }

  /**
   * Handles the redirect back from the authorization server (on the redirect URI). In the hidden
   * iframe this only hands the response to the parent page and resolves to null. (A response for
   * the sign-in tab goes to sign-in-tab.ts's handOver instead.)
   */
  completeSignIn(url: string): Promise<SigninState | null> {
    let pending = this.callbacks.get(url);
    if (!pending) {
      pending = (async () => {
        const user = await this.manager.signinCallback(url);
        if (!user) return null;
        this.setUser(user);
        return isSigninState(user.state)
          ? { ...user.state, returnTo: safeReturnTo(user.state.returnTo) }
          : { kind: 'login', returnTo: safeReturnTo(undefined) };
      })();
      this.callbacks.set(url, pending);
    }
    return pending;
  }

  /**
   * Revokes the refresh token (RFC 7009), then ends the session at the authorization server
   * (RP-initiated logout with id_token_hint), which returns the browser to the start page.
   */
  async signOut(): Promise<void> {
    const user = this.user ?? (await this.manager.getUser());
    this.deps.hints.removeItem(STEP_UP_STARTED_HINT);
    this.deps.hints.removeItem(SIGN_IN_AGAIN_STARTED_HINT);
    this.redirecting = true;
    if (user?.refresh_token) {
      try {
        await this.revokeRefreshToken(user);
      } catch (error) {
        console.error('Refresh token revocation failed:', error);
      }
    }
    if (user?.id_token) {
      await this.manager.signoutRedirect({
        id_token_hint: user.id_token,
        post_logout_redirect_uri: this.config.postLogoutRedirectUri,
      });
      return;
    }
    await this.manager.removeUser();
    this.setUser(null);
    this.deps.navigate(this.config.postLogoutRedirectUri);
  }

  private async revokeRefreshToken(user: User): Promise<void> {
    const endpoint = await this.manager.metadataService.getRevocationEndpoint();
    if (!endpoint || !user.refresh_token) return;
    // The refresh token is DPoP-bound, so the request carries a proof too (without `ath`, as on
    // the token endpoint: no access token is presented here).
    const keyHolder = new User({ access_token: '', token_type: 'DPoP', profile: user.profile });
    const proof = await this.manager.dpopProof(endpoint, keyHolder, 'POST');
    const response = await this.deps.fetch(endpoint, {
      method: 'POST',
      headers: {
        'Content-Type': 'application/x-www-form-urlencoded',
        ...(proof ? { DPoP: proof } : {}),
      },
      body: new URLSearchParams({
        client_id: this.config.clientId,
        token: user.refresh_token,
        token_type_hint: 'refresh_token',
      }),
    });
    if (!response.ok) throw new Error(`HTTP ${response.status}`);
  }

  private setUser(user: User | null | undefined): User | null {
    const next = user ?? null;
    if (next !== this.user) {
      this.user = next;
      for (const listener of this.listeners) listener(next);
    }
    return next;
  }
}
