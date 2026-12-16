import type { AxiosInstance } from 'axios';

import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query';

import type { components } from '../../types/api';

import apiClient from '../../utils/api-client';
import { getApiErrorInfo } from '../../utils/api-errors';

/**
 * A third-party app the signed-in user has given access to (GET /users/me/authorized-apps).
 * `unverified`: not reviewed by FireBIM (its consent screen showed the warning); `scopes`: what
 * the user agreed to, each with the words of the consent screen.
 */
export type AuthorizedApp = components['schemas']['AuthorizedApp'];

/**
 * The API's answer to an administrator who withdraws an app: the API may not change administrator
 * accounts, so they withdraw it themselves in Keycloak's account console.
 */
export const USE_ACCOUNT_CONSOLE = 'USE_ACCOUNT_CONSOLE';

export function needsAccountConsole(error: unknown): boolean {
  return getApiErrorInfo(error)?.code === USE_ACCOUNT_CONSOLE;
}

export const accountKeys = {
  authorizedApps: () => ['account', 'authorized-apps'] as const,
};

export function createAccountApi(http: AxiosInstance) {
  return {
    async listAuthorizedApps(): Promise<AuthorizedApp[]> {
      return (await http.get<AuthorizedApp[]>('/users/me/authorized-apps')).data;
    },
    /** Withdraws the user's consent: the app loses access and must ask again. */
    async withdraw(clientId: string): Promise<void> {
      await http.delete(`/users/me/authorized-apps/${encodeURIComponent(clientId)}`);
    },
  };
}

const accountApi = createAccountApi(apiClient.http);

export function useAuthorizedApps(enabled: boolean) {
  return useQuery({
    queryKey: accountKeys.authorizedApps(),
    queryFn: () => accountApi.listAuthorizedApps(),
    enabled,
  });
}

export function useWithdrawApp() {
  const queryClient = useQueryClient();
  return useMutation({
    mutationFn: (clientId: string) => accountApi.withdraw(clientId),
    // The page explains it instead.
    meta: { suppressErrorToast: needsAccountConsole },
    onSuccess: () => queryClient.invalidateQueries({ queryKey: accountKeys.authorizedApps() }),
  });
}
