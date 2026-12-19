import axios, { isAxiosError, type AxiosInstance, type InternalAxiosRequestConfig } from 'axios';

import { env } from '../config/env';
import { currentPath, getAuthSession } from '../lib/auth';

declare module 'axios' {
  interface AxiosRequestConfig {
    /** Don't redirect to a sign-in on a 401/403 (background lookups that may fail quietly). */
    skipAuthRedirect?: boolean;
    /** Send no token (public endpoints). */
    skipAuth?: boolean;
    /** Internal: set on the repeat after a token refresh, so a request is repeated once. */
    authRetried?: boolean;
    /** Internal: the API's DPoP-Nonce for the repeated request. */
    dpopNonce?: string;
  }
}

// The analysis pages' calls. These endpoints were removed from the API (firebim-api-server #64), so
// they are not in openapi.json and have no generated function; they fail until the pages are
// pointed at the checks API or removed.
export interface CheckResult {
  total_entities: number;
  compliant_entities: number;
  non_compliant_entities: number;
  compliance_rate?: number;
  issues?: CheckIssue[];
}

export interface CheckIssue {
  entity_id: string;
  entity_type: string;
  description: string;
}

export interface AsyncCheckResponse {
  check_id: string;
  status: string;
}

export interface AsyncCheckResult {
  status: string;
  result?: CheckResult;
  error?: string;
}

const STEP_UP_CODES = new Set(['ADMIN_SCOPE_REQUIRED', 'STEP_UP_REQUIRED']);

/** What the API client needs from the auth module (src/lib/auth). */
export interface ApiAuth {
  /** `Authorization` and `DPoP` headers for one request; empty when signed out. */
  authHeaders(method: string, url: string, nonce?: string): Promise<Record<string, string>>;
  /** A new access token; resolves to null when there is none. */
  refresh(): Promise<unknown>;
  /** Whether the user still holds tokens (a refresh can fail without ending the session). */
  isSignedIn(): boolean;
  /** A new sign-in that returns to `returnTo`, unless one has just run (loop guard). */
  signInAgain(returnTo: string): void;
  /** The admin step-up sign-in, for admins only and not again right after one. */
  stepUp(returnTo: string): void;
  /** The API refused the sign-in as not linked to the FireBIM account: stop sending requests. */
  accountNotLinked(): void;
  /** The API answered GET /users/me: the page may hold the user's work from now on. */
  noteUserAccepted(): void;
  /**
   * The API wants a more recent sign-in through the user's company. Resolves with new tokens when
   * the request should be repeated; never settles when the page goes to sign in, or is blocked.
   */
  companySignInRequired(maxAge: number | null, returnTo: string): Promise<unknown>;
}

function isGetUsersMe(config: InternalAxiosRequestConfig): boolean {
  return (
    (config.method ?? 'get').toLowerCase() === 'get' && config.url?.split('?')[0] === '/users/me'
  );
}

/** 401: the company sign-in behind the token is too old; a token renewal does not change that. */
const REAUTH_REQUIRED = 'REAUTH_REQUIRED';

/** The sign-in age the API asks for: `max_age` in the body, else in the challenge. */
function requiredMaxAge(data: unknown, headers: unknown): number | null {
  const fromBody = (data as { max_age?: unknown } | undefined)?.max_age;
  if (typeof fromBody === 'number' && Number.isFinite(fromBody) && fromBody >= 0) return fromBody;
  const challenge = headerValue(headers, 'www-authenticate') ?? '';
  const match = /max_age="?(\d+)"?/.exec(challenge);
  return match ? Number(match[1]) : null;
}

/** 409: the sign-in is valid, but the FireBIM account with its username belongs to another one. */
const ACCOUNT_NOT_LINKED = 'ACCOUNT_NOT_LINKED';

function headerValue(headers: unknown, name: string): string | undefined {
  if (!headers || typeof headers !== 'object') return undefined;
  const maybe = headers as { get?: (key: string) => unknown } & Record<string, unknown>;
  const value = typeof maybe.get === 'function' ? maybe.get(name) : maybe[name];
  return typeof value === 'string' && value ? value : undefined;
}

/**
 * The single client for the FireBIM API. The browser calls the API directly at
 * NEXT_PUBLIC_API_HOST; every request gets its access token and a fresh DPoP proof from the
 * auth module. On a 401 the client refreshes the token once and repeats the request; if that
 * fails it sends the user to sign in. A 403 asking for the admin scope or a second factor starts
 * the admin step-up login.
 */
export class ApiClient {
  private axiosInstance: AxiosInstance;

  constructor(
    private readonly auth: () => ApiAuth | null = getAuthSession,
    private readonly returnTo: () => string = currentPath,
  ) {
    this.axiosInstance = axios.create({
      baseURL: env.apiHost,
      headers: {
        'Content-Type': 'application/json',
      },
    });

    this.axiosInstance.interceptors.request.use(async (config) => {
      const auth = config.skipAuth ? null : this.auth();
      if (!auth) return config;
      const headers = await auth.authHeaders(
        config.method ?? 'get',
        this.axiosInstance.getUri(config),
        config.dpopNonce,
      );
      for (const [name, value] of Object.entries(headers)) config.headers.set(name, value);
      return config;
    });

    this.axiosInstance.interceptors.response.use(
      (response) => {
        // Proof that the API accepts this user, from GET /users/me only: a route that does not check
        // the user proves nothing. Any caller counts, the generated getUsersMe included.
        const { config } = response;
        if (!config.skipAuth && isGetUsersMe(config)) this.auth()?.noteUserAccepted();
        return response;
      },
      (error: unknown) => this.handleError(error),
    );
  }

  private async handleError(error: unknown): Promise<never> {
    if (!isAxiosError(error) || !error.config || !error.response) throw error;
    const config = error.config;
    const auth = config.skipAuth ? null : this.auth();
    if (!auth) throw error;
    const { status, headers, data } = error.response;
    const code = (data as { code?: unknown } | undefined)?.code;

    if (status === 401 && code === REAUTH_REQUIRED) {
      // Not a token problem: no renewal (it keeps the sign-in's time and would be refused again).
      // Also for background lookups (skipAuthRedirect): no request can succeed until then.
      await auth.companySignInRequired(requiredMaxAge(data, headers), this.returnTo());
      return this.axiosInstance.request({ ...config });
    }
    if (status === 401) {
      // The API asks for a server-provided nonce in the proof (RFC 9449 section 9).
      const nonce = headerValue(headers, 'dpop-nonce');
      if (nonce && !config.dpopNonce) {
        return this.axiosInstance.request({ ...config, dpopNonce: nonce });
      }
      if (!config.authRetried) {
        const user = await auth.refresh();
        if (user) return this.axiosInstance.request({ ...config, authRetried: true });
        // The authorization server could not be reached: no redirect, which would lose the
        // page's state; the next request tries again.
        if (auth.isSignedIn()) throw error;
      }
      if (!config.skipAuthRedirect) auth.signInAgain(this.returnTo());
    } else if (status === 409 && code === ACCOUNT_NOT_LINKED) {
      // The page is replaced by an explanation (AccountNotLinked); this request, like every
      // later one, never settles, so nothing behind it shows an error or retries.
      auth.accountNotLinked();
      return new Promise<never>(() => undefined);
    } else if (status === 403 && !config.skipAuthRedirect) {
      // Other 403s, e.g. INSUFFICIENT_SCOPE, are final: a new sign-in would not change them.
      if (typeof code === 'string' && STEP_UP_CODES.has(code)) auth.stepUp(this.returnTo());
    }
    throw error;
  }

  /** The shared axios instance (auth headers, refresh on 401) for the feature API modules. */
  get http(): AxiosInstance {
    return this.axiosInstance;
  }

  // Analysis endpoints. The API removed all three (firebim-api-server #64) and the analysis pages
  // don't call them while features/analysis/availability.tsx says so; kept for when the pages are
  // connected to an operation the API offers (firebim-webapp #191).
  async asyncCheckModelWithIds(modelId: string, idsId: string): Promise<AsyncCheckResponse> {
    const response = await this.axiosInstance.post('/async/check-model-with-ids', null, {
      params: { model_id: modelId, ids_id: idsId },
    });
    return response.data;
  }

  async getAsyncCheckResult(checkId: string): Promise<AsyncCheckResult> {
    const response = await this.axiosInstance.get(`/async/check-result/${checkId}`);
    return response.data;
  }

  async syncCheckModelWithIds(modelId: string, idsId: string, timeout = 300): Promise<CheckResult> {
    const response = await this.axiosInstance.get(`/ifc-models/${modelId}/check`, {
      params: { ids_id: idsId, timeout },
    });
    return response.data;
  }
}

// Create and export singleton instance
const apiClient = new ApiClient();
export default apiClient;
