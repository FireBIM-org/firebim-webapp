import { AxiosError, type AxiosResponse, type InternalAxiosRequestConfig } from 'axios';
import { describe, expect, it } from 'vitest';

import { httpStatus, withHttpErrorMessage } from './errors';

function httpError(status: number, data: unknown): AxiosError {
  const config = { headers: {} } as InternalAxiosRequestConfig;
  const response = { status, data, config, headers: {} } as AxiosResponse;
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
