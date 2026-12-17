import type { StateStore, UserManagerSettings } from 'oidc-client-ts';

import { env, trimSlash } from '../../config/env';

/** The sign-in callback page (src/pages/auth/callback.tsx), on the app's own origin. */
export const CALLBACK_PATH = '/auth/callback';

/**
 * The scope of an ordinary sign-in. The client's default scopes (profile, email and the open API
 * scopes) come with every token, so only the optional admin scope is ever asked for by name.
 */
export const SIGN_IN_SCOPE = 'openid';
/**
 * The first-party-only scope that admin endpoints require. Keycloak asks for the one-time code on
 * every request that includes it (a client policy), so the step-up asks for the scope alone: with
 * `acr_values` as well, Keycloak would also ask for the password again.
 */
export const ADMIN_SCOPE = 'firebim:admin';

/** Everything the browser OIDC client needs, resolved from the configuration. */
export interface AuthConfig {
  issuer: string;
  clientId: string;
  /** Exact redirect URI registered on the client; also used for the silent (iframe) restore. */
  redirectUri: string;
  /** Exact post-logout redirect URI registered on the client: the app's start page. */
  postLogoutRedirectUri: string;
  scope: string;
  adminScope: string;
}

export interface AuthEnv {
  oidcIssuer: string;
  oidcClientId: string;
  appUrl: string;
}

/**
 * Resolves the client configuration. `fallbackOrigin` (the page's own origin) stands in for an
 * unset NEXT_PUBLIC_APP_URL, so local development works without it.
 */
export function resolveAuthConfig(source: AuthEnv = env, fallbackOrigin = ''): AuthConfig {
  const appUrl = trimSlash(source.appUrl || fallbackOrigin);
  return {
    issuer: trimSlash(source.oidcIssuer),
    clientId: source.oidcClientId,
    redirectUri: `${appUrl}${CALLBACK_PATH}`,
    postLogoutRedirectUri: `${appUrl}/`,
    scope: SIGN_IN_SCOPE,
    adminScope: ADMIN_SCOPE,
  };
}

/** oidc-client-ts does not export its DPoPStore interface. */
export type DPoPStore = NonNullable<UserManagerSettings['dpop']>['store'];

export interface AuthStores {
  /** Holds the signed-in user, i.e. the tokens. Must be in memory. */
  userStore: StateStore;
  /** Holds the PKCE verifier and state while the browser is at the authorization server. */
  stateStore: StateStore;
  /** Holds the DPoP key pair (non-extractable private key). */
  dpopStore: DPoPStore;
}

/** Settings for oidc-client-ts's UserManager. `overrides` is for tests (e.g. fixed metadata). */
export function userManagerSettings(
  config: AuthConfig,
  stores: AuthStores,
  overrides: Partial<UserManagerSettings> = {},
): UserManagerSettings {
  return {
    authority: config.issuer,
    client_id: config.clientId,
    // Authorization Code; oidc-client-ts always adds PKCE with S256.
    response_type: 'code',
    scope: config.scope,
    redirect_uri: config.redirectUri,
    // The same exact redirect URI serves the hidden iframe and the popup: the callback page tells
    // the iframe apart by the request type stored with the state, the popup by its mark in the
    // state parameter (POPUP_URL_STATE).
    silent_redirect_uri: config.redirectUri,
    popup_redirect_uri: config.redirectUri,
    post_logout_redirect_uri: config.postLogoutRedirectUri,
    userStore: stores.userStore,
    stateStore: stores.stateStore,
    // Every token request carries a DPoP proof, and the authorization code is bound to the key
    // (dpop_jkt), so the code is useless to anyone without the key.
    dpop: { bind_authorization_code: true, store: stores.dpopStore },
    // AuthSession renews the tokens itself when they are about to expire, through the same
    // single refresh that a 401 uses: two refreshes with one rotating refresh token would make
    // the authorization server revoke the session as a token replay.
    automaticSilentRenew: false,
    accessTokenExpiringNotificationTimeInSeconds: 60,
    silentRequestTimeoutInSeconds: 10,
    // Token revocation goes through AuthSession.signOut, which adds a DPoP proof.
    revokeTokensOnSignout: false,
    monitorSession: false,
    loadUserInfo: false,
    // Stale PKCE/state records of abandoned sign-ins are cleared after 15 minutes.
    staleStateAgeInSeconds: 15 * 60,
    ...overrides,
  };
}
