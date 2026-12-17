import { getApiErrorInfo } from '../../utils/api-errors';

/**
 * Why PATCH /admin/users/{id} (activate or deactivate) changed nothing, in plain words; null for
 * any other error, which gets the usual error toast. The API changes the Keycloak account first,
 * so on these answers neither account changed.
 */
export function userActivationProblem(error: unknown, username: string): string | null {
  const info = getApiErrorInfo(error);
  if (info?.code === 'ADMIN_ACCOUNT') {
    return `${username} is an administrator, and FireBIM may not change an administrator's sign-in account. A Keycloak realm administrator has to remove them from the administrators group in Keycloak's admin console first, or disable the account there.`;
  }
  if (info?.status === 502 || info?.status === 503) {
    return 'FireBIM cannot change the sign-in account right now, so nothing was changed. Try again in a moment.';
  }
  return null;
}
