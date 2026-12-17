import { useMutation, useQueryClient } from '@tanstack/react-query';

import {
  deleteUsersMeAuthorizedAppsByClientId,
  getGetUsersMeAuthorizedAppsQueryKey,
  useGetUsersMeAuthorizedApps,
} from '@/api/generated/authentication/authentication';

import { getApiErrorInfo } from '../../utils/api-errors';

/**
 * The API's answer to an administrator who withdraws an app: the API may not change administrator
 * accounts, so they withdraw it themselves in Keycloak's account console.
 */
export const USE_ACCOUNT_CONSOLE = 'USE_ACCOUNT_CONSOLE';

export function needsAccountConsole(error: unknown): boolean {
  return getApiErrorInfo(error)?.code === USE_ACCOUNT_CONSOLE;
}

/**
 * The third-party apps the signed-in user has given access to (GET /users/me/authorized-apps).
 * `unverified`: not reviewed by FireBIM (its consent screen showed the warning); `scopes`: what
 * the user agreed to, each with the words of the consent screen.
 */
export function useAuthorizedApps(enabled: boolean) {
  return useGetUsersMeAuthorizedApps({ query: { enabled } });
}

/** Withdraws the user's consent: the app loses access and must ask again. */
export function useWithdrawApp() {
  const queryClient = useQueryClient();
  return useMutation({
    mutationFn: (clientId: string) => deleteUsersMeAuthorizedAppsByClientId(clientId),
    // The page explains it instead.
    meta: { suppressErrorToast: needsAccountConsole },
    onSuccess: () =>
      queryClient.invalidateQueries({ queryKey: getGetUsersMeAuthorizedAppsQueryKey() }),
  });
}
