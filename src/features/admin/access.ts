/**
 * What an admin page should do for the current auth state:
 * - `loading`: the session or the GET /users/me admin flags are still unknown; render nothing sensitive.
 * - `login`: not signed in (useRequireAuth redirects to /login).
 * - `forbidden`: signed in but not an admin; redirect to /dashboard.
 * - `step-up`: an admin whose current token does not pass the API's admin check (no admin scope
 *   or no second factor); start the step-up sign-in.
 * - `allowed`: render the page.
 *
 * The flags only steer the UI; the API enforces admin on every /admin route.
 */
export type AdminAccess = 'loading' | 'login' | 'forbidden' | 'step-up' | 'allowed';

export function adminAccess(state: {
  sessionLoading: boolean;
  adminLoading: boolean;
  signedIn: boolean;
  isAdmin: boolean;
  /** GET /users/me `admin_session`; true when the API does not report it. */
  adminSession?: boolean;
}): AdminAccess {
  if (state.sessionLoading) return 'loading';
  if (!state.signedIn) return 'login';
  if (state.adminLoading) return 'loading';
  if (!state.isAdmin) return 'forbidden';
  return state.adminSession === false ? 'step-up' : 'allowed';
}
