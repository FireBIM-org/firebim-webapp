/**
 * The enforcing Content Security Policy for pages, built per request by src/proxy.ts.
 *
 * - Scripts: only those carrying this response's nonce (Next puts it on its own tags, see
 *   _document.tsx) and what they load ('strict-dynamic'), no 'unsafe-inline' and no eval
 *   ('wasm-unsafe-eval' only, for the IFC viewer's WebAssembly). 'self' and the Umami host are a
 *   fallback for browsers without 'strict-dynamic', which ignore the nonce-less rest otherwise.
 * - Connections: this origin, the API and the authorization server (token, discovery and
 *   revocation requests), taken from the runtime configuration, plus Umami.
 * - Frames: the silent session restore loads the authorization server in a hidden iframe, which
 *   redirects back to the app's own callback page. That page alone may be framed, by the app.
 */

export const NONCE_HEADER = 'x-nonce';
export const REPORT_ENDPOINT = '/api/csp-report';
export const REPORT_GROUP = 'csp-endpoint';

const UMAMI_SCRIPT = 'https://cloud.umami.is';
const UMAMI_CONNECT = ['https://cloud.umami.is', 'https://api-gateway.umami.dev'];

export interface CspOptions {
  nonce: string;
  /** NEXT_PUBLIC_API_HOST. */
  apiUrl?: string;
  /** NEXT_PUBLIC_OIDC_ISSUER. */
  issuerUrl?: string;
  /** Next's development server needs eval for its tooling. */
  dev?: boolean;
  /** Only the sign-in callback page, which runs in the silent-restore iframe. */
  allowSameOriginFraming?: boolean;
}

/** The origin of an absolute http(s) URL; null for empty or unparsable values. */
export function originOf(url: string | undefined): string | null {
  if (!url) return null;
  try {
    const parsed = new URL(url);
    return parsed.protocol === 'http:' || parsed.protocol === 'https:' ? parsed.origin : null;
  } catch {
    return null;
  }
}

function sources(...values: Array<string | null | undefined | false>): string {
  return [...new Set(values.filter((v): v is string => !!v))].join(' ');
}

/** A random nonce, base64, 128 bits. */
export function createNonce(): string {
  const bytes = new Uint8Array(16);
  crypto.getRandomValues(bytes);
  return btoa(String.fromCharCode(...bytes));
}

export function buildCsp(options: CspOptions): string {
  const api = originOf(options.apiUrl);
  const issuer = originOf(options.issuerUrl);
  const directives: Record<string, string> = {
    'default-src': "'self'",
    'script-src': sources(
      `'nonce-${options.nonce}'`,
      "'strict-dynamic'",
      "'wasm-unsafe-eval'",
      options.dev && "'unsafe-eval'",
      "'self'",
      UMAMI_SCRIPT,
    ),
    // React and the UI libraries set style attributes; nonces cannot cover those.
    'style-src': "'self' 'unsafe-inline'",
    'img-src': "'self' data: blob:",
    'font-src': "'self' data:",
    'connect-src': sources("'self'", 'blob:', 'data:', api, issuer, ...UMAMI_CONNECT),
    'worker-src': "'self' blob:",
    'frame-src': sources("'self'", issuer),
    'frame-ancestors': options.allowSameOriginFraming ? "'self'" : "'none'",
    'form-action': "'self'",
    'object-src': "'none'",
    'base-uri': "'self'",
    'report-uri': REPORT_ENDPOINT,
    'report-to': REPORT_GROUP,
  };
  return Object.entries(directives)
    .map(([name, value]) => `${name} ${value}`)
    .join('; ');
}
