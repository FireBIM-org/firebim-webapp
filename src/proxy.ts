import { NextResponse, type NextRequest } from 'next/server';

import { env } from './config/env';
import { CALLBACK_PATH } from './lib/auth/config';
import { NONCE_HEADER, buildCsp, createNonce } from './lib/csp';

/**
 * Sets the enforcing Content Security Policy with a fresh nonce on every page response. Next reads
 * the nonce from the request's CSP header while rendering and _document.tsx puts it on the script
 * tags, which is why every page is rendered per request (_app.tsx).
 */
export function proxy(request: NextRequest) {
  const nonce = createNonce();
  // The sign-in callback page alone runs in the app's own hidden iframe (the silent restore).
  const frameable = request.nextUrl.pathname === CALLBACK_PATH;
  const csp = buildCsp({
    nonce,
    apiUrl: env.apiHost,
    issuerUrl: env.oidcIssuer,
    dev: process.env.NODE_ENV === 'development',
    allowSameOriginFraming: frameable,
  });

  const requestHeaders = new Headers(request.headers);
  requestHeaders.set(NONCE_HEADER, nonce);
  requestHeaders.set('Content-Security-Policy', csp);

  const response = NextResponse.next({ request: { headers: requestHeaders } });
  response.headers.set('Content-Security-Policy', csp);
  response.headers.set('X-Frame-Options', frameable ? 'SAMEORIGIN' : 'DENY');
  return response;
}

export const config = {
  matcher: [
    {
      // Pages only: not API routes, Next's static files or the favicon.
      source: '/((?!api/|_next/static|_next/image|favicon.ico).*)',
      missing: [
        { type: 'header', key: 'next-router-prefetch' },
        { type: 'header', key: 'purpose', value: 'prefetch' },
      ],
    },
  ],
};
