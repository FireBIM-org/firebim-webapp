import { isAxiosError } from 'axios';

import { errorBodyText, responseText } from '@/utils/api-client';

/** The message of an error for an HTTP error status, from the status and the response body as text. */
export type HttpErrorMessage = (status: number, body: string) => string;

/** The response body as text, or `HTTP <status>` when there is none (what getApiErrorInfo parses). */
const bodyOrStatus: HttpErrorMessage = (status, body) => errorBodyText(body, status);

/**
 * Waits for a generated API call and turns an HTTP error status into an `Error` whose message
 * `message` builds from the status and the response body, as the fetch-style calls this code was
 * written against did. Network errors and other failures are rethrown as they are.
 */
export async function withHttpErrorMessage<T>(
  request: Promise<T>,
  message: HttpErrorMessage = bodyOrStatus,
): Promise<T> {
  try {
    return await request;
  } catch (error) {
    if (isAxiosError(error) && error.response) {
      throw new Error(message(error.response.status, responseText(error.response.data)));
    }
    throw error;
  }
}
