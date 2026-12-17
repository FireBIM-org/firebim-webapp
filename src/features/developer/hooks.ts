import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query';

import type {
  AppStatus,
  AppUpdate,
  ApprovalRequest,
  ApproveRequest,
  Jwks,
  RejectRequest,
} from './types';

import { reviewRefusalMessage } from '../admin/review-refusals';
import { appReviewApi, appReviewKeys, developerApi, developerKeys } from './api';

// Scopes and organizations change rarely.
const STATIC_STALE = 5 * 60 * 1000;

export function useScopes(enabled: boolean) {
  return useQuery({
    queryKey: developerKeys.scopes(),
    queryFn: () => developerApi.listScopes(),
    staleTime: STATIC_STALE,
    enabled,
  });
}

/** The organizations the user belongs to; only those where they are an admin can own clients. */
export function useOrganizations(enabled: boolean) {
  return useQuery({
    queryKey: developerKeys.organizations(),
    queryFn: () => developerApi.listOrganizations(),
    staleTime: STATIC_STALE,
    enabled,
  });
}

export function useApps(enabled: boolean) {
  return useQuery({
    queryKey: developerKeys.apps(),
    queryFn: () => developerApi.listApps(),
    enabled,
  });
}

export function useApp(appId: string | undefined, enabled: boolean) {
  return useQuery({
    queryKey: developerKeys.app(appId ?? ''),
    queryFn: () => developerApi.getApp(appId as string),
    enabled: enabled && !!appId,
  });
}

export function useCreateApp() {
  const queryClient = useQueryClient();
  return useMutation({
    mutationFn: developerApi.createApp,
    onSuccess: () => queryClient.invalidateQueries({ queryKey: developerKeys.apps() }),
  });
}

export function useUpdateApp(appId: string) {
  const queryClient = useQueryClient();
  return useMutation({
    mutationFn: (body: AppUpdate) => developerApi.updateApp(appId, body),
    onSuccess: (app) => {
      queryClient.setQueryData(developerKeys.app(appId), app);
      return queryClient.invalidateQueries({ queryKey: developerKeys.apps() });
    },
  });
}

export function useDeleteApp() {
  const queryClient = useQueryClient();
  return useMutation({
    mutationFn: (appId: string) => developerApi.deleteApp(appId),
    onSuccess: () => queryClient.invalidateQueries({ queryKey: developerKeys.apps() }),
  });
}

export function useRequestApproval(appId: string) {
  const queryClient = useQueryClient();
  return useMutation({
    mutationFn: (body: ApprovalRequest) => developerApi.requestApproval(appId, body),
    onSuccess: (app) => {
      queryClient.setQueryData(developerKeys.app(appId), app);
      return queryClient.invalidateQueries({ queryKey: developerKeys.apps() });
    },
  });
}

export function useRotateAppSecret(appId: string) {
  return useMutation({ mutationFn: () => developerApi.rotateAppSecret(appId) });
}

export function useServiceAccounts(enabled: boolean) {
  return useQuery({
    queryKey: developerKeys.serviceAccounts(),
    queryFn: () => developerApi.listServiceAccounts(),
    enabled,
  });
}

function useServiceAccountMutation<TArgs, TResult>(fn: (args: TArgs) => Promise<TResult>) {
  const queryClient = useQueryClient();
  return useMutation({
    mutationFn: fn,
    onSuccess: () => queryClient.invalidateQueries({ queryKey: developerKeys.serviceAccounts() }),
  });
}

export const useCreateServiceAccount = () =>
  useServiceAccountMutation(developerApi.createServiceAccount);
export const useRotateSecret = () =>
  useServiceAccountMutation((saId: string) => developerApi.rotateSecret(saId));
export const useReplaceKeys = () =>
  useServiceAccountMutation(({ saId, jwks }: { saId: string; jwks: Jwks }) =>
    developerApi.replaceKeys(saId, jwks),
  );
export const useDeleteServiceAccount = () =>
  useServiceAccountMutation((saId: string) => developerApi.deleteServiceAccount(saId));

// --- Approval queue (admins) ---

export function useReviewApps(status: AppStatus | 'all', enabled: boolean) {
  return useQuery({
    queryKey: appReviewKeys.apps(status),
    queryFn: () => appReviewApi.listApps(status),
    enabled,
  });
}

/** The queue is read again after every decision, also a refused one (it may be out of date). */
function useReviewMutation<TArgs, TResult>(
  fn: (args: TArgs) => Promise<TResult>,
  meta?: { suppressErrorToast: (error: unknown) => boolean },
) {
  const queryClient = useQueryClient();
  return useMutation({
    mutationFn: fn,
    onSettled: () => queryClient.invalidateQueries({ queryKey: appReviewKeys.all }),
    meta,
  });
}

/** The review explains these refusals in place, so they get no toast. */
const explainedInPlace = { suppressErrorToast: (error: unknown) => !!reviewRefusalMessage(error) };

export const useApproveApp = () =>
  useReviewMutation(
    ({ appId, body }: { appId: string; body: ApproveRequest }) => appReviewApi.approve(appId, body),
    explainedInPlace,
  );
export const useRejectApp = () =>
  useReviewMutation(
    ({ appId, body }: { appId: string; body: RejectRequest }) => appReviewApi.reject(appId, body),
    explainedInPlace,
  );
export const useSuspendApp = () =>
  useReviewMutation(({ appId, note }: { appId: string; note?: string }) =>
    appReviewApi.suspend(appId, note),
  );
export const useUnsuspendApp = () =>
  useReviewMutation((appId: string) => appReviewApi.unsuspend(appId));
export const useSetServiceAccountSuspended = () =>
  useReviewMutation(({ saId, suspended }: { saId: string; suspended: boolean }) =>
    suspended
      ? appReviewApi.suspendServiceAccount(saId)
      : appReviewApi.unsuspendServiceAccount(saId),
  );
