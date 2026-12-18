import { AxiosError, type AxiosResponse, type InternalAxiosRequestConfig } from 'axios';
import { describe, expect, it } from 'vitest';

import { adminUsersParams, isNotFound, retryUnlessNotFound } from './hooks';

function apiError(status: number): AxiosError {
  const config = { headers: {} } as InternalAxiosRequestConfig;
  const response = { status, data: {}, config, headers: {} } as AxiosResponse;
  return new AxiosError(`status ${status}`, String(status), config, null, response);
}

describe('isNotFound', () => {
  it('matches only an API 404', () => {
    expect(isNotFound(apiError(404))).toBe(true);
    expect(isNotFound(apiError(500))).toBe(false);
    expect(isNotFound(new Error('404'))).toBe(false);
  });
});

describe('retryUnlessNotFound', () => {
  it('does not retry a 404 or a 401', () => {
    expect(retryUnlessNotFound(0, apiError(404))).toBe(false);
    expect(retryUnlessNotFound(0, apiError(401))).toBe(false);
  });

  it('follows the default policy for rate-limit, size and storage rejections', () => {
    expect(retryUnlessNotFound(0, apiError(429))).toBe(false);
    expect(retryUnlessNotFound(0, apiError(413))).toBe(false);
    expect(retryUnlessNotFound(0, apiError(507))).toBe(false);
  });

  it('retries other errors once', () => {
    expect(retryUnlessNotFound(0, apiError(500))).toBe(true);
    expect(retryUnlessNotFound(1, apiError(500))).toBe(false);
    expect(retryUnlessNotFound(0, new Error('network'))).toBe(true);
  });
});

describe('adminUsersParams', () => {
  it('trims the search and keeps the other parameters', () => {
    expect(
      adminUsersParams({ search: ' anna ', limit: 25, offset: 50, sort: 'username', order: 'asc' }),
    ).toEqual({ search: 'anna', limit: 25, offset: 50, sort: 'username', order: 'asc' });
  });

  it('drops a blank search', () => {
    expect(adminUsersParams({ search: '  ', limit: 10 })).toEqual({ limit: 10 });
  });
});
