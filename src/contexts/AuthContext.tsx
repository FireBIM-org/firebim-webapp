import { queryOptions, useQuery } from '@tanstack/react-query';
import { useSession, signIn, signOut } from 'next-auth/react';
import React, { createContext, useContext, useMemo, useEffect, useRef, ReactNode } from 'react';

import apiClient from '../utils/api-client';

export interface AuthUser {
  id: string;
  username: string;
  email: string;
  is_active: boolean;
}

interface AuthContextType {
  user: AuthUser | null;
  isLoading: boolean;
  /**
   * From GET /users/me (`is_admin`); false until that answer arrives and when it fails. Cosmetic
   * only: the API enforces admin. Kept out of `user` so that `user` stays the same object when the
   * answer arrives, and effects keyed on `user` do not run again.
   */
  isAdmin: boolean;
  /** True while a signed-in user's GET /users/me is still in flight, i.e. `isAdmin` is not known yet. */
  isAdminLoading: boolean;
  login: (callbackUrl?: string) => Promise<void>;
  logout: () => void;
}

/**
 * GET /users/me, shared by every component that needs the API's view of the signed-in user.
 * Keyed by the session subject, so another user signing in (e.g. in another tab, which
 * next-auth syncs without a reload) gets a fresh lookup instead of the previous user's answer.
 */
export const meQueryOptions = (subject: string) =>
  queryOptions({
    queryKey: ['me', subject],
    // A background lookup: on any failure (a 401 included) the user is simply treated as a
    // non-admin, without an error toast or a re-login redirect. Session expiry is handled by
    // next-auth's refresh error below and by the pages' own API calls.
    queryFn: () => apiClient.getCurrentUser({ skipAuthRedirect: true }),
    staleTime: 5 * 60 * 1000,
    meta: { suppressErrorToast: true },
  });

/**
 * Whether to retry a failed GET /users/me: at most once for each session object next-auth hands
 * out (it makes a new one each time it fetches the session). Not on every failure: refetching a
 * query that never succeeded puts it back to pending, so `meFailed` turns false and then true
 * again on each failed attempt, and retrying on that sent the request in a loop (until the rate
 * limit answered 429) whenever the API kept rejecting it, e.g. with an expired session.
 */
export function shouldRetryMe(meFailed: boolean, session: unknown, retriedFor: unknown): boolean {
  return meFailed && session !== retriedFor;
}

const AuthContext = createContext<AuthContextType | undefined>(undefined);

export const AuthProvider: React.FC<{ children: ReactNode }> = ({ children }) => {
  const { data: session, status } = useSession();
  const isSigningIn = useRef(false);
  const isAuthenticated = status === 'authenticated' && !!session?.user && !session.error;

  const {
    data: me,
    isPending: meLoading,
    isError: meFailed,
    refetch: refetchMe,
  } = useQuery({
    ...meQueryOptions(session?.user?.id ?? ''),
    enabled: isAuthenticated,
  });
  const isAdmin = me?.is_admin === true;

  // A failed lookup (a 401 is not retried) would otherwise hide the admin link until a full
  // reload. Try again whenever next-auth fetches the session, e.g. when the window regains focus.
  const meRetriedFor = useRef<unknown>(null);
  useEffect(() => {
    if (!shouldRetryMe(meFailed, session, meRetriedFor.current)) return;
    meRetriedFor.current = session;
    void refetchMe();
  }, [session, meFailed, refetchMe]);

  // Derive user synchronously so there is never a render where isLoading=false but user=null
  const user = useMemo<AuthUser | null>(() => {
    if (status === 'authenticated' && session?.user && !session.error) {
      return {
        id: session.user.id ?? '',
        username: session.user.username ?? session.user.name ?? '',
        email: session.user.email ?? '',
        is_active: true,
      };
    }
    return null;
  }, [session, status]);

  useEffect(() => {
    if (session?.error === 'RefreshAccessTokenError') {
      // Token refresh failed — force re-login (guard against multiple rapid calls)
      if (!isSigningIn.current) {
        isSigningIn.current = true;
        signIn('authentik');
      }
    } else {
      isSigningIn.current = false;
    }
  }, [session]);

  const login = async (callbackUrl = '/dashboard') => {
    await signIn('authentik', { callbackUrl });
  };

  // Ends the Authentik session too, not only the webapp's: /api/logout revokes the refresh token
  // and returns Authentik's end-session URL, which sends the browser back to the app afterwards.
  // If that fails, sign out of the webapp alone, as before.
  const logout = async () => {
    let endSessionUrl: string | undefined;
    try {
      const response = await fetch('/api/logout', { method: 'POST' });
      if (response.ok) {
        endSessionUrl = ((await response.json()) as { url?: string }).url;
      }
    } catch (error) {
      console.error('Logout from Authentik failed:', error);
    }
    await signOut({ callbackUrl: endSessionUrl ?? '/' });
  };

  return (
    <AuthContext.Provider
      value={{
        user,
        isLoading: status === 'loading',
        isAdmin,
        isAdminLoading: isAuthenticated && meLoading,
        login,
        logout,
      }}
    >
      {children}
    </AuthContext.Provider>
  );
};

export const useAuth = (): AuthContextType => {
  const context = useContext(AuthContext);
  if (context === undefined) {
    throw new Error('useAuth must be used within an AuthProvider');
  }
  return context;
};
