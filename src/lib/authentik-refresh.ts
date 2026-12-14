/**
 * Helpers for the server-side Authentik token refresh in src/pages/api/auth/[...nextauth].ts.
 * Kept free of Next.js imports so they can be unit tested.
 */

/**
 * Headers that make Authentik issue the refreshed tokens for the public issuer.
 *
 * Authentik builds a token's `iss` claim from the host and scheme of the token request. A refresh
 * sent to AUTHENTIK_INTERNAL_ISSUER_URL (for example http://authentik-server:9000/...) therefore
 * returns access tokens whose issuer is the internal URL, and the API, which only accepts
 * AUTHENTIK_ISSUER_URL, rejects them with 401 once the first access token has expired.
 *
 * Sending the public host and scheme as X-Forwarded-Host / X-Forwarded-Proto keeps the request on
 * the internal network but gives the tokens the public issuer. Authentik honours these headers from
 * its trusted proxy networks, which by default are the private ranges (10.0.0.0/8, 172.16.0.0/12,
 * 192.168.0.0/16) that Kubernetes pods and Docker containers use.
 *
 * Returns no headers when the refresh already goes to the public issuer.
 */
export function publicIssuerHeaders(
  publicIssuerUrl: string,
  internalIssuerUrl: string,
): Record<string, string> {
  const publicUrl = new URL(publicIssuerUrl);
  const internalUrl = new URL(internalIssuerUrl);

  if (publicUrl.protocol === internalUrl.protocol && publicUrl.host === internalUrl.host) {
    return {};
  }

  return {
    'X-Forwarded-Host': publicUrl.host,
    'X-Forwarded-Proto': publicUrl.protocol.replace(/:$/, ''),
  };
}
