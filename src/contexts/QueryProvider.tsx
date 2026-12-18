import { QueryClient, QueryClientProvider, QueryCache, MutationCache } from '@tanstack/react-query';
import React, { ReactNode } from 'react';
import { toast } from 'react-toastify';

import { getApiErrorMessage, getErrorToastId, shouldRetryQuery } from '../utils/api-errors';
import { isErrorToastSuppressed } from '../utils/query-meta';

function showErrorToast(error: unknown) {
  const message = getApiErrorMessage(error);
  // toastId dedupes identical errors, e.g. a burst of 429s from parallel queries
  if (message) toast.error(message, { toastId: getErrorToastId(error, message) });
}

// Create a client
const queryClient = new QueryClient({
  queryCache: new QueryCache({
    onError: (error, query) => {
      // Background queries (e.g. ['me']) opt out of the toast with meta.suppressErrorToast.
      if (isErrorToastSuppressed(error, query.meta)) return;
      showErrorToast(error);
    },
  }),
  mutationCache: new MutationCache({
    onError: (error, _variables, _context, mutation) => {
      if (isErrorToastSuppressed(error, mutation.meta)) return;
      showErrorToast(error);
    },
  }),
  defaultOptions: {
    queries: {
      refetchOnWindowFocus: false,
      // Don't retry 401s (re-login is triggered immediately by the interceptor), nor
      // rate-limit / size / storage rejections, which would fail again the same way.
      retry: shouldRetryQuery,
    },
  },
});

interface QueryProviderProps {
  children: ReactNode;
}

export const QueryProvider: React.FC<QueryProviderProps> = ({ children }) => {
  return <QueryClientProvider client={queryClient}>{children}</QueryClientProvider>;
};
