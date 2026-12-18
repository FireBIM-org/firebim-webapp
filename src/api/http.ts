import type { AxiosError, AxiosRequestConfig } from 'axios';

import apiClient from '../utils/api-client';

/**
 * The HTTP function every generated API call uses (orval's mutator). It sends the request through
 * the shared axios instance, so generated calls get the same access token, DPoP proof, refresh on
 * a 401 and sign-in handling as the rest of the app. `options` are per-call axios options, such as
 * `skipAuthRedirect` or a different `baseURL`.
 */
export async function apiRequest<T>(
  config: AxiosRequestConfig,
  options?: AxiosRequestConfig,
): Promise<T> {
  const response = await apiClient.http.request<T>({ ...config, ...options });
  return response.data;
}

/** The error type of generated calls and hooks. */
export type ErrorType<Error> = AxiosError<Error>;

/** The request body type of generated calls. */
export type BodyType<Body> = Body;
