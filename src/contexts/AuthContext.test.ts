import { describe, expect, it } from 'vitest';

import { meQueryOptions } from './AuthContext';

describe('meQueryOptions', () => {
  it('keys the /users/me lookup by the session subject', () => {
    // Another user signing in (e.g. synced from another tab without a reload) must not reuse
    // the previous user's cached answer, and with it their admin flag.
    expect(meQueryOptions('sub-a').queryKey).toEqual(['me', 'sub-a']);
    expect(meQueryOptions('sub-a').queryKey).not.toEqual(meQueryOptions('sub-b').queryKey);
  });
});
