import type { NextApiRequest, NextApiResponse } from 'next';

import { getToken } from 'next-auth/jwt';

import { buildEndSessionUrl } from '../../lib/authentik-logout';
import { issuerUrl, revokeRefreshToken } from './auth/[...nextauth]';

/**
 * First step of logout() in AuthContext: revokes the session's refresh token and returns the
 * Authentik end-session URL, which needs the session's ID token. The client then signs out of
 * NextAuth with that URL as callbackUrl, so the browser ends the Authentik session as well;
 * without that, the next login would go through without asking for credentials.
 *
 * Post-only, so a cross-site page can't revoke the token (the session cookie is SameSite=Lax).
 */
export default async function handler(req: NextApiRequest, res: NextApiResponse) {
  if (req.method !== 'POST') {
    res.setHeader('Allow', 'POST');
    return res.status(405).json({ code: 'METHOD_NOT_ALLOWED', detail: 'Use POST' });
  }

  // Decodes the session cookie without running the jwt callback, so no refresh happens here.
  const token = await getToken({ req });
  if (token?.refreshToken) {
    await revokeRefreshToken(token.refreshToken);
  }

  // Must match a logout redirect URI on the Authentik provider (FIREBIM_LAUNCH_URL), exactly.
  const postLogoutRedirectUri = process.env.NEXTAUTH_URL?.replace(/\/+$/, '') || undefined;

  res.setHeader('Cache-Control', 'no-store');
  return res
    .status(200)
    .json({ url: buildEndSessionUrl(issuerUrl, token?.idToken, postLogoutRedirectUri) });
}
