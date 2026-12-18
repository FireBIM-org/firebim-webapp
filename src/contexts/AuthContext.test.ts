import { User } from 'oidc-client-ts';
import { describe, expect, it } from 'vitest';

import { authUserFromOidc, meQueryOptions } from './AuthContext';

describe('meQueryOptions', () => {
  it('keys the /users/me lookup by the subject', () => {
    // Another user signing in must not reuse the previous user's cached answer, and with it
    // their admin flag.
    expect(meQueryOptions('sub-a').queryKey).toEqual(['me', 'sub-a', 'user']);
    expect(meQueryOptions('sub-a').queryKey).not.toEqual(meQueryOptions('sub-b').queryKey);
  });

  it('asks again after a step-up, when the token carries the admin scope', () => {
    expect(meQueryOptions('sub-a', true).queryKey).toEqual(['me', 'sub-a', 'admin']);
  });
});

describe('authUserFromOidc', () => {
  it('maps the ID token claims', () => {
    const user = new User({
      access_token: 'a',
      token_type: 'DPoP',
      profile: {
        sub: 'kc-1',
        iss: 'i',
        aud: 'a',
        exp: 0,
        iat: 0,
        preferred_username: 'anna',
        email: 'anna@example.test',
      },
    });
    expect(authUserFromOidc(user)).toEqual({
      id: 'kc-1',
      username: 'anna',
      email: 'anna@example.test',
      is_active: true,
    });
    expect(authUserFromOidc(null)).toBeNull();
  });
});
