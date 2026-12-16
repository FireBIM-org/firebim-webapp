import { describe, expect, it } from 'vitest';

import { meQueryOptions, shouldRetryMe } from './AuthContext';

describe('meQueryOptions', () => {
  it('keys the /users/me lookup by the session subject', () => {
    // Another user signing in (e.g. synced from another tab without a reload) must not reuse
    // the previous user's cached answer, and with it their admin flag.
    expect(meQueryOptions('sub-a').queryKey).toEqual(['me', 'sub-a']);
    expect(meQueryOptions('sub-a').queryKey).not.toEqual(meQueryOptions('sub-b').queryKey);
  });
});

describe('shouldRetryMe', () => {
  /**
   * Replays the states AuthProvider sees and counts the retries it starts, the way its effect
   * does. Each retry of a lookup that never succeeded goes back to pending, so `meFailed` turns
   * false and then true again; `session` is the session object at each step.
   */
  function retries(steps: { meFailed: boolean; session: object }[]): number {
    let retriedFor: unknown = null;
    let count = 0;
    for (const { meFailed, session } of steps) {
      if (shouldRetryMe(meFailed, session, retriedFor)) {
        retriedFor = session;
        count += 1;
      }
    }
    return count;
  }

  it('does not retry in a loop while the API keeps rejecting the lookup', () => {
    // Before, every failure started another request (~25/s until the rate limit sent 429).
    const session = {};
    const steps = Array.from({ length: 20 }, (_, i) => ({ meFailed: i % 2 === 1, session }));
    expect(retries(steps)).toBe(1);
  });

  it('retries once more each time next-auth fetches the session again', () => {
    const first = {};
    const refetched = {};
    expect(
      retries([
        { meFailed: true, session: first },
        { meFailed: false, session: first },
        { meFailed: true, session: first },
        { meFailed: true, session: refetched },
        { meFailed: false, session: refetched },
        { meFailed: true, session: refetched },
      ]),
    ).toBe(2);
  });

  it('does not retry a lookup that has not failed', () => {
    expect(shouldRetryMe(false, {}, null)).toBe(false);
  });
});
