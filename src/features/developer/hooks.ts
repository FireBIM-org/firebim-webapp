import { useMutation, useQueryClient } from '@tanstack/react-query';

import type {
  AppApproval,
  AppCreate,
  AppStatus,
  AppUpdate,
  ApprovalRequest,
  GetAdminAppsParams,
  Jwks,
  ServiceAccountCreate,
} from '@/api/generated/model';

import {
  postAdminAppsByAppIdApprove,
  postAdminAppsByAppIdReject,
  postAdminAppsByAppIdSuspend,
  postAdminAppsByAppIdUnsuspend,
  postAdminServiceAccountsBySaIdSuspend,
  postAdminServiceAccountsBySaIdUnsuspend,
  useGetAdminApps,
} from '@/api/generated/admin/admin';
import {
  deleteDeveloperAppsByAppId,
  deleteDeveloperServiceAccountsBySaId,
  getGetDeveloperAppsByAppIdQueryKey,
  patchDeveloperAppsByAppId,
  postDeveloperApps,
  postDeveloperAppsByAppIdApprovalRequest,
  postDeveloperAppsByAppIdSecret,
  postDeveloperServiceAccounts,
  postDeveloperServiceAccountsBySaIdKeys,
  postDeveloperServiceAccountsBySaIdSecret,
  useGetDeveloperApps,
  useGetDeveloperAppsByAppId,
  useGetDeveloperOrganizations,
  useGetDeveloperScopes,
  useGetDeveloperServiceAccounts,
} from '@/api/generated/developer/developer';
import { queriesUnder } from '@/api/query';

// Scopes and organizations change rarely.
const STATIC_STALE = 5 * 60 * 1000;

/** The list of the user's apps and each app's page, refreshed after a change to an app. */
export const APP_QUERIES = queriesUnder('/developer/apps');
export const SERVICE_ACCOUNT_QUERIES = queriesUnder('/developer/service-accounts');
/** The approval queue, for every status filter. */
export const REVIEW_QUERIES = queriesUnder('/admin/apps');

/** The query for GET /admin/apps: `all` sends no status filter. */
export function reviewAppsParams(status: AppStatus | 'all'): GetAdminAppsParams | undefined {
  return status === 'all' ? undefined : { status };
}

export function useScopes(enabled: boolean) {
  return useGetDeveloperScopes({ query: { staleTime: STATIC_STALE, enabled } });
}

/** The organizations the user belongs to; only those where they are an admin can own clients. */
export function useOrganizations(enabled: boolean) {
  return useGetDeveloperOrganizations({ query: { staleTime: STATIC_STALE, enabled } });
}

export function useApps(enabled: boolean) {
  return useGetDeveloperApps({ query: { enabled } });
}

export function useApp(appId: string | undefined, enabled: boolean) {
  return useGetDeveloperAppsByAppId(appId ?? '', { query: { enabled: enabled && !!appId } });
}

export function useCreateApp() {
  const queryClient = useQueryClient();
  return useMutation({
    mutationFn: (body: AppCreate) => postDeveloperApps(body),
    onSuccess: () => queryClient.invalidateQueries(APP_QUERIES),
  });
}

export function useUpdateApp(appId: string) {
  const queryClient = useQueryClient();
  return useMutation({
    mutationFn: (body: AppUpdate) => patchDeveloperAppsByAppId(appId, body),
    onSuccess: (app) => {
      queryClient.setQueryData(getGetDeveloperAppsByAppIdQueryKey(appId), app);
      return queryClient.invalidateQueries(APP_QUERIES);
    },
  });
}

export function useDeleteApp() {
  const queryClient = useQueryClient();
  return useMutation({
    mutationFn: (appId: string) => deleteDeveloperAppsByAppId(appId),
    onSuccess: () => queryClient.invalidateQueries(APP_QUERIES),
  });
}

export function useRequestApproval(appId: string) {
  const queryClient = useQueryClient();
  return useMutation({
    mutationFn: (body: ApprovalRequest) => postDeveloperAppsByAppIdApprovalRequest(appId, body),
    onSuccess: (app) => {
      queryClient.setQueryData(getGetDeveloperAppsByAppIdQueryKey(appId), app);
      return queryClient.invalidateQueries(APP_QUERIES);
    },
  });
}

/** Confidential apps only; a public app has no secret (409 PUBLIC_CLIENT). */
export function useRotateAppSecret(appId: string) {
  return useMutation({ mutationFn: () => postDeveloperAppsByAppIdSecret(appId) });
}

export function useServiceAccounts(enabled: boolean) {
  return useGetDeveloperServiceAccounts({ query: { enabled } });
}

function useServiceAccountMutation<TArgs, TResult>(fn: (args: TArgs) => Promise<TResult>) {
  const queryClient = useQueryClient();
  return useMutation({
    mutationFn: fn,
    onSuccess: () => queryClient.invalidateQueries(SERVICE_ACCOUNT_QUERIES),
  });
}

export const useCreateServiceAccount = () =>
  useServiceAccountMutation((body: ServiceAccountCreate) => postDeveloperServiceAccounts(body));
/** A new client secret, shown once; the old one stops working at once. */
export const useRotateSecret = () =>
  useServiceAccountMutation((saId: string) => postDeveloperServiceAccountsBySaIdSecret(saId));
export const useReplaceKeys = () =>
  useServiceAccountMutation(({ saId, jwks }: { saId: string; jwks: Jwks }) =>
    postDeveloperServiceAccountsBySaIdKeys(saId, { jwks }),
  );
export const useDeleteServiceAccount = () =>
  useServiceAccountMutation((saId: string) => deleteDeveloperServiceAccountsBySaId(saId));

// --- Approval queue (admins) ---

export function useReviewApps(status: AppStatus | 'all', enabled: boolean) {
  return useGetAdminApps(reviewAppsParams(status), { query: { enabled } });
}

function useReviewMutation<TArgs, TResult>(fn: (args: TArgs) => Promise<TResult>) {
  const queryClient = useQueryClient();
  return useMutation({
    mutationFn: fn,
    onSuccess: () => queryClient.invalidateQueries(REVIEW_QUERIES),
  });
}

export const useApproveApp = () =>
  useReviewMutation(({ appId, body }: { appId: string; body: AppApproval }) =>
    postAdminAppsByAppIdApprove(appId, body),
  );
export const useRejectApp = () =>
  useReviewMutation(({ appId, note }: { appId: string; note: string }) =>
    postAdminAppsByAppIdReject(appId, { note }),
  );
export const useSuspendApp = () =>
  useReviewMutation(({ appId, note }: { appId: string; note?: string }) =>
    postAdminAppsByAppIdSuspend(appId, note ? { note } : {}),
  );
export const useUnsuspendApp = () =>
  useReviewMutation((appId: string) => postAdminAppsByAppIdUnsuspend(appId));
export const useSetServiceAccountSuspended = () =>
  useReviewMutation(({ saId, suspended }: { saId: string; suspended: boolean }) =>
    suspended
      ? postAdminServiceAccountsBySaIdSuspend(saId)
      : postAdminServiceAccountsBySaIdUnsuspend(saId),
  );
