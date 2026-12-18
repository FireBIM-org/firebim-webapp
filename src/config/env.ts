/**
 * Browser-visible configuration. Every value is a `NEXT_PUBLIC_*` variable, which Next inlines at
 * build time. The Docker image is built with `_NEXT_PUBLIC_<NAME>_` placeholders (.docker/.env)
 * that the entrypoint replaces at container start, so one image serves every environment; a
 * variable that is not set in the container leaves its placeholder behind, so placeholders count
 * as unset here.
 *
 * Each `process.env.NEXT_PUBLIC_*` must be written out literally: Next only inlines those.
 */

const BUILD_PLACEHOLDER = /^_NEXT_PUBLIC_[A-Z0-9_]+_$/;

/** The value, trimmed, or '' when unset or still the Docker build placeholder. */
export function configValue(value: string | undefined): string {
  const trimmed = value?.trim() ?? '';
  return BUILD_PLACEHOLDER.test(trimmed) ? '' : trimmed;
}

export const trimSlash = (value: string) => value.replace(/\/+$/, '');

const apiHost = trimSlash(configValue(process.env.NEXT_PUBLIC_API_HOST));

export const env = {
  /** The API's public base URL, e.g. https://api.firebim.org. Every API path is relative to it. */
  apiHost,
  apiDocsUrl: `${apiHost}/docs`,
  /** The web app's own public origin, e.g. https://app.firebim.org. */
  appUrl: trimSlash(configValue(process.env.NEXT_PUBLIC_APP_URL)),
  /** The authorization server's issuer, e.g. https://auth.firebim.org/realms/firebim. */
  oidcIssuer: trimSlash(configValue(process.env.NEXT_PUBLIC_OIDC_ISSUER)),
  oidcClientId: configValue(process.env.NEXT_PUBLIC_OIDC_CLIENT_ID) || 'firebim-web',
};

/**
 * A page of Keycloak's account console, e.g. `/applications`. `referrer` makes the console show a
 * "Back to FireBIM" link to this app's home URL (the client's `baseUrl`).
 */
export const accountConsoleUrl = (page = '') =>
  `${env.oidcIssuer}/account${page}?referrer=${encodeURIComponent(env.oidcClientId)}`;
