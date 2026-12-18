import {
  AxiosError,
  AxiosHeaders,
  type AxiosAdapter,
  type AxiosResponse,
  type InternalAxiosRequestConfig,
} from 'axios';
import { describe, expect, it, vi } from 'vitest';

import { ApiClient, errorBodyText, type ApiAuth } from './api-client';

function fakeAuth(overrides: Partial<ApiAuth> = {}) {
  let token = 'token-1';
  const auth = {
    authHeaders: vi.fn(async (method: string, url: string, nonce?: string) => ({
      Authorization: `DPoP ${token}`,
      DPoP: `proof:${method}:${url}${nonce ? `:${nonce}` : ''}`,
    })),
    refresh: vi.fn(async () => {
      token = 'token-2';
      return { access_token: token };
    }),
    isSignedIn: vi.fn(() => true),
    signInAgain: vi.fn(),
    stepUp: vi.fn(),
    accountNotLinked: vi.fn(),
    noteUserAccepted: vi.fn(),
    companySignInRequired: vi.fn(async () => ({ access_token: 'token-3' })),
    ...overrides,
  };
  return auth;
}

function respond(
  config: InternalAxiosRequestConfig,
  status: number,
  data: unknown = {},
  headers: Record<string, string> = {},
): Promise<AxiosResponse> {
  const response = {
    status,
    statusText: String(status),
    data,
    config,
    headers: new AxiosHeaders(headers),
  } as AxiosResponse;
  if (status >= 200 && status < 300) return Promise.resolve(response);
  return Promise.reject(new AxiosError(`HTTP ${status}`, String(status), config, null, response));
}

/** A client whose transport answers with `handler`, recording each request's headers. */
function client(auth: ApiAuth | null, handler: (config: InternalAxiosRequestConfig) => number) {
  const seen: InternalAxiosRequestConfig[] = [];
  const api = new ApiClient(
    () => auth,
    () => '/ifc-models?page=2',
  );
  api.http.defaults.baseURL = 'https://api.example';
  const adapter: AxiosAdapter = (config) => {
    seen.push(config);
    return respond(config, handler(config), { ok: true });
  };
  api.http.defaults.adapter = adapter;
  return { api, seen };
}

describe('ApiClient auth headers', () => {
  it('asks the auth module for DPoP headers per request, with the full request URL', async () => {
    const auth = fakeAuth();
    const { api, seen } = client(auth, () => 200);

    await api.http.get('/ifc-models', { params: { limit: 5 } });
    await api.http.post('/ids-files', {});

    expect(auth.authHeaders).toHaveBeenNthCalledWith(
      1,
      'get',
      'https://api.example/ifc-models?limit=5',
      undefined,
    );
    expect(auth.authHeaders).toHaveBeenNthCalledWith(
      2,
      'post',
      'https://api.example/ids-files',
      undefined,
    );
    expect(seen[0].headers.get('Authorization')).toBe('DPoP token-1');
    expect(seen[0].headers.get('DPoP')).toBe('proof:get:https://api.example/ifc-models?limit=5');
    expect(seen[1].headers.get('DPoP')).toBe('proof:post:https://api.example/ids-files');
  });

  it('sends no token with skipAuth or without an auth module (server side)', async () => {
    const auth = fakeAuth();
    const { api, seen } = client(auth, () => 200);
    await api.http.get('/rules/health', { skipAuth: true });
    expect(auth.authHeaders).not.toHaveBeenCalled();
    expect(seen[0].headers.get('Authorization')).toBeUndefined();

    const server = client(null, () => 200);
    await server.api.http.get('/rules/health');
    expect(server.seen[0].headers.get('Authorization')).toBeUndefined();
  });
});

describe('ApiClient 401 handling', () => {
  it('refreshes once and repeats the request with the new token', async () => {
    const auth = fakeAuth();
    const { api, seen } = client(auth, (config) =>
      config.headers.get('Authorization') === 'DPoP token-1' ? 401 : 200,
    );

    const response = await api.http.get('/users/me');

    expect(response.data).toEqual({ ok: true });
    expect(auth.refresh).toHaveBeenCalledTimes(1);
    expect(seen).toHaveLength(2);
    expect(seen[1].headers.get('Authorization')).toBe('DPoP token-2');
    expect(auth.signInAgain).not.toHaveBeenCalled();
  });

  it('sends the user to sign in when the repeat is refused too', async () => {
    const auth = fakeAuth();
    const { api, seen } = client(auth, () => 401);

    await expect(api.http.get('/ifc-models')).rejects.toBeInstanceOf(AxiosError);

    expect(auth.refresh).toHaveBeenCalledTimes(1);
    expect(seen).toHaveLength(2);
    expect(auth.signInAgain).toHaveBeenCalledWith('/ifc-models?page=2');
  });

  it('sends the user to sign in when the refresh ends the session', async () => {
    const auth = fakeAuth({ refresh: vi.fn(async () => null), isSignedIn: vi.fn(() => false) });
    const { api, seen } = client(auth, () => 401);

    await expect(api.http.get('/ifc-models')).rejects.toBeInstanceOf(AxiosError);

    expect(seen).toHaveLength(1);
    expect(auth.signInAgain).toHaveBeenCalledWith('/ifc-models?page=2');
  });

  it('keeps the page when the authorization server could not be reached', async () => {
    // Offline or a timeout: the session keeps its tokens; a redirect would lose the page's state.
    const auth = fakeAuth({ refresh: vi.fn(async () => null) });
    const { api, seen } = client(auth, () => 401);

    await expect(api.http.get('/ifc-models')).rejects.toBeInstanceOf(AxiosError);

    expect(seen).toHaveLength(1);
    expect(auth.signInAgain).not.toHaveBeenCalled();
  });

  it('does not redirect for requests with skipAuthRedirect', async () => {
    const auth = fakeAuth({ refresh: vi.fn(async () => null), isSignedIn: vi.fn(() => false) });
    const { api } = client(auth, () => 401);

    await expect(api.getCurrentUser({ skipAuthRedirect: true })).rejects.toBeInstanceOf(AxiosError);
    expect(auth.signInAgain).not.toHaveBeenCalled();
  });

  it('sends GET /users/me at most twice when the API keeps refusing the session', async () => {
    // A background lookup must not loop (it once did, until the rate limit answered 429).
    const auth = fakeAuth();
    const { api, seen } = client(auth, () => 401);

    await expect(api.getCurrentUser({ skipAuthRedirect: true })).rejects.toBeInstanceOf(AxiosError);

    expect(seen).toHaveLength(2);
    expect(auth.refresh).toHaveBeenCalledTimes(1);
    expect(auth.signInAgain).not.toHaveBeenCalled();
  });

  it('repeats a request once with the API-provided DPoP nonce', async () => {
    const auth = fakeAuth();
    const seen: InternalAxiosRequestConfig[] = [];
    const api = new ApiClient(
      () => auth,
      () => '/',
    );
    api.http.defaults.adapter = (config) => {
      seen.push(config);
      return config.dpopNonce
        ? respond(config, 200, { ok: true })
        : respond(config, 401, {}, { 'DPoP-Nonce': 'n-1' });
    };

    await api.http.get('/users/me');

    expect(seen).toHaveLength(2);
    expect(auth.authHeaders).toHaveBeenLastCalledWith('get', '/users/me', 'n-1');
    expect(auth.refresh).not.toHaveBeenCalled();
  });
});

describe('ApiClient 503 AUTH_SERVER_UNAVAILABLE', () => {
  it('waits for the authorization server: no refresh, no sign-in, the token kept', async () => {
    const auth = fakeAuth();
    const api = new ApiClient(
      () => auth,
      () => '/ifc-models',
    );
    api.http.defaults.adapter = (config) =>
      respond(
        config,
        503,
        { code: 'AUTH_SERVER_UNAVAILABLE', detail: 'x' },
        { 'Retry-After': '5' },
      );

    const error = await api.http.get('/ifc-models').catch((e: unknown) => e);

    expect((error as AxiosError).response?.status).toBe(503);
    expect(auth.refresh).not.toHaveBeenCalled();
    expect(auth.signInAgain).not.toHaveBeenCalled();
    expect(auth.stepUp).not.toHaveBeenCalled();
  });
});

describe('ApiClient 403 handling', () => {
  const forbidden = (code: string) => (config: InternalAxiosRequestConfig) =>
    respond(config, 403, { code, detail: 'no' });

  function clientAnswering(code: string) {
    const auth = fakeAuth();
    const api = new ApiClient(
      () => auth,
      () => '/admin/users',
    );
    api.http.defaults.adapter = forbidden(code);
    return { api, auth };
  }

  it.each(['ADMIN_SCOPE_REQUIRED', 'STEP_UP_REQUIRED'])(
    'asks for the admin step-up on a 403 %s',
    async (code) => {
      const { api, auth } = clientAnswering(code);

      await expect(api.http.get('/admin/users')).rejects.toBeInstanceOf(AxiosError);

      expect(auth.stepUp).toHaveBeenCalledWith('/admin/users');
      expect(auth.refresh).not.toHaveBeenCalled();
    },
  );

  it.each(['INSUFFICIENT_SCOPE', 'FORBIDDEN'])(
    'passes a 403 %s to the page without a new sign-in',
    async (code) => {
      const { api, auth } = clientAnswering(code);

      const error = await api.http.get('/admin/users').catch((e: unknown) => e);

      expect(error).toBeInstanceOf(AxiosError);
      expect((error as AxiosError).response?.data).toEqual({ code, detail: 'no' });
      expect(auth.stepUp).not.toHaveBeenCalled();
      expect(auth.signInAgain).not.toHaveBeenCalled();
      expect(auth.refresh).not.toHaveBeenCalled();
    },
  );
});

describe('ApiClient 409 ACCOUNT_NOT_LINKED', () => {
  function clientAnswering(code: string) {
    const auth = fakeAuth();
    const api = new ApiClient(
      () => auth,
      () => '/dashboard',
    );
    api.http.defaults.adapter = (config) => respond(config, 409, { code, detail: 'x' });
    return { api, auth };
  }

  it('tells the auth module once per answer and leaves the request unsettled', async () => {
    const { api, auth } = clientAnswering('ACCOUNT_NOT_LINKED');
    let settled = false;

    void api.http.get('/users/me', { skipAuthRedirect: true }).finally(() => (settled = true));
    await vi.waitFor(() => expect(auth.accountNotLinked).toHaveBeenCalledTimes(1));
    await new Promise((resolve) => setTimeout(resolve, 20));

    // No error reaches the page, so no toast and no retry.
    expect(settled).toBe(false);
    expect(auth.refresh).not.toHaveBeenCalled();
    expect(auth.signInAgain).not.toHaveBeenCalled();
  });

  it('passes any other 409 to the page as before', async () => {
    const { api, auth } = clientAnswering('CONFLICT');

    const error = await api.http.post('/ifc-models', {}).catch((e: unknown) => e);

    expect((error as AxiosError).response?.status).toBe(409);
    expect(auth.accountNotLinked).not.toHaveBeenCalled();
  });
});

describe('ApiClient 401 REAUTH_REQUIRED', () => {
  const challenge =
    'DPoP error="insufficient_user_authentication", error_description="A more recent sign-in through your company is required", max_age="86400"';

  function clientAnswering(
    first: { body: unknown; headers?: Record<string, string> },
    auth = fakeAuth(),
  ) {
    const seen: InternalAxiosRequestConfig[] = [];
    const api = new ApiClient(
      () => auth,
      () => '/rulebuilder?x=1',
    );
    api.http.defaults.adapter = (config) => {
      seen.push(config);
      return seen.length === 1
        ? respond(config, 401, first.body, first.headers)
        : respond(config, 200, { ok: true });
    };
    return { api, auth, seen };
  }

  it('asks for a company sign-in with max_age from the body, without renewing, then repeats', async () => {
    const { api, auth, seen } = clientAnswering({
      body: { code: 'REAUTH_REQUIRED', detail: 'x', max_age: 86400 },
      headers: { 'WWW-Authenticate': challenge },
    });

    const response = await api.http.get('/ifc-models');

    expect(auth.companySignInRequired).toHaveBeenCalledWith(86400, '/rulebuilder?x=1');
    expect(auth.refresh).not.toHaveBeenCalled();
    expect(auth.signInAgain).not.toHaveBeenCalled();
    expect(auth.accountNotLinked).not.toHaveBeenCalled();
    expect(seen).toHaveLength(2);
    expect(response.data).toEqual({ ok: true });
  });

  it('falls back to max_age in the challenge, and to none', async () => {
    const fromHeader = clientAnswering({
      body: { code: 'REAUTH_REQUIRED' },
      headers: { 'WWW-Authenticate': challenge },
    });
    await fromHeader.api.http.get('/ifc-models');
    expect(fromHeader.auth.companySignInRequired).toHaveBeenCalledWith(86400, '/rulebuilder?x=1');

    const without = clientAnswering({ body: { code: 'REAUTH_REQUIRED' } });
    await without.api.http.get('/ifc-models');
    expect(without.auth.companySignInRequired).toHaveBeenCalledWith(null, '/rulebuilder?x=1');
  });

  it('also for background lookups, and leaves the request waiting while the page signs in', async () => {
    const auth = fakeAuth({ companySignInRequired: vi.fn(() => new Promise(() => undefined)) });
    const { api, seen } = clientAnswering({ body: { code: 'REAUTH_REQUIRED', max_age: 60 } }, auth);
    let settled = false;

    void api.http.get('/users/me', { skipAuthRedirect: true }).finally(() => (settled = true));
    await vi.waitFor(() =>
      expect(auth.companySignInRequired).toHaveBeenCalledWith(60, '/rulebuilder?x=1'),
    );
    await new Promise((resolve) => setTimeout(resolve, 20));

    expect(settled).toBe(false);
    expect(seen).toHaveLength(1);
  });

  it('counts only GET /users/me as the API accepting the user, not any other success', async () => {
    const auth = fakeAuth();
    const { api } = client(auth, () => 200);

    // A route that does not check the user (GET /ontologies) answers 200 even when the API
    // would refuse the user's sign-in.
    await api.http.get('/ontologies');
    await api.http.get('/rules/health');
    expect(auth.noteUserAccepted).not.toHaveBeenCalled();
    await api.getCurrentUser();
    expect(auth.noteUserAccepted).toHaveBeenCalledTimes(1);
  });

  it('does not count a refused GET /users/me', async () => {
    const auth = fakeAuth({ companySignInRequired: vi.fn(() => new Promise(() => undefined)) });
    const { api } = clientAnswering({ body: { code: 'REAUTH_REQUIRED', max_age: 60 } }, auth);

    void api.getCurrentUser({ skipAuthRedirect: true });
    await vi.waitFor(() => expect(auth.companySignInRequired).toHaveBeenCalled());

    expect(auth.noteUserAccepted).not.toHaveBeenCalled();
  });
});

describe('ApiClient fetch-style helpers', () => {
  it('requestRaw returns the status without throwing; requestJson throws the body text', async () => {
    const api = new ApiClient(
      () => null,
      () => '/',
    );
    api.http.defaults.adapter = (config) =>
      config.url === '/missing'
        ? respond(config, 404, { code: 'NOT_FOUND', detail: 'gone' })
        : respond(config, 200, { id: 1 });

    expect(await api.requestRaw({ url: '/missing' })).toEqual({
      ok: false,
      status: 404,
      data: { code: 'NOT_FOUND', detail: 'gone' },
    });
    expect(await api.requestJson({ url: '/x' })).toEqual({ id: 1 });
    await expect(api.requestJson({ url: '/missing' })).rejects.toThrow(
      '{"code":"NOT_FOUND","detail":"gone"}',
    );
  });

  it('errorBodyText falls back to the status', () => {
    expect(errorBodyText('', 502)).toBe('HTTP 502');
    expect(errorBodyText(undefined, 500)).toBe('HTTP 500');
    expect(errorBodyText('boom', 500)).toBe('boom');
  });
});
