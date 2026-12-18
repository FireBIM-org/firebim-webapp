import type { SigninRedirectArgs } from 'oidc-client-ts';

import type { AuthConfig } from './config';

/**
 * - `login`: an ordinary sign-in.
 * - `register`: opens Keycloak's registration form (`prompt=create`, OIDC "Initiating User
 *   Registration"); after registering the user comes back signed in.
 * - `step-up`: for admins only. Asks for the admin scope as well; Keycloak runs the one-time code
 *   before it issues it.
 */
export type SigninKind = 'login' | 'register' | 'step-up';

/** Kept with the PKCE state while the browser is at the authorization server. */
export interface SigninState {
  returnTo: string;
  kind: SigninKind;
}

const DEFAULT_RETURN_TO = '/dashboard';

/**
 * A path on this app to return to after sign-in, or the dashboard. Anything that could leave the
 * app (absolute or protocol-relative URLs, backslash tricks) is replaced by the default.
 */
export function safeReturnTo(value: unknown, fallback = DEFAULT_RETURN_TO): string {
  if (typeof value !== 'string') return fallback;
  if (!value.startsWith('/') || value.startsWith('//') || value.includes('\\')) return fallback;
  return value;
}

export function adminScopeRequest(config: AuthConfig): string {
  return `${config.scope} ${config.adminScope}`;
}

/** Arguments for UserManager.signinRedirect. */
export function signinRedirectArgs(
  config: AuthConfig,
  kind: SigninKind,
  returnTo: string,
): SigninRedirectArgs {
  const state: SigninState = { returnTo: safeReturnTo(returnTo), kind };
  switch (kind) {
    case 'register':
      return { state, prompt: 'create' };
    case 'step-up':
      return { state, scope: adminScopeRequest(config) };
    default:
      return { state };
  }
}

export function isSigninState(value: unknown): value is SigninState {
  const state = value as Partial<SigninState> | null;
  return !!state && typeof state.returnTo === 'string' && typeof state.kind === 'string';
}

/** True when the granted scope string contains `scope`. */
export function hasScope(granted: string | undefined | null, scope: string): boolean {
  return !!granted && granted.split(/\s+/).includes(scope);
}

/** The full request URL without query and fragment: the DPoP `htu` claim (RFC 9449 4.2). */
export function dpopTargetUri(url: string, base: string): string {
  const parsed = new URL(url, base);
  return `${parsed.origin}${parsed.pathname}`;
}

const SIGNIN_ERRORS: Record<string, string> = {
  access_denied: 'The sign-in was cancelled or refused.',
  invalid_scope:
    'The sign-in asked for access that this app may not have. Please tell FireBIM support.',
  temporarily_unavailable: 'The sign-in service is busy. Try again in a moment.',
  server_error: 'The sign-in service had a problem. Try again in a moment.',
};

/**
 * A plain-words reason for a failed sign-in callback. `error` is what oidc-client-ts throws: an
 * ErrorResponse carrying the authorization server's `error` code (RFC 6749 4.1.2.1), or an Error
 * when the response does not match a sign-in this browser started.
 */
export function signinErrorMessage(error: unknown): string {
  const code = (error as { error?: unknown } | null)?.error;
  if (typeof code === 'string' && code in SIGNIN_ERRORS) return SIGNIN_ERRORS[code];
  const message = error instanceof Error ? error.message : '';
  if (/no matching state/i.test(message)) {
    return 'This sign-in has already been completed or has expired. Sign in again.';
  }
  return message || 'Sign-in failed.';
}
