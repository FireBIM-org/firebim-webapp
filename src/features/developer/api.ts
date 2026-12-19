import type { AxiosInstance } from 'axios';

import type {
  App,
  AppCreate,
  AppCreated,
  AppStatus,
  AppUpdate,
  ClientSecret,
  ApprovalRequest,
  ApproveRequest,
  Jwks,
  Organization,
  RejectRequest,
  Scope,
  ServiceAccount,
  ServiceAccountCreate,
  ServiceAccountCreated,
} from './types';

import apiClient from '../../utils/api-client';

/** React Query keys. Everything lives under ['developer'] or ['app-review']. */
export const developerKeys = {
  all: ['developer'] as const,
  scopes: () => ['developer', 'scopes'] as const,
  organizations: () => ['developer', 'organizations'] as const,
  apps: () => ['developer', 'apps'] as const,
  app: (id: string) => ['developer', 'apps', id] as const,
  serviceAccounts: () => ['developer', 'service-accounts'] as const,
};

export const appReviewKeys = {
  all: ['app-review'] as const,
  apps: (status: AppStatus | 'all') => ['app-review', 'apps', status] as const,
};

const id = (value: string) => encodeURIComponent(value);

/** The developer programme: own apps and service accounts (GET/POST/PATCH/DELETE /developer/*). */
export function createDeveloperApi(http: AxiosInstance) {
  return {
    async listScopes(): Promise<Scope[]> {
      return (await http.get<Scope[]>('/developer/scopes')).data;
    },
    async listOrganizations(): Promise<Organization[]> {
      return (await http.get<Organization[]>('/developer/organizations')).data;
    },

    async listApps(): Promise<App[]> {
      return (await http.get<App[]>('/developer/apps')).data;
    },
    async getApp(appId: string): Promise<App> {
      return (await http.get<App>(`/developer/apps/${id(appId)}`)).data;
    },
    async createApp(body: AppCreate): Promise<AppCreated> {
      return (await http.post<AppCreated>('/developer/apps', body)).data;
    },
    async updateApp(appId: string, body: AppUpdate): Promise<App> {
      return (await http.patch<App>(`/developer/apps/${id(appId)}`, body)).data;
    },
    async deleteApp(appId: string): Promise<void> {
      await http.delete(`/developer/apps/${id(appId)}`);
    },
    async requestApproval(appId: string, body: ApprovalRequest): Promise<App> {
      return (await http.post<App>(`/developer/apps/${id(appId)}/approval-request`, body)).data;
    },
    /** Confidential apps only; a public app has no secret (409 PUBLIC_CLIENT). */
    async rotateAppSecret(appId: string): Promise<ClientSecret> {
      return (await http.post<ClientSecret>(`/developer/apps/${id(appId)}/secret`)).data;
    },

    async listServiceAccounts(): Promise<ServiceAccount[]> {
      return (await http.get<ServiceAccount[]>('/developer/service-accounts')).data;
    },
    async createServiceAccount(body: ServiceAccountCreate): Promise<ServiceAccountCreated> {
      return (await http.post<ServiceAccountCreated>('/developer/service-accounts', body)).data;
    },
    async replaceKeys(saId: string, jwks: Jwks): Promise<ServiceAccount> {
      return (
        await http.post<ServiceAccount>(`/developer/service-accounts/${id(saId)}/keys`, { jwks })
      ).data;
    },
    async rotateSecret(saId: string): Promise<ClientSecret> {
      return (await http.post<ClientSecret>(`/developer/service-accounts/${id(saId)}/secret`)).data;
    },
    async deleteServiceAccount(saId: string): Promise<void> {
      await http.delete(`/developer/service-accounts/${id(saId)}`);
    },
  };
}

/** The administrators' approval queue (/admin/apps, /admin/service-accounts). */
export function createAppReviewApi(http: AxiosInstance) {
  return {
    async listApps(status: AppStatus | 'all'): Promise<App[]> {
      const params = status === 'all' ? undefined : { status };
      return (await http.get<App[]>('/admin/apps', { params })).data;
    },
    async approve(appId: string, body: ApproveRequest): Promise<App> {
      return (await http.post<App>(`/admin/apps/${id(appId)}/approve`, body)).data;
    },
    async reject(appId: string, body: RejectRequest): Promise<App> {
      return (await http.post<App>(`/admin/apps/${id(appId)}/reject`, body)).data;
    },
    async suspend(appId: string, note?: string): Promise<App> {
      const body = note ? { note } : {};
      return (await http.post<App>(`/admin/apps/${id(appId)}/suspend`, body)).data;
    },
    async unsuspend(appId: string): Promise<App> {
      return (await http.post<App>(`/admin/apps/${id(appId)}/unsuspend`)).data;
    },
    async suspendServiceAccount(saId: string): Promise<ServiceAccount> {
      return (await http.post<ServiceAccount>(`/admin/service-accounts/${id(saId)}/suspend`)).data;
    },
    async unsuspendServiceAccount(saId: string): Promise<ServiceAccount> {
      return (await http.post<ServiceAccount>(`/admin/service-accounts/${id(saId)}/unsuspend`))
        .data;
    },
  };
}

export type DeveloperApi = ReturnType<typeof createDeveloperApi>;
export type AppReviewApi = ReturnType<typeof createAppReviewApi>;

export const developerApi: DeveloperApi = createDeveloperApi(apiClient.http);
export const appReviewApi: AppReviewApi = createAppReviewApi(apiClient.http);
