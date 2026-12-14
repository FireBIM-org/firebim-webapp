/**
 * Helpers for signing out of Authentik as well as the webapp (OIDC RP-initiated logout).
 * Kept free of Next.js imports so they can be unit tested.
 */

/** Authentik's end-session endpoint for the provider at `issuerUrl` (`<issuer>/end-session/`). */
export function endSessionEndpoint(issuerUrl: string): string {
  return `${issuerUrl.replace(/\/+$/, '')}/end-session/`;
}

/**
 * The URL that ends the user's Authentik session. Authentik only redirects back to
 * `postLogoutRedirectUri` when the request carries an ID token it issued (`id_token_hint`) and the
 * URI is registered on the provider as a logout redirect URI. Without an ID token, Authentik
 * still ends the session but leaves the user on its own page.
 */
export function buildEndSessionUrl(
  issuerUrl: string,
  idToken: string | undefined,
  postLogoutRedirectUri: string | undefined,
): string {
  const url = new URL(endSessionEndpoint(issuerUrl));
  if (idToken) {
    url.searchParams.set('id_token_hint', idToken);
    if (postLogoutRedirectUri)
      url.searchParams.set('post_logout_redirect_uri', postLogoutRedirectUri);
  }
  return url.toString();
}

/**
 * True for a URL on Authentik's end-session endpoint. NextAuth only redirects to URLs on the
 * webapp's own origin; this is the one external target that `signOut` may send the browser to.
 */
export function isEndSessionUrl(url: string, issuerUrl: string): boolean {
  let target: URL;
  let endpoint: URL;
  try {
    target = new URL(url);
    endpoint = new URL(endSessionEndpoint(issuerUrl));
  } catch {
    return false;
  }
  return target.origin === endpoint.origin && target.pathname === endpoint.pathname;
}
