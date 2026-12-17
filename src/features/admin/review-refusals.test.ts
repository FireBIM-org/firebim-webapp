import { AxiosError, AxiosHeaders } from 'axios';
import { describe, expect, it } from 'vitest';

import { reviewIsOutdated, reviewRefusalMessage } from './review-refusals';

const refused = (status: number, code: string) =>
  new AxiosError('refused', String(status), undefined, null, {
    status,
    statusText: String(status),
    data: { code, detail: code },
    headers: {},
    config: { headers: new AxiosHeaders() },
  });

describe('review refusals', () => {
  it('explains the approval refusals and leaves other errors to the toast', () => {
    for (const code of [
      'STALE_REVIEW',
      'NOT_PENDING',
      'INCOMPLETE_REQUEST',
      'LOOPBACK_REDIRECT',
      'JUSTIFICATION_MISSING',
    ]) {
      expect(reviewRefusalMessage(refused(409, code))).toBeTruthy();
    }
    expect(reviewRefusalMessage(refused(409, 'CONFLICT'))).toBeNull();
    expect(reviewRefusalMessage(new Error('Network Error'))).toBeNull();
  });

  it('reads the review again only when it is out of date', () => {
    expect(reviewIsOutdated(refused(409, 'STALE_REVIEW'))).toBe(true);
    expect(reviewIsOutdated(refused(409, 'NOT_PENDING'))).toBe(true);
    expect(reviewIsOutdated(refused(422, 'JUSTIFICATION_MISSING'))).toBe(false);
  });
});
