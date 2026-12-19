import { getApiErrorInfo } from '../../utils/api-errors';

/**
 * What an administrator reads, in place of the decision, when the API refuses an approval or a
 * rejection; null for any other error (which gets the usual error toast).
 */
const REFUSALS: Record<string, string> = {
  STALE_REVIEW:
    'This app changed since you opened it. The review now shows its current state: look at it again before you decide.',
  NOT_PENDING:
    'No approval request is waiting for this app any more. The review now shows its current state.',
  INCOMPLETE_REQUEST:
    'The approval request is incomplete (contacts, pages or the API terms are missing). Reject it with a note that says what is missing.',
  LOOPBACK_REDIRECT:
    'A confidential app can be approved only with HTTPS redirect and post-logout URIs. Reject it with a note asking for HTTPS addresses.',
  JUSTIFICATION_MISSING:
    'Every scope you grant needs a justification in the request. Untick the scopes without one, or reject the request with a note.',
};

export function reviewRefusalMessage(error: unknown): string | null {
  const code = getApiErrorInfo(error)?.code;
  return (code && REFUSALS[code]) || null;
}

/** Refusals after which the review must be read again from the API. */
export function reviewIsOutdated(error: unknown): boolean {
  const code = getApiErrorInfo(error)?.code;
  return code === 'STALE_REVIEW' || code === 'NOT_PENDING';
}
