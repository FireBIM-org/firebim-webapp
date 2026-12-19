import type { User as OidcUser } from 'oidc-client-ts';

import { queryOptions, useQuery } from '@tanstack/react-query';
import React, {
  createContext,
  useCallback,
  useContext,
  useEffect,
  useMemo,
  useState,
  ReactNode,
} from 'react';

import { getUsersMe } from '../api/generated/authentication';
import AccountNotLinked from '../components/AccountNotLinked';
import CompanySignInUnconfirmed from '../components/CompanySignInUnconfirmed';
import SessionEndedDialog from '../components/SessionEndedDialog';
import { currentPath, getAuthSession } from '../lib/auth';

export interface AuthUser {
  id: string;
  username: string;
  email: string;
  is_active: boolean;
}

interface AuthContextType {
  user: AuthUser | null;
  /** True until the session restore on page load has finished. */
  isLoading: boolean;
  /**
   * From GET /users/me (`is_admin`); false until that answer arrives and when it fails. Cosmetic
   * only: the API enforces admin. Kept out of `user` so that `user` stays the same object when the
   * answer arrives, and effects keyed on `user` do not run again.
   */
  isAdmin: boolean;
  /** True while a signed-in user's GET /users/me is still in flight, i.e. `isAdmin` is not known yet. */
  isAdminLoading: boolean;
  /**
   * From GET /users/me (`admin_session`): whether the current token passes the API's admin check
   * (admin scope and second factor). True when the API does not report it.
   */
  adminSession: boolean;
  login: (callbackUrl?: string) => Promise<void>;
  /** Sends the user to the authorization server's registration form. */
  register: (callbackUrl?: string) => Promise<void>;
  /**
   * Admins only: a new sign-in with the admin scope and a second factor. Not started again within
   * a minute of the last one (a loop guard) unless `force` (a click).
   */
  stepUp: (callbackUrl?: string, options?: { force?: boolean }) => Promise<void>;
  logout: () => void;
}

/**
 * GET /users/me, shared by every component that needs the API's view of the signed-in user.
 * Keyed by the subject and by whether the token carries the admin scope, so another user, or the
 * same user after a step-up, gets a fresh answer (with its admin_session) instead of a cached one.
 */
export const meQueryOptions = (subject: string, elevated = false) =>
  queryOptions({
    queryKey: ['me', subject, elevated ? 'admin' : 'user'],
    // A background lookup: on any failure (a 401 included) the user is simply treated as a
    // non-admin, without an error toast or a sign-in redirect. Session expiry is handled by the
    // API client's refresh-on-401 in the pages' own calls.
    queryFn: ({ signal }) => getUsersMe({ skipAuthRedirect: true }, signal),
    staleTime: 5 * 60 * 1000,
    meta: { suppressErrorToast: true },
  });

/** The app user for a signed-in OIDC user, from the ID token claims. */
export function authUserFromOidc(user: OidcUser | null): AuthUser | null {
  if (!user?.profile?.sub) return null;
  const profile = user.profile;
  return {
    id: profile.sub,
    username: profile.preferred_username ?? profile.name ?? profile.email ?? '',
    email: profile.email ?? '',
    is_active: true,
  };
}

const AuthContext = createContext<AuthContextType | undefined>(undefined);

export const AuthProvider: React.FC<{
  children: ReactNode;
  /** On the sign-in callback page the callback itself provides the session; nothing to restore. */
  skipRestore?: boolean;
}> = ({ children, skipRestore = false }) => {
  const session = useMemo(() => getAuthSession(), []);
  const [oidcUser, setOidcUser] = useState<OidcUser | null>(() => session?.currentUser() ?? null);
  const [restored, setRestored] = useState(false);
  // The session of this signed-in page ended, or the API wants a more recent company sign-in: the
  // user stays (so the page stays as it was) and signs in again in a dialog over it.
  const [sessionEnded, setSessionEnded] = useState(() => session?.hasEnded() ?? false);
  // No request of this page can succeed (not linked, or a company sign-in the API still refuses):
  // a page explains it in place of the app.
  const [blocked, setBlocked] = useState(() => session?.blockedReason() ?? null);

  useEffect(() => {
    if (!session) return;
    const unsubscribe = session.subscribe(setOidcUser);
    const unsubscribeEnded = session.onSessionEnded(setSessionEnded);
    const unsubscribeBlocked = session.onBlocked(setBlocked);
    if (!skipRestore) void session.restore().finally(() => setRestored(true));
    return () => {
      unsubscribe();
      unsubscribeEnded();
      unsubscribeBlocked();
    };
  }, [session, skipRestore]);
  const isLoading = !skipRestore && !restored;

  // Keep `user` the same object across token refreshes (a new access token every few minutes),
  // so effects keyed on it do not run again.
  const claims = authUserFromOidc(oidcUser);
  const id = claims?.id;
  const username = claims?.username ?? '';
  const email = claims?.email ?? '';
  const user = useMemo<AuthUser | null>(
    () => (id ? { id, username, email, is_active: true } : null),
    [id, username, email],
  );

  const elevated = !!oidcUser && !!session?.isElevated();
  const { data: me, isPending: meLoading } = useQuery({
    ...meQueryOptions(user?.id ?? '', elevated),
    enabled: !!user,
  });
  const isAdmin = me?.is_admin === true;
  const adminSession = me?.admin_session !== false;

  useEffect(() => {
    session?.setKnownAdmin(isAdmin);
  }, [session, isAdmin]);

  const login = useCallback(
    async (callbackUrl = '/dashboard') => {
      await session?.signIn('login', callbackUrl);
    },
    [session],
  );

  const register = useCallback(
    async (callbackUrl = '/dashboard') => {
      await session?.signIn('register', callbackUrl);
    },
    [session],
  );

  const stepUp = useCallback(
    async (callbackUrl?: string, options?: { force?: boolean }) => {
      // Non-admins never ask for the admin scope.
      if (!session || !isAdmin) return;
      session.setKnownAdmin(true);
      if (!options?.force && !session.canStartStepUp()) return;
      await session.signIn('step-up', callbackUrl ?? currentPath());
    },
    [session, isAdmin],
  );

  const logout = useCallback(() => {
    void session?.signOut();
  }, [session]);

  return (
    <AuthContext.Provider
      value={{
        user,
        isLoading,
        isAdmin,
        isAdminLoading: !!user && meLoading,
        adminSession,
        login,
        register,
        stepUp,
        logout,
      }}
    >
      {blocked === 'account-not-linked' ? (
        <AccountNotLinked address={email || username} onSignOut={logout} />
      ) : blocked === 'company-sign-in-unconfirmed' ? (
        <CompanySignInUnconfirmed address={email || username} onSignOut={logout} />
      ) : (
        children
      )}
      {session && sessionEnded && <SessionEndedDialog session={session} />}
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
