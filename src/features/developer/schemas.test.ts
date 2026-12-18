import { describe, expect, it } from 'vitest';

import type { App, Scope } from '@/api/generated/api.schemas';

import {
  appFormSchema,
  appToFormValues,
  approvalFormSchema,
  approvalScopesOf,
  canRequestApproval,
  emptyAppForm,
  httpCallbacks,
  materialChanges,
  parseJwks,
  redirectUriProblem,
  selectableScopes,
  serviceAccountFormSchema,
  sortForReview,
  splitList,
  toAppCreate,
  toAppUpdate,
  toApprovalRequest,
  toServiceAccountCreate,
  webOriginProblem,
} from './schemas';
import { clientCredentialsSnippet } from './snippets';

const scopes: Scope[] = [
  { name: 'models:read', description: 'Read models', tier: 'open' },
  { name: 'demo:approved', description: 'Read the demo resource', tier: 'approval' },
  { name: 'firebim:admin', description: 'Admin', tier: 'first-party' },
];

function app(overrides: Partial<App> = {}): App {
  return {
    id: 'app-1',
    client_id: 'tp-abc',
    name: 'App',
    description: null,
    client_type: 'public',
    redirect_uris: ['https://app.example/cb'],
    web_origins: ['https://app.example'],
    post_logout_redirect_uris: [],
    device_flow: false,
    scopes: ['models:read', 'demo:approved'],
    approved_scopes: [],
    status: 'unapproved',
    verified: false,
    review_version: 1,
    user_count: 3,
    user_cap: 25,
    owner_type: 'user',
    owner_id: 'u1',
    homepage_url: null,
    privacy_policy_url: null,
    logo_url: null,
    support_contact: null,
    security_contact: null,
    scope_justifications: {},
    review_note: null,
    created_at: '2026-12-01T10:00:00Z',
    updated_at: '2026-12-01T10:00:00Z',
    ...overrides,
  };
}

describe('parseJwks', () => {
  const publicRsa = { kty: 'RSA', kid: 'k1', n: 'abc', e: 'AQAB' };

  it('accepts a public JWK or a JWKS and returns a JWKS', () => {
    expect(parseJwks(JSON.stringify(publicRsa))).toEqual({ jwks: { keys: [publicRsa] } });
    expect(parseJwks(JSON.stringify({ keys: [publicRsa] }))).toEqual({
      jwks: { keys: [publicRsa] },
    });
  });

  it.each(['d', 'p', 'q', 'dp', 'dq', 'qi', 'oth', 'k'])('refuses a key with "%s"', (member) => {
    const result = parseJwks(JSON.stringify({ keys: [{ ...publicRsa, [member]: 'secret' }] }));
    expect(result).toMatchObject({ error: expect.stringContaining('private key material') });
  });

  it('accepts at most 5 keys, like the API', () => {
    const keys = Array.from({ length: 6 }, (_, i) => ({ ...publicRsa, kid: `k${i}` }));
    expect(parseJwks(JSON.stringify({ keys }))).toEqual({ error: 'At most 5 keys.' });
  });

  it('refuses invalid JSON, no keys and unknown key types', () => {
    expect(parseJwks('not json')).toHaveProperty('error');
    expect(parseJwks('{"keys": []}')).toHaveProperty('error');
    expect(parseJwks('[1]')).toHaveProperty('error');
    expect(parseJwks('{"keys": [{"kty": "oct"}]}')).toHaveProperty('error');
  });
});

// The same rules as the API's check_uri and check_web_origin (app/auth/app_registry.py).
describe('redirect URIs and web origins', () => {
  it.each([
    'https://app.example/callback?x=1',
    'http://127.0.0.1:8400/callback',
    'http://127.1.2.3/cb',
    'http://localhost:3000/cb',
    'http://[::1]:8400/cb',
  ])('accepts %s', (uri) => {
    expect(redirectUriProblem(uri)).toBeNull();
  });

  it.each([
    ['https://*.example/cb', 'wildcards'],
    ['http://app.example/cb', 'https'],
    ['http://127.0.0.1.example/cb', 'https'],
    ['com.example.app:/oauth2redirect', 'https'],
    ['myapp://callback', 'https'],
    ['javascript:alert(1)', 'https'],
    ['https://app.example/cb#x', 'fragment'],
    ['https://user:secret@app.example/cb', 'user name or password'],
    [`https://app.example/${'a'.repeat(500)}`, '500 characters'],
    ['/relative', 'absolute'],
  ])('refuses %s', (uri, reason) => {
    expect(redirectUriProblem(uri)).toContain(reason);
  });

  it('wants bare origins', () => {
    expect(webOriginProblem('https://app.example')).toBeNull();
    expect(webOriginProblem('https://App.example:443/')).toBeNull();
    expect(webOriginProblem('http://localhost:5173')).toBeNull();
    expect(webOriginProblem('https://app.example/path')).toContain('no path');
    expect(webOriginProblem('https://app.example?x=1')).toContain('no path');
    expect(webOriginProblem('https://*.example')).toContain('wildcards');
    expect(webOriginProblem('http://app.example')).toContain('https');
  });

  it('splits lists on lines, commas and spaces', () => {
    expect(splitList(' a\nb, c  a\n\n')).toEqual(['a', 'b', 'c']);
  });
});

describe('app form', () => {
  it('needs a redirect URI unless the device flow is on', () => {
    const base = { ...emptyAppForm, name: 'App' };
    expect(appFormSchema.safeParse(base).success).toBe(false);
    expect(appFormSchema.safeParse({ ...base, device_flow: true }).success).toBe(true);
    expect(
      appFormSchema.safeParse({ ...base, redirect_uris: 'https://app.example/cb' }).success,
    ).toBe(true);
    const bad = appFormSchema.safeParse({ ...base, redirect_uris: 'https://*.example/cb' });
    expect(bad.success).toBe(false);
  });

  it('allows loopback http redirect URIs for public and confidential apps', () => {
    const loopback = { ...emptyAppForm, name: 'App', redirect_uris: 'http://127.0.0.1:8765/cb' };
    expect(appFormSchema.safeParse(loopback).success).toBe(true);
    expect(appFormSchema.safeParse({ ...loopback, client_type: 'confidential' }).success).toBe(
      true,
    );
  });

  it('checks post-logout redirect URIs like redirect URIs', () => {
    const base = { ...emptyAppForm, name: 'App', redirect_uris: 'https://app.example/cb' };
    const bad = appFormSchema.safeParse({ ...base, post_logout_redirect_uris: 'myapp:/done' });
    expect(bad.success).toBe(false);
    expect(bad.error?.issues[0].path).toEqual(['post_logout_redirect_uris']);
  });

  it('takes web origins only from public apps, and only where a redirect URI is', () => {
    const base = { ...emptyAppForm, name: 'App', redirect_uris: 'https://app.example/cb' };
    expect(appFormSchema.safeParse({ ...base, web_origins: 'https://app.example' }).success).toBe(
      true,
    );
    const elsewhere = appFormSchema.safeParse({ ...base, web_origins: 'https://other.example' });
    expect(elsewhere.error?.issues[0].message).toContain('not the origin of any redirect URI');
    const confidential = appFormSchema.safeParse({
      ...base,
      client_type: 'confidential',
      web_origins: 'https://app.example',
    });
    expect(confidential.error?.issues[0].message).toContain('has no web origins');
  });

  it('builds the AppCreate body, with the owner', () => {
    const body = toAppCreate({
      ...emptyAppForm,
      name: ' App ',
      client_type: 'public',
      redirect_uris: 'https://app.example/cb\nhttps://app.example/cb2',
      web_origins: 'https://app.example',
      scopes: ['models:read'],
      owner: 'org:org-1',
      homepage_url: 'https://app.example',
    });
    expect(body).toEqual({
      name: 'App',
      client_type: 'public',
      redirect_uris: ['https://app.example/cb', 'https://app.example/cb2'],
      web_origins: ['https://app.example'],
      post_logout_redirect_uris: [],
      device_flow: false,
      scopes: ['models:read'],
      homepage_url: 'https://app.example',
      privacy_policy_url: undefined,
      logo_url: undefined,
      support_contact: undefined,
      owner: { type: 'organization', organization_id: 'org-1' },
    });
  });

  it('keeps the client type out of the edit (PATCH) body', () => {
    expect(
      toAppUpdate({ ...emptyAppForm, name: 'A', client_type: 'confidential' }),
    ).not.toHaveProperty('client_type');
  });

  it('round-trips an app into the edit form', () => {
    const values = appToFormValues(app({ owner_type: 'organization', owner_id: 'org-9' }));
    expect(values.redirect_uris).toBe('https://app.example/cb');
    expect(values.owner).toBe('org:org-9');
  });
});

describe('scopes', () => {
  it('never offers first-party scopes', () => {
    expect(selectableScopes(scopes).map((s) => s.name)).toEqual(['models:read', 'demo:approved']);
  });

  it('finds the approval-required scopes an app asks for', () => {
    expect(approvalScopesOf(['models:read', 'demo:approved'], scopes)).toEqual(['demo:approved']);
  });
});

describe('approval request', () => {
  const valid = {
    justifications: ['Shows the demo resource to its users.'],
    homepage_url: 'https://app.example',
    privacy_policy_url: 'https://app.example/privacy',
    support_contact: 'support@app.example',
    security_contact: 'security@app.example',
    accepts_terms: true,
  };
  const schema = approvalFormSchema(['demo:approved']);

  it('needs a justification per approval scope, https pages, contacts and the terms', () => {
    expect(schema.safeParse(valid).success).toBe(true);
    expect(schema.safeParse({ ...valid, justifications: [''] }).success).toBe(false);
    expect(schema.safeParse({ ...valid, homepage_url: 'http://app.example' }).success).toBe(false);
    expect(schema.safeParse({ ...valid, security_contact: '' }).success).toBe(false);
    expect(schema.safeParse({ ...valid, accepts_terms: false }).success).toBe(false);
  });

  it('builds the ApprovalRequest body keyed by scope', () => {
    expect(toApprovalRequest(valid, ['demo:approved'])).toEqual({
      scope_justifications: { 'demo:approved': 'Shows the demo resource to its users.' },
      homepage_url: 'https://app.example',
      privacy_policy_url: 'https://app.example/privacy',
      support_contact: 'support@app.example',
      security_contact: 'security@app.example',
      accepts_terms: true,
    });
  });

  it('is offered when unapproved, rejected, or approved with new approval scopes', () => {
    expect(canRequestApproval(app(), scopes)).toBe(true);
    expect(canRequestApproval(app({ status: 'rejected' }), scopes)).toBe(true);
    expect(
      canRequestApproval(
        app({ status: 'pending', scope_justifications: { 'demo:approved': 'Why.' } }),
        scopes,
      ),
    ).toBe(false);
    expect(canRequestApproval(app({ status: 'suspended' }), scopes)).toBe(false);
    expect(
      canRequestApproval(app({ status: 'approved', approved_scopes: ['demo:approved'] }), scopes),
    ).toBe(false);
    expect(canRequestApproval(app({ status: 'approved' }), scopes)).toBe(true);
  });

  it('is offered for a pending app whose approval scope no request justifies', () => {
    // An approved app that added the scope, which put it back into the queue without a request.
    const added = app({ status: 'pending', approved_scopes: [], scope_justifications: {} });
    expect(canRequestApproval(added, scopes)).toBe(true);
    const submitted = app({
      status: 'pending',
      scope_justifications: { 'demo:approved': 'Shows the demo resource to its users.' },
    });
    expect(canRequestApproval(submitted, scopes)).toBe(false);
    const nothingNew = app({ status: 'pending', scopes: ['models:read'] });
    expect(canRequestApproval(nothingNew, scopes)).toBe(false);
  });
});

describe('materialChanges', () => {
  const approved = app({
    status: 'approved',
    name: 'App',
    homepage_url: 'https://app.example',
    logo_url: 'https://app.example/logo.png',
  });
  const values = {
    ...emptyAppForm,
    name: 'App',
    redirect_uris: 'https://app.example/cb',
    web_origins: 'https://app.example',
    homepage_url: 'https://app.example',
    logo_url: 'https://app.example/logo.png',
    scopes: ['models:read'],
  };

  it('finds nothing when only other fields change', () => {
    expect(materialChanges(approved, toAppUpdate({ ...values, description: 'New text' }))).toEqual(
      [],
    );
  });

  it('names every reviewed field that changed', () => {
    const update = toAppUpdate({
      ...values,
      name: 'App 2',
      logo_url: '',
      homepage_url: 'https://other.example',
      privacy_policy_url: 'https://other.example/privacy',
      redirect_uris: 'https://other.example/cb',
      post_logout_redirect_uris: 'https://other.example/',
      web_origins: 'https://other.example',
    });
    expect(materialChanges(approved, update)).toEqual([
      'the name',
      'the logo',
      'the homepage',
      'the privacy policy',
      'the redirect URIs',
      'the post-logout redirect URIs',
      'the web origins',
    ]);
  });

  it('finds the http:// callbacks a confidential app cannot be approved with', () => {
    expect(
      httpCallbacks({
        redirect_uris: ['https://app.example/cb', 'http://127.0.0.1/callback/'],
        post_logout_redirect_uris: ['http://localhost:5000/'],
      }),
    ).toEqual(['http://127.0.0.1/callback/', 'http://localhost:5000/']);
    expect(httpCallbacks({ redirect_uris: ['https://app.example/cb'] })).toEqual([]);
  });
});

describe('service account form', () => {
  const base = { name: 'CI', owner: 'user', jwks: '', scopes: ['models:read'] };

  it('needs a public key without private parts for private_key_jwt', () => {
    expect(
      serviceAccountFormSchema.safeParse({ ...base, auth_method: 'client_secret' }).success,
    ).toBe(true);
    expect(
      serviceAccountFormSchema.safeParse({ ...base, auth_method: 'private_key_jwt' }).success,
    ).toBe(false);
    const withPrivate = JSON.stringify({ kty: 'EC', crv: 'P-256', x: 'x', y: 'y', d: 'd' });
    expect(
      serviceAccountFormSchema.safeParse({
        ...base,
        auth_method: 'private_key_jwt',
        jwks: withPrivate,
      }).success,
    ).toBe(false);
  });

  it('sends the JWKS only for key pairs', () => {
    const key = { kty: 'EC', crv: 'P-256', x: 'x', y: 'y' };
    expect(
      toServiceAccountCreate({
        ...base,
        auth_method: 'private_key_jwt',
        jwks: JSON.stringify(key),
      }),
    ).toEqual({
      name: 'CI',
      owner: { type: 'user' },
      auth_method: 'private_key_jwt',
      scopes: ['models:read'],
      jwks: { keys: [key] },
    });
    expect(
      toServiceAccountCreate({ ...base, auth_method: 'client_secret', jwks: 'x' }),
    ).not.toHaveProperty('jwks');
  });
});

describe('sortForReview', () => {
  it('puts pending first (oldest first), then the rest newest first', () => {
    const sorted = sortForReview([
      app({ id: 'a', status: 'approved', updated_at: '2026-12-01T00:00:00Z' }),
      app({ id: 'b', status: 'pending', updated_at: '2026-12-03T00:00:00Z' }),
      app({ id: 'c', status: 'pending', updated_at: '2026-12-02T00:00:00Z' }),
      app({ id: 'd', status: 'approved', updated_at: '2026-12-05T00:00:00Z' }),
    ]);
    expect(sorted.map((a) => a.id)).toEqual(['c', 'b', 'd', 'a']);
  });
});

describe('clientCredentialsSnippet', () => {
  const input = {
    tokenEndpoint: 'https://auth.example/realms/firebim/protocol/openid-connect/token',
    apiHost: 'https://api.example',
    clientId: 'sa-ci',
    scopes: ['models:read'],
  };

  it('uses the issuer token endpoint with the client secret', () => {
    const snippet = clientCredentialsSnippet({ ...input, authMethod: 'client_secret' });
    expect(snippet).toContain('grant_type=client_credentials');
    expect(snippet).toContain(input.tokenEndpoint);
    expect(snippet).toContain("CLIENT_ID='sa-ci'");
    expect(snippet).toContain('Authorization: Bearer $TOKEN');
  });

  it('uses private_key_jwt for key pairs', () => {
    const snippet = clientCredentialsSnippet({ ...input, authMethod: 'private_key_jwt' });
    expect(snippet).toContain('PrivateKeyJWT(TOKEN_ENDPOINT)');
    expect(snippet).toContain("token_endpoint_auth_method='private_key_jwt'");
    expect(snippet).not.toContain('CLIENT_SECRET');
  });
});
