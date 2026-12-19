import { AxiosError, type AxiosResponse, type InternalAxiosRequestConfig } from 'axios';
import { describe, expect, it } from 'vitest';

import { getApiErrorInfo, isNonRetryableError } from '@/utils/api-errors';

import { ApiRequestError, errorBodyText, httpStatus, withHttpErrorMessage } from './errors';

function httpError(
  status: number,
  data: unknown,
  headers: Record<string, string> = {},
): AxiosError {
  const config = { headers: {} } as InternalAxiosRequestConfig;
  const response = { status, data, config, headers } as AxiosResponse;
  return new AxiosError(`status ${status}`, String(status), config, null, response);
}

describe('withHttpErrorMessage', () => {
  it('passes the result through', async () => {
    await expect(withHttpErrorMessage(Promise.resolve(1))).resolves.toBe(1);
  });

  it('turns an HTTP error into an Error with the body, or the status when there is none', async () => {
    await expect(
      withHttpErrorMessage(Promise.reject(httpError(400, { detail: 'bad' }))),
    ).rejects.toThrow('{"detail":"bad"}');
    await expect(withHttpErrorMessage(Promise.reject(httpError(502, '')))).rejects.toThrow(
      'HTTP 502',
    );
  });

  it('builds the message with the given function', async () => {
    await expect(
      withHttpErrorMessage(
        Promise.reject(httpError(404, 'gone')),
        (status, body) => `${status}: ${body}`,
      ),
    ).rejects.toThrow('404: gone');
  });

  it('keeps the status, code, detail, body and Retry-After of the API error', async () => {
    const body = { detail: 'Slow down', code: 'RATE_LIMITED', extra: 1 };
    const error = await withHttpErrorMessage(
      Promise.reject(httpError(429, body, { 'retry-after': '7' })),
      (status) => `Rules failed: ${status}`,
    ).catch((caught: unknown) => caught);

    expect(error).toBeInstanceOf(ApiRequestError);
    expect(error).toBeInstanceOf(Error);
    const apiError = error as ApiRequestError;
    expect(apiError.message).toBe('Rules failed: 429');
    expect(apiError.status).toBe(429);
    expect(apiError.code).toBe('RATE_LIMITED');
    expect(apiError.detail).toBe('Slow down');
    expect(apiError.body).toEqual(body);
    expect(apiError.retryAfterSeconds).toBe(7);
    expect(httpStatus(apiError)).toBe(429);
  });

  it('is read like the axios error by getApiErrorInfo and isNonRetryableError', async () => {
    const error = await withHttpErrorMessage(
      Promise.reject(httpError(507, { detail: 'full', code: 'USER_QUOTA_EXCEEDED' })),
      () => 'custom message without the body',
    ).catch((caught: unknown) => caught);

    expect(getApiErrorInfo(error)).toEqual({
      status: 507,
      code: 'USER_QUOTA_EXCEEDED',
      detail: 'full',
      retryAfterSeconds: undefined,
    });
    expect(isNonRetryableError(error)).toBe(true);
  });

  it("keeps a validation error's detail list", async () => {
    const detail = [{ loc: ['body', 'name'], msg: 'Field required', type: 'missing' }];
    const error = (await withHttpErrorMessage(Promise.reject(httpError(422, { detail }))).catch(
      (caught: unknown) => caught,
    )) as ApiRequestError;
    expect(error.status).toBe(422);
    expect(error.code).toBeUndefined();
    expect(error.detail).toEqual(detail);
  });

  it('rethrows network errors unchanged', async () => {
    const network = new AxiosError('Network Error');
    await expect(withHttpErrorMessage(Promise.reject(network))).rejects.toBe(network);
  });
});

describe('httpStatus', () => {
  it('is the status of an HTTP error and null otherwise', () => {
    expect(httpStatus(httpError(429, ''))).toBe(429);
    expect(httpStatus(new AxiosError('Network Error'))).toBeNull();
    expect(httpStatus(new Error('x'))).toBeNull();
  });
});

describe('errorBodyText', () => {
  it('falls back to the status', () => {
    expect(errorBodyText('', 502)).toBe('HTTP 502');
    expect(errorBodyText(undefined, 500)).toBe('HTTP 500');
    expect(errorBodyText('boom', 500)).toBe('boom');
  });
});
