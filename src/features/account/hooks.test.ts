import { AxiosError, AxiosHeaders, type AxiosResponse } from 'axios';
import { describe, expect, it } from 'vitest';

import { needsAccountConsole } from './hooks';

describe('needsAccountConsole', () => {
  const apiError = (status: number, data: unknown) =>
    new AxiosError('failed', String(status), undefined, null, {
      status,
      data,
      headers: new AxiosHeaders(),
    } as AxiosResponse);

  it('recognises the answer to an administrator, whose account the API may not change', () => {
    const error = apiError(403, {
      code: 'USE_ACCOUNT_CONSOLE',
      detail:
        'Withdraw it in your account console: https://auth.example/realms/firebim/account/applications',
    });
    expect(needsAccountConsole(error)).toBe(true);
  });

  it('leaves other failures to the error toast', () => {
    expect(needsAccountConsole(apiError(404, { code: 'NOT_FOUND', detail: 'x' }))).toBe(false);
    expect(needsAccountConsole(apiError(403, { code: 'FIRST_PARTY_ONLY', detail: 'x' }))).toBe(
      false,
    );
    expect(needsAccountConsole(new Error('Network Error'))).toBe(false);
  });
});
