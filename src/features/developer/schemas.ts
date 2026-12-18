import { z } from 'zod';

import type {
  App,
  AppCreate,
  AppUpdate,
  ApprovalRequest,
  Jwks,
  OrganizationOwner,
  Scope,
  ServiceAccountCreate,
  UserOwner,
} from '@/api/generated/api.schemas';

// Zod would otherwise probe for eval (`new Function`) to compile faster parsers, which the
// Content Security Policy blocks and reports. The interpreted parsers are fast enough here.
z.config({ jitless: true });

/** One entry per line (or separated by commas or spaces); blanks and duplicates dropped. */
export function splitList(text: string): string[] {
  return [
    ...new Set(
      text
        .split(/[\s,]+/)
        .map((item) => item.trim())
        .filter(Boolean),
    ),
  ];
}

export const joinList = (items: readonly string[] | null | undefined) => (items ?? []).join('\n');

const MAX_URI_LENGTH = 500;
const HTTP_RULE = 'use https (http only on localhost, 127.0.0.1 or [::1])';

/**
 * A redirect or post-logout redirect URI, checked as the API checks it (check_uri): matched
 * exactly, so no wildcard, fragment or credentials, at most 500 characters, and https, or http on
 * a loopback host for an app on the user's own computer. Other schemes, such as a desktop app's
 * private-use scheme, are not accepted.
 */
export function redirectUriProblem(value: string): string | null {
  if (value.includes('*')) return 'wildcards are not allowed';
  if (value.length > MAX_URI_LENGTH) return `at most ${MAX_URI_LENGTH} characters`;
  let url: URL;
  try {
    url = new URL(value);
  } catch {
    return 'not an absolute URL';
  }
  if (!isHttpsOrLoopbackHttp(url)) return HTTP_RULE;
  if (url.hash) return 'must not contain a fragment (#)';
  if (url.username || url.password) return 'must not contain a user name or password';
  return null;
}

/** A web origin for CORS, checked as the API checks it: scheme, host and port only. */
export function webOriginProblem(value: string): string | null {
  const origin = value.replace(/\/+$/, '');
  if (origin.includes('*')) return 'wildcards are not allowed';
  let url: URL;
  try {
    url = new URL(origin);
  } catch {
    return 'not an origin such as https://app.example.com';
  }
  if (!isHttpsOrLoopbackHttp(url)) return HTTP_RULE;
  if (url.pathname !== '/' || url.search || url.hash || url.username || url.password) {
    return 'only scheme, host and port, no path';
  }
  return null;
}

function isHttpsOrLoopbackHttp(url: URL): boolean {
  return url.protocol === 'https:' || (url.protocol === 'http:' && isLoopback(url.hostname));
}

/** localhost and the loopback addresses (127.0.0.0/8, ::1); URL normalises their spellings. */
function isLoopback(hostname: string): boolean {
  return hostname === 'localhost' || hostname === '[::1]' || /^127(\.\d+){3}$/.test(hostname);
}

/** The origin of an accepted URL, as the API compares them: lower case, no default port. */
function originOf(value: string): string | null {
  try {
    return new URL(value).origin;
  } catch {
    return null;
  }
}

function httpsUrlProblem(value: string): string | null {
  try {
    const url = new URL(value);
    return url.protocol === 'https:' ? null : 'use an https URL';
  } catch {
    return 'not a URL';
  }
}

const optionalUrl = z
  .string()
  .trim()
  .max(500)
  .refine((v) => !v || httpsUrlProblem(v) === null, 'Use an https URL');

/** The API accepts at most this many entries per URI list. */
export const MAX_LIST_ENTRIES = 10;

/** Checks every entry of a newline-separated list; reports the first bad one. */
function listChecker(problem: (value: string) => string | null) {
  return (text: string, ctx: z.RefinementCtx) => {
    const items = splitList(text);
    if (items.length > MAX_LIST_ENTRIES) {
      ctx.addIssue({ code: 'custom', message: `At most ${MAX_LIST_ENTRIES} entries` });
      return;
    }
    for (const item of items) {
      const issue = problem(item);
      if (issue) {
        ctx.addIssue({ code: 'custom', message: `${item}: ${issue}` });
        return;
      }
    }
  };
}

/** The owner select's value, `user` or `org:<organization id>`, as the API's owner. */
export function parseOwner(value: string): UserOwner | OrganizationOwner {
  return value.startsWith('org:')
    ? { type: 'organization', organization_id: value.slice(4) }
    : { type: 'user' };
}

export const appFormSchema = z
  .object({
    name: z.string().trim().min(1, 'Enter a name').max(100),
    description: z.string().trim().max(1000),
    client_type: z.enum(['public', 'confidential']),
    redirect_uris: z.string().superRefine(listChecker(redirectUriProblem)),
    web_origins: z.string().superRefine(listChecker(webOriginProblem)),
    post_logout_redirect_uris: z.string().superRefine(listChecker(redirectUriProblem)),
    device_flow: z.boolean(),
    scopes: z.array(z.string()),
    owner: z.string(),
    homepage_url: optionalUrl,
    privacy_policy_url: optionalUrl,
    logo_url: optionalUrl,
    support_contact: z.string().trim().max(200),
  })
  .superRefine((values, ctx) => {
    if (splitList(values.redirect_uris).length === 0 && !values.device_flow) {
      ctx.addIssue({
        code: 'custom',
        path: ['redirect_uris'],
        message: 'Add a redirect URI, or turn on the device flow',
      });
    }
    const origins = splitList(values.web_origins);
    if (origins.length === 0) return;
    // As the API: a confidential app calls the API from its server, and each web origin must be
    // where one of the app's redirect URIs is.
    if (values.client_type === 'confidential') {
      ctx.addIssue({
        code: 'custom',
        path: ['web_origins'],
        message: 'A confidential app calls the API from its server and has no web origins',
      });
      return;
    }
    const redirectOrigins = new Set(splitList(values.redirect_uris).map(originOf));
    const stray = origins.find((origin) => !redirectOrigins.has(originOf(origin)));
    if (stray) {
      ctx.addIssue({
        code: 'custom',
        path: ['web_origins'],
        message: `${stray}: not the origin of any redirect URI`,
      });
    }
  });

export type AppFormValues = z.infer<typeof appFormSchema>;

export const emptyAppForm: AppFormValues = {
  name: '',
  description: '',
  client_type: 'public',
  redirect_uris: '',
  web_origins: '',
  post_logout_redirect_uris: '',
  device_flow: false,
  scopes: [],
  owner: 'user',
  homepage_url: '',
  privacy_policy_url: '',
  logo_url: '',
  support_contact: '',
};

const optional = (value: string) => value.trim() || undefined;

/** The PATCH body. The client type is fixed once the app is registered. */
export function toAppUpdate(values: AppFormValues): AppUpdate & { name: string } {
  return {
    name: values.name.trim(),
    description: values.description.trim(),
    redirect_uris: splitList(values.redirect_uris),
    web_origins: splitList(values.web_origins),
    post_logout_redirect_uris: splitList(values.post_logout_redirect_uris),
    device_flow: values.device_flow,
    scopes: values.scopes,
    homepage_url: optional(values.homepage_url),
    privacy_policy_url: optional(values.privacy_policy_url),
    logo_url: optional(values.logo_url),
    support_contact: optional(values.support_contact),
  };
}

export function toAppCreate(values: AppFormValues): AppCreate {
  const { description, ...rest } = toAppUpdate(values);
  return {
    ...rest,
    client_type: values.client_type,
    redirect_uris: rest.redirect_uris ?? [],
    web_origins: rest.web_origins ?? [],
    post_logout_redirect_uris: rest.post_logout_redirect_uris ?? [],
    device_flow: values.device_flow,
    scopes: values.scopes,
    ...(description ? { description } : {}),
    owner: parseOwner(values.owner),
  };
}

export function appToFormValues(app: App): AppFormValues {
  return {
    name: app.name,
    description: app.description ?? '',
    client_type: app.client_type,
    redirect_uris: joinList(app.redirect_uris),
    web_origins: joinList(app.web_origins),
    post_logout_redirect_uris: joinList(app.post_logout_redirect_uris),
    device_flow: app.device_flow,
    scopes: app.scopes,
    owner: app.owner_type === 'user' ? 'user' : `org:${app.owner_id}`,
    homepage_url: app.homepage_url ?? '',
    privacy_policy_url: app.privacy_policy_url ?? '',
    logo_url: app.logo_url ?? '',
    support_contact: app.support_contact ?? '',
  };
}

/** Scopes a developer may pick: open and approval-required, never first-party-only. */
export function selectableScopes(scopes: readonly Scope[]): Scope[] {
  return scopes.filter((scope) => scope.tier !== 'first-party');
}

/** The approval-required scopes among `names`. */
export function approvalScopesOf(names: readonly string[], scopes: readonly Scope[]): string[] {
  const approval = new Set(scopes.filter((s) => s.tier === 'approval').map((s) => s.name));
  return names.filter((name) => approval.has(name));
}

/**
 * Whether the app needs an approval request from the developer now: it is unapproved or rejected
 * (also after a change to its reviewed details), or it asks for an approval-required scope that is
 * not approved and that no submitted request justifies. An approved app that adds such a scope
 * stays approved with what was approved until a new request for the scope is reviewed.
 */
export function canRequestApproval(app: App, scopes: readonly Scope[]): boolean {
  if (app.status === 'unapproved' || app.status === 'rejected') return true;
  if (app.status !== 'approved' && app.status !== 'pending') return false;
  const unapproved = approvalScopesOf(app.scopes, scopes).filter(
    (s) => !app.approved_scopes.includes(s),
  );
  if (app.status === 'approved') return unapproved.length > 0;
  return unapproved.some((s) => !app.scope_justifications?.[s]?.trim());
}

const sameItems = (a: readonly string[], b: readonly string[]) =>
  a.length === b.length && [...a].sort().join('\n') === [...b].sort().join('\n');

/**
 * What an edit changes of an approved app that sends it back to review (the API's reviewed
 * fields): the app is then unapproved and unverified until an administrator approves a new
 * request. The labels name the changes for the confirmation.
 */
export function materialChanges(app: App, update: ReturnType<typeof toAppUpdate>): string[] {
  const changed: string[] = [];
  const differs = (a: string | null | undefined, b: string | null | undefined) =>
    (a ?? null) !== (b ?? null);
  if (update.name !== app.name) changed.push('the name');
  if (differs(update.logo_url, app.logo_url)) changed.push('the logo');
  if (differs(update.homepage_url, app.homepage_url)) changed.push('the homepage');
  if (differs(update.privacy_policy_url, app.privacy_policy_url)) {
    changed.push('the privacy policy');
  }
  if (!sameItems(update.redirect_uris ?? [], app.redirect_uris)) changed.push('the redirect URIs');
  if (!sameItems(update.post_logout_redirect_uris ?? [], app.post_logout_redirect_uris)) {
    changed.push('the post-logout redirect URIs');
  }
  if (!sameItems(update.web_origins ?? [], app.web_origins)) changed.push('the web origins');
  return changed;
}

/**
 * The http:// (loopback) redirect and post-logout URIs among `uris`. A confidential app with any
 * of them cannot be approved: an approved confidential app uses HTTPS callbacks only.
 */
export function httpCallbacks(uris: {
  redirect_uris?: readonly string[] | null;
  post_logout_redirect_uris?: readonly string[] | null;
}): string[] {
  return [...(uris.redirect_uris ?? []), ...(uris.post_logout_redirect_uris ?? [])].filter((uri) =>
    uri.toLowerCase().startsWith('http://'),
  );
}

/** The approval request form; one justification per approval-required scope the app asks for. */
export function approvalFormSchema(approvalScopes: readonly string[]) {
  return z
    .object({
      /** One per entry of `approvalScopes`, in that order (scope names may contain dots). */
      justifications: z.array(z.string()),
      homepage_url: z
        .string()
        .trim()
        .refine((v) => httpsUrlProblem(v) === null, 'Enter the https URL of the homepage'),
      privacy_policy_url: z
        .string()
        .trim()
        .refine((v) => httpsUrlProblem(v) === null, 'Enter the https URL of the privacy policy'),
      support_contact: z.string().trim().min(3, 'Enter a support email address or URL').max(200),
      security_contact: z.string().trim().min(3, 'Enter an address for security reports').max(200),
      accepts_terms: z.boolean().refine((v) => v, 'Accept the API terms to continue'),
    })
    .superRefine((values, ctx) => {
      for (const [index] of approvalScopes.entries()) {
        if ((values.justifications[index] ?? '').trim().length < 10) {
          ctx.addIssue({
            code: 'custom',
            path: ['justifications', index],
            message: 'Explain in one sentence why the app needs this scope',
          });
        }
      }
    });
}

export type ApprovalFormValues = z.infer<ReturnType<typeof approvalFormSchema>>;

export function toApprovalRequest(
  values: ApprovalFormValues,
  approvalScopes: readonly string[],
): ApprovalRequest {
  return {
    scope_justifications: Object.fromEntries(
      approvalScopes.map((scope, index) => [scope, (values.justifications[index] ?? '').trim()]),
    ),
    homepage_url: values.homepage_url.trim(),
    privacy_policy_url: values.privacy_policy_url.trim(),
    support_contact: values.support_contact.trim(),
    security_contact: values.security_contact.trim(),
    accepts_terms: true,
  };
}

/** JWK members that only a private (or symmetric) key has. */
export const PRIVATE_JWK_MEMBERS = ['d', 'p', 'q', 'dp', 'dq', 'qi', 'oth', 'k'] as const;

const PUBLIC_KEY_TYPES = new Set(['RSA', 'EC', 'OKP']);
/** The API accepts at most this many keys per service account. */
export const MAX_KEYS = 5;

/**
 * A pasted public JWK or JWKS, as a JWKS. Refuses anything with private key material, so a
 * developer who pastes the wrong file learns it before the key ever leaves the browser.
 */
export function parseJwks(text: string): { jwks: Jwks } | { error: string } {
  let parsed: unknown;
  try {
    parsed = JSON.parse(text);
  } catch {
    return { error: 'Not valid JSON. Paste a public JWK or a JWKS ({"keys": [...]}).' };
  }
  if (!parsed || typeof parsed !== 'object' || Array.isArray(parsed)) {
    return { error: 'Paste a JSON object: a public JWK or a JWKS ({"keys": [...]}).' };
  }
  const object = parsed as Record<string, unknown>;
  const keys = Array.isArray(object.keys) ? object.keys : 'kty' in object ? [object] : null;
  if (!keys || keys.length === 0) return { error: 'No keys found.' };
  if (keys.length > MAX_KEYS) return { error: `At most ${MAX_KEYS} keys.` };

  const result: Array<Record<string, unknown>> = [];
  for (const [index, key] of keys.entries()) {
    const label = `Key ${index + 1}`;
    if (!key || typeof key !== 'object' || Array.isArray(key)) {
      return { error: `${label} is not a JSON object.` };
    }
    const jwk = key as Record<string, unknown>;
    const secret = PRIVATE_JWK_MEMBERS.filter((member) => member in jwk);
    if (secret.length > 0) {
      return {
        error: `${label} contains private key material (${secret.join(', ')}). Paste the public key only, and treat this private key as exposed.`,
      };
    }
    if (typeof jwk.kty !== 'string' || !PUBLIC_KEY_TYPES.has(jwk.kty)) {
      return { error: `${label} has no supported key type (kty RSA, EC or OKP).` };
    }
    result.push(jwk);
  }
  return { jwks: { keys: result } };
}

export const serviceAccountFormSchema = z
  .object({
    name: z.string().trim().min(1, 'Enter a name').max(100),
    owner: z.string(),
    auth_method: z.enum(['client_secret', 'private_key_jwt']),
    jwks: z.string(),
    scopes: z.array(z.string()).min(1, 'Choose at least one scope'),
  })
  .superRefine((values, ctx) => {
    if (values.auth_method !== 'private_key_jwt') return;
    const parsed = parseJwks(values.jwks);
    if ('error' in parsed) ctx.addIssue({ code: 'custom', path: ['jwks'], message: parsed.error });
  });

export type ServiceAccountFormValues = z.infer<typeof serviceAccountFormSchema>;

export function toServiceAccountCreate(values: ServiceAccountFormValues): ServiceAccountCreate {
  const body: ServiceAccountCreate & { jwks?: Jwks } = {
    name: values.name.trim(),
    owner: parseOwner(values.owner),
    auth_method: values.auth_method,
    scopes: values.scopes,
  };
  if (values.auth_method === 'private_key_jwt') {
    const parsed = parseJwks(values.jwks);
    if ('jwks' in parsed) body.jwks = parsed.jwks;
  }
  return body;
}

const REVIEW_ORDER: Record<App['status'], number> = {
  pending: 0,
  unapproved: 1,
  rejected: 2,
  approved: 3,
  suspended: 4,
};

/** The approval queue's order: pending requests first, oldest first; the rest newest first. */
export function sortForReview(apps: readonly App[]): App[] {
  return [...apps].sort((a, b) => {
    const byStatus = (REVIEW_ORDER[a.status] ?? 9) - (REVIEW_ORDER[b.status] ?? 9);
    if (byStatus !== 0) return byStatus;
    const byTime = (a.updated_at ?? a.created_at).localeCompare(b.updated_at ?? b.created_at);
    return a.status === 'pending' ? byTime : -byTime;
  });
}
