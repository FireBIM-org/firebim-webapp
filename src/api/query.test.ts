import { QueryClient } from '@tanstack/react-query';
import { describe, expect, it } from 'vitest';

import { getGetAdminOverviewQueryKey, getGetAdminUsersQueryKey } from './generated/admin/admin';
import { getGetIfcModelsQueryKey } from './generated/ifc-models/ifc-models';
import { queriesUnder } from './query';

describe('queriesUnder', () => {
  it('matches the generated queries under a path and nothing else', () => {
    const client = new QueryClient();
    // Spread: the generated keys are typed with their data, which this test does not need.
    client.setQueryData([...getGetAdminOverviewQueryKey()], {});
    client.setQueryData([...getGetAdminUsersQueryKey({ limit: 25 })], {});
    client.setQueryData([...getGetIfcModelsQueryKey()], []);
    client.setQueryData(['not-a-path'], {});

    const matched = client
      .getQueryCache()
      .findAll(queriesUnder('/admin/'))
      .map((query) => query.queryKey[0]);
    expect(matched.sort()).toEqual(['/admin/overview', '/admin/users']);
  });
});
