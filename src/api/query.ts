import type { Query } from '@tanstack/react-query';

/**
 * Query filters matching every cached query of the generated hooks under an API path. The
 * generated query keys start with the request path (`['/admin/users', params]`), so
 * `queryClient.invalidateQueries(queriesUnder('/admin/'))` refreshes everything under /admin/.
 */
export function queriesUnder(pathPrefix: string): { predicate: (query: Query) => boolean } {
  return {
    predicate: (query) => {
      const path = query.queryKey[0];
      return typeof path === 'string' && path.startsWith(pathPrefix);
    },
  };
}
