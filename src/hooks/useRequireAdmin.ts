import { useRouter } from 'next/router';
import { useEffect } from 'react';

import { useAuth, type AuthUser } from '../contexts/AuthContext';
import { adminAccess } from '../features/admin/access';
import { useRequireAuth } from './useRequireAuth';

/**
 * Guard for admin pages. Unauthenticated users go to /login (via useRequireAuth), signed-in
 * non-admins to /dashboard, and admins without an admin session (admin scope and second factor)
 * to the step-up sign-in, which returns to this page. `user` stays null until the user is known
 * to be an admin with an admin session, so pages that render only when `user` is set never show
 * admin data to anyone else.
 */
export function useRequireAdmin(): { user: AuthUser | null; isLoading: boolean } {
  const { user, isLoading } = useRequireAuth();
  const { isAdmin, isAdminLoading, adminSession, stepUp } = useAuth();
  const router = useRouter();
  const access = adminAccess({
    sessionLoading: isLoading,
    adminLoading: isAdminLoading,
    signedIn: !!user,
    isAdmin,
    adminSession,
  });

  useEffect(() => {
    if (access === 'forbidden') {
      router.replace('/dashboard');
    } else if (access === 'step-up') {
      void stepUp(router.asPath);
    }
  }, [access, router, stepUp]);

  return { user: access === 'allowed' ? user : null, isLoading: access === 'loading' };
}
