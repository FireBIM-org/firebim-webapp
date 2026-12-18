import axios, { isAxiosError, type AxiosInstance, type AxiosRequestConfig } from 'axios';

import { env } from '../config/env';
import { currentPath, getAuthSession } from '../lib/auth';
import { components } from '../types/api';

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

/**
 * GET /users/me. `is_admin`: the user has the admin role (cosmetic, the API enforces it).
 * `admin_session`: the current token passes the API's admin check (admin scope and second
 * factor). `scopes`: the scopes the API sees on the token.
 */
export type User = components['schemas']['User'];

// Ontology registry sync (public firebim.org registry -> this API's ontology store)
export type OntologySyncRequest = components['schemas']['OntologySyncRequest'];
export type OntologySyncResponse = components['schemas']['OntologySyncResponse'];
export type OntologySyncJobResponse = components['schemas']['OntologySyncJobResponse'];
export type OntologySyncItem = components['schemas']['OntologySyncItem'];
export type OntologySyncSource = components['schemas']['OntologySyncSourceResponse'];
export type OntologySummary = components['schemas']['OntologySummaryResponse'];
export type OntologyListResponse = components['schemas']['OntologyListResponse'];
export type OntologyPublishRequest = components['schemas']['OntologyPublishRequest'];
export type OntologyPublishResponse = components['schemas']['OntologyPublishResponse'];
export type OntologyDictionaryConversionRequest =
  components['schemas']['OntologyDictionaryConversionRequest'];
export type OntologyDictionaryConversionResponse =
  components['schemas']['OntologyDictionaryConversionResponse'];
export type LexiconCatalogTerm = components['schemas']['LexiconCatalogTermSummary'];
export type LexiconCatalogTermsResponse = components['schemas']['LexiconCatalogTermsResponse'];
export type RuleTermValidationField = 'target_class' | 'property_path' | 'value' | 'expression';
export type RuleTermValidationIssue = {
  rule_id: string;
  node_id: string;
  field: RuleTermValidationField;
  expected_kind: 'class' | 'property';
  value: string;
  code: 'unknown_term' | 'wrong_term_kind';
  message: string;
  /** the whole field value when `value` is one step of a path / expression */
  context?: string | null;
};
export type RuleTermValidationResponse = {
  valid: boolean;
  rule_ids: string[];
  issues: RuleTermValidationIssue[];
  stats: {
    rule_count: number;
    ontology_count: number;
    validated_node_count: number;
    validated_field_count: number;
    invalid_node_count: number;
    issue_count: number;
  };
};
export type RuleTermValidationRequest = {
  selected_ontologies: Array<{
    ontology_family: string;
    country: string;
    version: string;
  }>;
  rule: {
    id: string;
    entry: string;
    elements: Array<{
      id: string;
      element_type: string;
      target_class?: string | null;
      property_path?: string | null;
      operator?: string | null;
      value?: unknown;
      true_path?: string | null;
      false_path?: string | null;
      unknown_path?: string | null;
      label?: string | null;
      config?: Record<string, unknown>;
    }>;
  };
};

// Define IFC Model and IDS File interfaces
export interface IFCModel {
  id: string;
  filename: string;
  created_at: string;
  size?: number;
  schema_version?: string;
  entity_count?: number;
  user_id: string;
}

export interface IDSFile {
  id: string;
  filename: string;
  created_at: string;
  size?: number;
  specification_version?: string;
  rule_count?: number;
  user_id: string;
  specifications?: IDSSpecification[];
}

export interface IDSSpecification {
  entity_type?: string;
  property?: string;
  requirement?: string;
}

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

export interface IFCModelData {
  entities: {
    id: string;
    type: string;
    globalId: string;
    name?: string;
    attributes: Record<string, any>;
    parentId?: string;
  }[];
  properties: {
    entity_id: string;
    property_set_name: string;
    property_name: string;
    value: string;
    value_type: string;
  }[];
  quantities: {
    entity_id: string;
    quantity_set_name: string;
    quantity_name: string;
    value: string;
    value_type: string;
  }[];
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

/** A response body as text, like fetch's `response.text()`: '' when there is none. */
export function responseText(data: unknown): string {
  if (typeof data === 'string') return data;
  if (data === undefined || data === null) return '';
  return JSON.stringify(data);
}

/** The text an error from a fetch-style call carried: the body as text, or the status. */
export function errorBodyText(data: unknown, status: number): string {
  return responseText(data) || `HTTP ${status}`;
}

export interface RawResponse<T> {
  ok: boolean;
  status: number;
  data: T;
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
      (response) => response,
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

  /**
   * For callers written against fetch: the response body, or an Error whose message is the
   * response body as text (what getApiErrorInfo parses), as before.
   */
  async requestJson<T>(config: AxiosRequestConfig): Promise<T> {
    const response = await this.requestRaw<T>(config);
    if (!response.ok) throw new Error(errorBodyText(response.data, response.status));
    return response.data;
  }

  /** Status and body, without throwing on an HTTP error status (network errors still throw). */
  async requestRaw<T>(config: AxiosRequestConfig): Promise<RawResponse<T>> {
    try {
      const response = await this.axiosInstance.request<T>(config);
      return { ok: true, status: response.status, data: response.data };
    } catch (error) {
      if (isAxiosError(error) && error.response) {
        return { ok: false, status: error.response.status, data: error.response.data as T };
      }
      throw error;
    }
  }

  /** The shared axios instance (auth headers, refresh on 401) for the feature API modules. */
  get http(): AxiosInstance {
    return this.axiosInstance;
  }

  // The API's view of the signed-in user, including admin role and admin-session flags.
  async getCurrentUser({ skipAuthRedirect = false } = {}): Promise<User> {
    const response = await this.axiosInstance.get('/users/me', { skipAuthRedirect });
    // Proof that the API accepts this user (a route that does not check the user proves nothing).
    this.auth()?.noteUserAccepted();
    return response.data;
  }

  // IFC Models endpoints
  async getModels(): Promise<IFCModel[]> {
    const response = await this.axiosInstance.get('/ifc-models');
    return response.data;
  }

  async uploadModel(file: File): Promise<IFCModel> {
    const formData = new FormData();
    formData.append('file', file);

    const response = await this.axiosInstance.post('/ifc-models', formData, {
      headers: {
        'Content-Type': 'multipart/form-data',
      },
    });
    return response.data;
  }

  async getModel(id: string): Promise<IFCModel> {
    const response = await this.axiosInstance.get(`/ifc-models/${id}`);
    return response.data;
  }

  async downloadModel(id: string): Promise<Blob> {
    const response = await this.axiosInstance.get(`/ifc-models/${id}/download`, {
      responseType: 'blob',
    });
    return response.data;
  }

  async deleteModel(id: string): Promise<void> {
    await this.axiosInstance.delete(`/ifc-models/${id}`);
  }

  async uploadModelData(id: string, data: IFCModelData): Promise<{ message: string }> {
    const response = await this.axiosInstance.post(`/ifc-models/${id}/data-payload`, data);
    return response.data;
  }

  // IDS Files endpoints
  async getIdsFiles(): Promise<IDSFile[]> {
    const response = await this.axiosInstance.get('/ids-files');
    return response.data;
  }

  async uploadIds(file: File): Promise<IDSFile> {
    const formData = new FormData();
    formData.append('file', file);

    const response = await this.axiosInstance.post('/ids-files', formData, {
      headers: {
        'Content-Type': 'multipart/form-data',
      },
    });
    return response.data;
  }

  // Ontology registry sync endpoints
  async listOntologies(): Promise<OntologyListResponse> {
    const response = await this.axiosInstance.get('/ontologies');
    return response.data;
  }

  async getOntologySyncSource(): Promise<OntologySyncSource> {
    const response = await this.axiosInstance.get('/ontologies/sync/source');
    return response.data;
  }

  async previewOntologySync(body: OntologySyncRequest): Promise<OntologySyncResponse> {
    const response = await this.axiosInstance.post('/ontologies/sync/preview', body);
    return response.data;
  }

  async runOntologySync(body: OntologySyncRequest): Promise<OntologySyncResponse> {
    const response = await this.axiosInstance.post('/ontologies/sync', body, {
      timeout: 15 * 60 * 1000,
    });
    return response.data;
  }

  async startOntologySyncJob(body: OntologySyncRequest): Promise<OntologySyncJobResponse> {
    const response = await this.axiosInstance.post('/ontologies/sync/jobs', body);
    return response.data;
  }

  async getOntologySyncJob(jobId: string): Promise<OntologySyncJobResponse> {
    const response = await this.axiosInstance.get(`/ontologies/sync/jobs/${jobId}`);
    return response.data;
  }

  async publishOntology(body: OntologyPublishRequest): Promise<OntologyPublishResponse> {
    const response = await this.axiosInstance.post('/ontologies/publish', body);
    return response.data;
  }

  async convertAndPublishOntologyDictionary(
    body: OntologyDictionaryConversionRequest,
  ): Promise<OntologyDictionaryConversionResponse> {
    const response = await this.axiosInstance.post(
      '/ontologies/conversions/dictionary-json-to-ttl',
      body,
    );
    return response.data;
  }

  async listOntologyCatalogTerms(
    ontologyFamily: string,
    country: string,
    version: string,
    params: {
      kind?: string;
      search?: string;
      limit?: number;
      cursor?: string;
      property_of?: string;
    } = {},
  ): Promise<LexiconCatalogTermsResponse> {
    const path = [ontologyFamily, country, version].map(encodeURIComponent).join('/');
    const response = await this.axiosInstance.get(`/lexicon/catalog/${path}/terms`, {
      params,
    });
    return response.data;
  }

  async validateRuleTerms(body: RuleTermValidationRequest): Promise<RuleTermValidationResponse> {
    const response = await this.axiosInstance.post('/lexicon/catalog/rule-term-validation', body);
    return response.data;
  }

  async getIdsFile(id: string): Promise<IDSFile> {
    const response = await this.axiosInstance.get(`/ids-files/${id}`);
    return response.data;
  }

  async downloadIdsFile(id: string): Promise<Blob> {
    const response = await this.axiosInstance.get(`/ids-files/${id}/download`, {
      responseType: 'blob',
    });
    return response.data;
  }

  // Analysis endpoints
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

  // Lexicon endpoints
  async getProfiles(): Promise<components['schemas']['LexiconProfileListResponse']> {
    const response = await this.axiosInstance.get('/lexicon/profiles');
    return response.data;
  }

  async getProfile(id: string): Promise<components['schemas']['LexiconProfileResponse']> {
    const response = await this.axiosInstance.get(`/lexicon/profiles/${id}`);
    return response.data;
  }

  async deriveLexiconProfile(
    request: components['schemas']['LexiconProfileDeriveRequest'],
  ): Promise<components['schemas']['LexiconProfileDeriveResponse']> {
    const response = await this.axiosInstance.post('/lexicon/profiles/derive', request);
    return response.data;
  }
}

// Create and export singleton instance
const apiClient = new ApiClient();
export default apiClient;
