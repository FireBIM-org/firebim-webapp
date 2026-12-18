import { InMemoryWebStorage, WebStorageStateStore } from 'oidc-client-ts';
import { ErrorResponse } from 'oidc-client-ts';
import { describe, expect, it } from 'vitest';

import { resolveAuthConfig, userManagerSettings, type DPoPStore } from './config';
import {
  dpopTargetUri,
  hasScope,
  safeReturnTo,
  signinErrorMessage,
  signinRedirectArgs,
} from './requests';

const env = {
  oidcIssuer: 'https://auth.example/realms/firebim/',
  oidcClientId: 'firebim-web',
  appUrl: 'https://app.example/',
};

describe('resolveAuthConfig', () => {
  it('builds the exact redirect and post-logout URIs; the admin scope is not in a sign-in', () => {
    expect(resolveAuthConfig(env)).toEqual({
      issuer: 'https://auth.example/realms/firebim',
      clientId: 'firebim-web',
      redirectUri: 'https://app.example/auth/callback',
      postLogoutRedirectUri: 'https://app.example/',
      scope: 'openid',
      adminScope: 'firebim:admin',
    });
  });

  it('falls back to the page origin without NEXT_PUBLIC_APP_URL', () => {
    const config = resolveAuthConfig({ ...env, appUrl: '' }, 'http://localhost:3000');
    expect(config.redirectUri).toBe('http://localhost:3000/auth/callback');
  });
});

describe('userManagerSettings', () => {
  it('is a public code+PKCE client with tokens in memory and DPoP-bound codes', () => {
    const config = resolveAuthConfig(env);
    const userStore = new WebStorageStateStore({ store: new InMemoryWebStorage() });
    const stateStore = new WebStorageStateStore({ store: new InMemoryWebStorage() });
    const dpopStore = {} as DPoPStore;
    const settings = userManagerSettings(config, { userStore, stateStore, dpopStore });
    expect(settings).toMatchObject({
      authority: 'https://auth.example/realms/firebim',
      client_id: 'firebim-web',
      response_type: 'code',
      redirect_uri: 'https://app.example/auth/callback',
      silent_redirect_uri: 'https://app.example/auth/callback',
      post_logout_redirect_uri: 'https://app.example/',
      dpop: { bind_authorization_code: true, store: dpopStore },
      // AuthSession renews; the library's own renewal would race it with the same refresh token.
      automaticSilentRenew: false,
      monitorSession: false,
    });
    expect(settings.client_secret).toBeUndefined();
    expect(settings.disablePKCE).toBeUndefined();
    expect(settings.userStore).toBe(userStore);
    expect(settings.stateStore).toBe(stateStore);
  });
});

describe('signinRedirectArgs', () => {
  const config = resolveAuthConfig(env);

  it('login keeps the default scope', () => {
    expect(signinRedirectArgs(config, 'login', '/models')).toEqual({
      state: { kind: 'login', returnTo: '/models' },
    });
  });

  it('register asks for the registration form', () => {
    expect(signinRedirectArgs(config, 'register', '/dashboard')).toEqual({
      state: { kind: 'register', returnTo: '/dashboard' },
      prompt: 'create',
    });
  });

  it('step-up adds the admin scope, without acr_values (Keycloak asks for the code itself)', () => {
    expect(signinRedirectArgs(config, 'step-up', '/admin')).toEqual({
      state: { kind: 'step-up', returnTo: '/admin' },
      scope: 'openid firebim:admin',
    });
  });
});

describe('safeReturnTo', () => {
  it.each(['/dashboard', '/admin/users?sort=email', '/a#b'])('keeps app path %s', (path) => {
    expect(safeReturnTo(path)).toBe(path);
  });

  it.each([
    'https://evil.example/',
    '//evil.example',
    '/\\evil.example',
    'dashboard',
    undefined,
    42,
  ])('replaces %s', (value) => {
    expect(safeReturnTo(value)).toBe('/dashboard');
  });
});

describe('dpopTargetUri', () => {
  it('is the absolute URL without query and fragment', () => {
    expect(dpopTargetUri('/users/me?x=1#y', 'https://api.example/page')).toBe(
      'https://api.example/users/me',
    );
    expect(dpopTargetUri('https://api.example/ifc-models/1/download?a=b', 'https://x')).toBe(
      'https://api.example/ifc-models/1/download',
    );
  });
});

describe('hasScope', () => {
  it('matches whole scope names only', () => {
    expect(hasScope('openid firebim:admin', 'firebim:admin')).toBe(true);
    expect(hasScope('openid firebim:administrator', 'firebim:admin')).toBe(false);
    expect(hasScope(undefined, 'firebim:admin')).toBe(false);
  });
});

describe('signinErrorMessage', () => {
  it.each([
    ['access_denied', 'The sign-in was cancelled or refused.'],
    ['invalid_scope', /may not have/],
    ['temporarily_unavailable', /Try again/],
  ])('explains the authorization server error %s in plain words', (code, expected) => {
    const message = signinErrorMessage(new ErrorResponse({ error: code, error_description: 'x' }));
    expect(message).toMatch(expected);
  });

  it('falls back to the description of other errors', () => {
    const error = new ErrorResponse({ error: 'invalid_request', error_description: 'Bad request' });
    expect(signinErrorMessage(error)).toBe('Bad request');
  });

  it('explains a callback that does not match a sign-in from this browser', () => {
    expect(signinErrorMessage(new Error('No matching state found in storage'))).toMatch(
      /already been completed or has expired/,
    );
  });
});
