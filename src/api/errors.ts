import { type AxiosError, type AxiosResponse, isAxiosError } from 'axios';

import { getApiErrorInfo } from '@/utils/api-errors';

/** A response body as text: a string as is, anything else as JSON, nothing as ''. */
export function responseText(data: unknown): string {
  if (typeof data === 'string') return data;
  if (data === undefined || data === null) return '';
  return JSON.stringify(data);
}

/** The response body as text, or `HTTP <status>` when there is none (what getApiErrorInfo parses). */
export function errorBodyText(data: unknown, status: number): string {
  return responseText(data) || `HTTP ${status}`;
}

/** The message of an error for an HTTP error status, from the status and the response body as text. */
export type HttpErrorMessage = (status: number, body: string) => string;

const bodyOrStatus: HttpErrorMessage = (status, body) => errorBodyText(body, status);

/**
 * An HTTP error status of an API call, with a message for people. It keeps what callers decide on:
 * the status, the API's error `code` and `detail`, the whole body (some errors carry more fields)
 * and Retry-After. `cause` is the axios error. getApiErrorInfo and isNonRetryableError read it like
 * the axios error itself.
 */
export class ApiRequestError extends Error {
  readonly status: number;
  /** The API's machine-readable `code` (ApiErrorCode), when the body has one. */
  readonly code: string | undefined;
  readonly detail: unknown;
  /** The response body as the API sent it. */
  readonly body: unknown;
  /** Seconds to wait before retrying, from the Retry-After header. */
  readonly retryAfterSeconds: number | undefined;
  readonly cause: AxiosError;

  constructor(message: string, cause: AxiosError & { response: AxiosResponse }) {
    super(message);
    this.name = 'ApiRequestError';
    this.cause = cause;
    this.status = cause.response.status;
    this.body = cause.response.data;
    const info = getApiErrorInfo(cause);
    this.code = info?.code;
    this.detail = info?.detail;
    this.retryAfterSeconds = info?.retryAfterSeconds;
  }
}

/** The HTTP status of a failed API call, or null for a network error, timeout or abort. */
export function httpStatus(error: unknown): number | null {
  if (error instanceof ApiRequestError) return error.status;
  return isAxiosError(error) && error.response ? error.response.status : null;
}

/**
 * For code that shows an API error's text: an error for an HTTP error status becomes an
 * ApiRequestError whose message `message` builds from the status and the body (by default the body
 * as text, or `HTTP <status>`). Network errors and other failures are returned as they are.
 */
export function httpErrorWithMessage(
  error: unknown,
  message: HttpErrorMessage = bodyOrStatus,
): unknown {
  if (isAxiosError(error) && error.response) {
    const { status, data } = error.response;
    return new ApiRequestError(
      message(status, responseText(data)),
      error as AxiosError & { response: AxiosResponse },
    );
  }
  return error;
}

/** Waits for a generated API call, turning an HTTP error status into httpErrorWithMessage's Error. */
export async function withHttpErrorMessage<T>(
  request: Promise<T>,
  message: HttpErrorMessage = bodyOrStatus,
): Promise<T> {
  try {
    return await request;
  } catch (error) {
    throw httpErrorWithMessage(error, message);
  }
}
