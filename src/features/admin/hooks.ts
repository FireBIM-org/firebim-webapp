import { keepPreviousData, useMutation, useQueryClient } from '@tanstack/react-query';
import { isAxiosError } from 'axios';

import type { GetAdminUsersParams } from '@/api/generated/api.schemas';

import {
  patchAdminUsersByUserId,
  postAdminStorageReconcile,
  useGetAdminOverview,
  useGetAdminStorage,
  useGetAdminSystem,
  useGetAdminUsers,
  useGetAdminUsersByUserId,
} from '@/api/generated/admin';
import { queriesUnder } from '@/api/query';

import { shouldRetryQuery } from '../../utils/api-errors';
import { userActivationProblem } from './user-errors';

// Admin numbers change slowly and every call costs the API a few aggregate queries.
const STALE_TIME = 30 * 1000;

/** Every admin query, refreshed after a change (lists, counts and a user's page). */
const ADMIN_QUERIES = queriesUnder('/admin/');

export function isNotFound(error: unknown): boolean {
  return isAxiosError(error) && error.response?.status === 404;
}

/** The app's default retry policy (shouldRetryQuery), but an unknown id is not retried either. */
export function retryUnlessNotFound(failureCount: number, error: unknown): boolean {
  if (isNotFound(error)) return false;
  return shouldRetryQuery(failureCount, error);
}

/** The query for GET /admin/users: a blank search is left out, so the API does not filter on ''. */
export function adminUsersParams(params: GetAdminUsersParams): GetAdminUsersParams {
  const { search, ...rest } = params;
  const trimmed = search?.trim();
  return trimmed ? { ...rest, search: trimmed } : rest;
}

/** Pass `enabled: !!user` from useRequireAdmin so nothing is fetched before admin is confirmed. */
export function useAdminOverview(enabled: boolean) {
  return useGetAdminOverview({ query: { staleTime: STALE_TIME, enabled } });
}

export function useAdminUsers(params: GetAdminUsersParams, enabled: boolean) {
  return useGetAdminUsers(adminUsersParams(params), {
    query: {
      staleTime: STALE_TIME,
      // Keep the current page on screen while the next page, sort or search loads.
      placeholderData: keepPreviousData,
      enabled,
    },
  });
}

export function useAdminUser(id: string | undefined, enabled: boolean) {
  return useGetAdminUsersByUserId(id ?? '', {
    query: {
      staleTime: STALE_TIME,
      enabled: enabled && !!id,
      // An unknown id stays unknown: no retry, and the page says so inline instead of a toast.
      retry: retryUnlessNotFound,
      meta: { suppressErrorToast: isNotFound },
    },
  });
}

export function useAdminStorage(top: number, enabled: boolean) {
  return useGetAdminStorage({ top }, { query: { staleTime: STALE_TIME, enabled } });
}

export function useAdminSystem(enabled: boolean) {
  return useGetAdminSystem({ query: { staleTime: STALE_TIME, enabled } });
}

/** PATCH /admin/users/{id}; refreshes every admin query (lists, counts and the user's page). */
export function useSetUserActive() {
  const queryClient = useQueryClient();
  return useMutation({
    mutationFn: ({ id, isActive }: { id: string; isActive: boolean }) =>
      patchAdminUsersByUserId(id, { is_active: isActive }),
    onSuccess: () => queryClient.invalidateQueries(ADMIN_QUERIES),
    // The user's page says these in its own words.
    meta: { suppressErrorToast: (error: unknown) => !!userActivationProblem(error, '') },
  });
}

/** POST /admin/storage/reconcile; refreshes every admin query that shows storage numbers. */
export function useReconcileStorage() {
  const queryClient = useQueryClient();
  return useMutation({
    mutationFn: () => postAdminStorageReconcile(),
    onSuccess: () => queryClient.invalidateQueries(ADMIN_QUERIES),
  });
}
