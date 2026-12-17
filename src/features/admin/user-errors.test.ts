import { AxiosError, AxiosHeaders } from 'axios';
import { describe, expect, it } from 'vitest';

import { userActivationProblem } from './user-errors';

const answer = (status: number, code?: string) =>
  new AxiosError('refused', String(status), undefined, null, {
    status,
    statusText: String(status),
    data: code ? { code, detail: code } : { detail: 'x' },
    headers: {},
    config: { headers: new AxiosHeaders() },
  });

describe('userActivationProblem', () => {
  it('explains an administrator account', () => {
    expect(userActivationProblem(answer(409, 'ADMIN_ACCOUNT'), 'ada@firebim.test')).toBe(
      "ada@firebim.test is an administrator, and FireBIM may not change an administrator's sign-in account. A Keycloak realm administrator has to remove them from the administrators group in Keycloak's admin console first, or disable the account there.",
    );
  });

  it('explains an unreachable sign-in service', () => {
    for (const error of [
      answer(503, 'AUTH_SERVER_UNAVAILABLE'),
      answer(502, 'AUTH_SERVER_FORBIDDEN'),
    ]) {
      expect(userActivationProblem(error, 'x')).toBe(
        'FireBIM cannot change the sign-in account right now, so nothing was changed. Try again in a moment.',
      );
    }
  });

  it('leaves other errors to the usual toast', () => {
    expect(userActivationProblem(answer(400, 'CANNOT_DEACTIVATE_SELF'), 'x')).toBeNull();
    expect(userActivationProblem(new Error('Network Error'), 'x')).toBeNull();
  });
});
