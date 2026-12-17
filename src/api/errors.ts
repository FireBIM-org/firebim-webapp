import { isAxiosError } from 'axios';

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

/** The HTTP status of a failed generated call, or null for a network error, timeout or abort. */
export function httpStatus(error: unknown): number | null {
  return isAxiosError(error) && error.response ? error.response.status : null;
}

/**
 * For code that shows an API error's text: an error for an HTTP error status becomes an `Error`
 * whose message `message` builds from the status and the body (by default the body as text, or
 * `HTTP <status>`). Network errors and other failures are returned as they are.
 */
export function httpErrorWithMessage(
  error: unknown,
  message: HttpErrorMessage = bodyOrStatus,
): unknown {
  if (isAxiosError(error) && error.response) {
    return new Error(message(error.response.status, responseText(error.response.data)));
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
