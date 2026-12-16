import type { NextAuthOptions } from 'next-auth';
import type { JWT } from 'next-auth/jwt';

import NextAuth from 'next-auth';

import { isEndSessionUrl } from '../../../lib/authentik-logout';
import { publicIssuerHeaders } from '../../../lib/authentik-refresh';

if (!process.env.AUTHENTIK_ISSUER_URL) {
  throw new Error('AUTHENTIK_ISSUER_URL environment variable is required');
}

// Public issuer URL — used for browser-facing OAuth redirects and the NextAuth wellKnown config.
export const issuerUrl = process.env.AUTHENTIK_ISSUER_URL.replace(/\/+$/, '');

// Internal issuer URL — used for server-side token refresh requests.
// In containerised / K8s deployments the public URL may not be reachable from inside
// the pod (hairpin NAT / network policy). Set AUTHENTIK_INTERNAL_ISSUER_URL to the
// cluster-internal address (e.g. http://authentik-server:9000/application/o/firebim/).
// Falls back to the public issuerUrl if not set (works fine in local dev).
const internalIssuerUrl = (
  process.env.AUTHENTIK_INTERNAL_ISSUER_URL?.trim() || process.env.AUTHENTIK_ISSUER_URL
).replace(/\/+$/, '');

interface Discovery {
  token_endpoint: string;
  revocation_endpoint?: string;
}

let discoveryPromise: Promise<Discovery> | null = null;

async function getDiscovery() {
  if (!discoveryPromise) {
    discoveryPromise = fetch(`${internalIssuerUrl}/.well-known/openid-configuration`)
      .then(async (response) => {
        if (!response.ok) {
          throw new Error(`OIDC discovery failed: ${response.status}`);
        }

        return response.json() as Promise<Discovery>;
      })
      .catch((error) => {
        discoveryPromise = null;
        throw error;
      });
  }

  return discoveryPromise;
}

async function refreshAccessToken(token: JWT): Promise<JWT> {
  try {
    const { token_endpoint } = await getDiscovery();

    const response = await fetch(token_endpoint, {
      method: 'POST',
      headers: {
        'Content-Type': 'application/x-www-form-urlencoded',
        // Without these, a refresh via the internal URL returns tokens whose issuer the API rejects.
        ...publicIssuerHeaders(issuerUrl, internalIssuerUrl),
      },
      body: new URLSearchParams({
        client_id: process.env.AUTHENTIK_CLIENT_ID!,
        client_secret: process.env.AUTHENTIK_CLIENT_SECRET!,
        grant_type: 'refresh_token',
        refresh_token: token.refreshToken as string,
      }),
    });

    const refreshed = await response.json();

    if (!response.ok) {
      console.error('Token refresh failed:', refreshed);
      // 400 invalid_grant or 401 = refresh token is definitively dead → force re-login.
      if (response.status === 400 || response.status === 401) {
        return { ...token, error: 'RefreshAccessTokenError' };
      }
      // Other failures (5xx, network blip) are transient; return the current token
      // without an error flag so the next request retries the refresh automatically.
      return token;
    }

    return {
      ...token,
      error: undefined,
      accessToken: refreshed.access_token,
      refreshToken: refreshed.refresh_token ?? token.refreshToken,
      idToken: refreshed.id_token ?? token.idToken,
      expiresAt: Math.floor(Date.now() / 1000) + (refreshed.expires_in ?? 300),
    };
  } catch (error) {
    // Network error or discovery failure — treat as transient.
    // Return the current token WITHOUT an error flag so the next request retries the refresh.
    console.error('Error refreshing access token:', error);
    return token;
  }
}

/**
 * Revokes a refresh token at Authentik (RFC 7009), on logout. Ending the Authentik session only
 * deletes its access tokens, so without this the refresh token would stay valid for its full
 * lifetime. Best effort: a failure is logged and does not stop the logout.
 */
export async function revokeRefreshToken(refreshToken: string): Promise<void> {
  try {
    const { revocation_endpoint } = await getDiscovery();
    if (!revocation_endpoint) {
      console.error('Token revocation skipped: Authentik has no revocation_endpoint');
      return;
    }

    const response = await fetch(revocation_endpoint, {
      method: 'POST',
      headers: { 'Content-Type': 'application/x-www-form-urlencoded' },
      body: new URLSearchParams({
        client_id: process.env.AUTHENTIK_CLIENT_ID!,
        client_secret: process.env.AUTHENTIK_CLIENT_SECRET!,
        token: refreshToken,
        token_type_hint: 'refresh_token',
      }),
      signal: AbortSignal.timeout(5000),
    });
    if (!response.ok) {
      console.error('Token revocation failed:', response.status, await response.text());
    }
  } catch (error) {
    console.error('Error revoking refresh token:', error);
  }
}

export const authOptions: NextAuthOptions = {
  providers: [
    {
      id: 'authentik',
      name: 'Authentik',
      type: 'oauth',
      wellKnown: `${issuerUrl}/.well-known/openid-configuration`,
      idToken: true,
      clientId: process.env.AUTHENTIK_CLIENT_ID,
      clientSecret: process.env.AUTHENTIK_CLIENT_SECRET,
      authorization: { params: { scope: 'openid email profile offline_access' } },
      client: {
        token_endpoint_auth_method: 'client_secret_post',
      },
      // openid-client's default 3.5 s timeout is too short when Authentik is slow
      // (discovery alone can take 2–4 s), which surfaced as OAUTH_CALLBACK_ERROR timeouts.
      httpOptions: { timeout: 10000 },
      profile(profile) {
        return {
          id: profile.sub,
          name: profile.name || profile.preferred_username,
          email: profile.email,
          username: profile.preferred_username,
        };
      },
    },
  ],
  callbacks: {
    async jwt({ token, account, profile }) {
      // On initial sign-in, persist tokens from the OIDC provider
      if (account) {
        token.accessToken = account.access_token;
        token.refreshToken = account.refresh_token;
        token.idToken = account.id_token;
        token.expiresAt = account.expires_at;
      }
      if (profile) {
        token.username = (profile as Record<string, unknown>).preferred_username as string;
      }

      // If refresh already failed, stop retrying — let the client force re-login
      if (token.error === 'RefreshAccessTokenError') {
        return token;
      }

      // If access token hasn't expired, return as-is
      if (typeof token.expiresAt === 'number' && Date.now() / 1000 < token.expiresAt - 30) {
        return token;
      }

      // Access token expired, attempt refresh
      if (token.refreshToken) {
        return refreshAccessToken(token);
      }

      // Expired and nothing to refresh it with (sessions from before Authentik issued refresh
      // tokens): the API rejects the token, so end the session as a failed refresh would, and the
      // client signs in again instead of looking signed in while every API call gets 401.
      if (typeof token.expiresAt === 'number') {
        return { ...token, error: 'RefreshAccessTokenError' };
      }

      return token;
    },
    // NextAuth's default, plus Authentik's end-session endpoint: logout() signs out with that
    // as its callbackUrl, so the browser ends the Authentik session too (see /api/logout).
    async redirect({ url, baseUrl }) {
      if (url.startsWith('/')) return `${baseUrl}${url}`;
      if (isEndSessionUrl(url, issuerUrl)) return url;
      try {
        if (new URL(url).origin === baseUrl) return url;
      } catch {
        // Not a URL: fall through to the home page
      }
      return baseUrl;
    },
    async session({ session, token }) {
      session.accessToken = token.accessToken as string | undefined;
      session.error = token.error as string | undefined;
      if (session.user) {
        session.user.id = token.sub ?? '';
        session.user.username = token.username;
      }
      return session;
    },
  },
  pages: {
    signIn: '/login',
  },
};

export default NextAuth(authOptions);
