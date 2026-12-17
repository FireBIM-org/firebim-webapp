import { QueryClient } from '@tanstack/react-query';
import { describe, expect, it } from 'vitest';

import { getGetAdminAppsQueryKey, getGetAdminUsersQueryKey } from '@/api/generated/admin/admin';
import {
  getGetDeveloperAppsByAppIdQueryKey,
  getGetDeveloperAppsQueryKey,
  getGetDeveloperScopesQueryKey,
  getGetDeveloperServiceAccountsQueryKey,
} from '@/api/generated/developer/developer';

import { APP_QUERIES, REVIEW_QUERIES, SERVICE_ACCOUNT_QUERIES, reviewAppsParams } from './hooks';

describe('reviewAppsParams', () => {
  it('filters on a status, and sends no filter for all', () => {
    expect(reviewAppsParams('pending')).toEqual({ status: 'pending' });
    expect(reviewAppsParams('all')).toBeUndefined();
  });
});

describe('query filters', () => {
  function cachedUnder(filters: typeof APP_QUERIES): string[] {
    const client = new QueryClient();
    // Spread: the generated keys are typed with their data, which this test does not need.
    for (const key of [
      getGetDeveloperScopesQueryKey(),
      getGetDeveloperAppsQueryKey(),
      getGetDeveloperAppsByAppIdQueryKey('app-1'),
      getGetDeveloperServiceAccountsQueryKey(),
      getGetAdminAppsQueryKey(),
      getGetAdminAppsQueryKey({ status: 'pending' }),
      getGetAdminUsersQueryKey(),
    ]) {
      client.setQueryData([...key], {});
    }
    return client
      .getQueryCache()
      .findAll(filters)
      .map((query) => JSON.stringify(query.queryKey));
  }

  it('refresh the app list and every app page after a change to an app', () => {
    expect(cachedUnder(APP_QUERIES).sort()).toEqual([
      '["/developer/apps"]',
      '["/developer/apps/app-1"]',
    ]);
  });

  it('refresh the service accounts after a change to one', () => {
    expect(cachedUnder(SERVICE_ACCOUNT_QUERIES)).toEqual(['["/developer/service-accounts"]']);
  });

  it('refresh the approval queue for every status filter after a review', () => {
    expect(cachedUnder(REVIEW_QUERIES).sort()).toEqual([
      '["/admin/apps",{"status":"pending"}]',
      '["/admin/apps"]',
    ]);
  });
});
