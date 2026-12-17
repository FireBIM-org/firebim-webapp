import { Description, Dialog, DialogBackdrop, DialogPanel, DialogTitle } from '@headlessui/react';
import { LockClosedIcon } from '@heroicons/react/24/outline';
import { useCallback, useEffect, useRef, useState } from 'react';

import type { AuthSession } from '../lib/auth';

import { signinErrorMessage } from '../lib/auth/requests';

/**
 * A link older than this is prepared again when the tab comes back into view or the time is up,
 * before the library would count its stored request as stale (staleStateAgeInSeconds).
 */
export const LINK_MAX_AGE_MS = 10 * 60_000;

/** "every 24 hours", "every hour", "every 5 minutes", "every 90 seconds". */
export function every(seconds: number): string {
  const units: Array<[number, string]> = [
    [3600, 'hour'],
    [60, 'minute'],
    [1, 'second'],
  ];
  const [size, unit] = units.find(([size]) => seconds >= size && seconds % size === 0) ?? [
    1,
    'second',
  ];
  const count = seconds / size;
  return count === 1 ? `every ${unit}` : `every ${count} ${unit}s`;
}

const linkClass =
  'inline-flex w-full justify-center rounded-md bg-orange-600 px-3 py-2 text-sm font-semibold text-white shadow-sm hover:bg-orange-500 sm:w-auto';

/**
 * Shown over a signed-in page whose session has ended, or whose API wants a more recent sign-in
 * through the user's company (its links then carry `max_age`). The page stays as it was underneath, and
 * its requests wait, until the user has signed in again. "Sign in again" is a plain link that
 * opens Keycloak in a new tab (a link the user clicks is never blocked); its address is an
 * authorization request this page prepared and completes itself when the tab hands back the
 * response. "Use another account" is the same without naming the previous user to Keycloak, whose
 * sign-in page cannot switch accounts once named. For a company sign-in that is only too old, the
 * Keycloak session still lives and a sign-in with `max_age` re-authenticates its own user, so
 * there is no such link: "Sign out" (after a confirmation that unsaved work is lost) ends the
 * session, and another person signs in after that. The dialog cannot be dismissed: the page would
 * not work without a session.
 */
export default function SessionEndedDialog({ session }: { session: AuthSession }) {
  const [link, setLink] = useState<{
    url: string;
    anotherAccountUrl: string | null;
    preparedAt: number;
  } | null>(null);
  const [confirmSignOut, setConfirmSignOut] = useState(false);
  const goBackRef = useRef<HTMLButtonElement>(null);
  const [unreachable, setUnreachable] = useState(false);
  const [problem, setProblem] = useState<string | null>(null);
  const linkRef = useRef<HTMLAnchorElement>(null);

  const previousAccount = session.previousAccount();
  const reason = session.signInAgainReason();
  const company = reason?.kind === 'company-sign-in';

  // The previous user's link (named to Keycloak), and, unless the session lives on (a company
  // sign-in that is only too old), one for anyone (named to nobody).
  const prepare = useCallback(() => {
    Promise.all([
      session.prepareSignInAgain(),
      company ? null : session.prepareSignInAgain({ anotherAccount: true }),
    ]).then(
      ([url, anotherAccountUrl]) => {
        setUnreachable(false);
        setLink({ url, anotherAccountUrl, preparedAt: Date.now() });
      },
      () => setUnreachable(true),
    );
  }, [session, company]);

  useEffect(() => {
    prepare();
    return session.onSignInAgainFailed((error) => {
      setProblem(signinErrorMessage(error));
      prepare();
    });
  }, [session, prepare]);

  // Prepared again when old: after the time is up, or when the tab comes back into view.
  useEffect(() => {
    if (!link) return;
    const renewIfOld = () => {
      if (
        document.visibilityState === 'visible' &&
        Date.now() - link.preparedAt >= LINK_MAX_AGE_MS
      ) {
        prepare();
      }
    };
    const timer = window.setTimeout(renewIfOld, LINK_MAX_AGE_MS);
    document.addEventListener('visibilitychange', renewIfOld);
    return () => {
      window.clearTimeout(timer);
      document.removeEventListener('visibilitychange', renewIfOld);
    };
  }, [link, prepare]);

  // The link replaces the placeholder once it is ready, and comes back after the confirmation:
  // give it the focus. In the confirmation, "Go back" has it.
  const ready = link !== null;
  useEffect(() => {
    if (confirmSignOut) goBackRef.current?.focus();
    else if (ready) linkRef.current?.focus();
  }, [ready, confirmSignOut]);

  if (confirmSignOut) {
    return (
      // Escape (and a click outside) only steps back from the confirmation.
      <Dialog open onClose={() => setConfirmSignOut(false)} className="relative z-50">
        <DialogBackdrop className="fixed inset-0 bg-gray-500/75" />
        <div className="fixed inset-0 z-10 w-screen overflow-y-auto">
          <div className="flex min-h-full items-end justify-center p-4 text-center sm:items-center sm:p-0">
            <DialogPanel className="relative w-full transform overflow-hidden rounded-lg bg-white px-4 pt-5 pb-4 text-left shadow-xl sm:my-8 sm:max-w-lg sm:p-6">
              <DialogTitle as="h3" className="text-base font-semibold text-gray-900">
                Sign out of FireBIM?
              </DialogTitle>
              <Description className="mt-2 text-sm text-gray-500">
                You can then sign in with another account. Unsaved changes on this page will be
                lost.
              </Description>
              <div className="mt-5 sm:mt-4 sm:flex sm:flex-row-reverse">
                <button
                  ref={goBackRef}
                  type="button"
                  onClick={() => setConfirmSignOut(false)}
                  className="inline-flex w-full justify-center rounded-md bg-orange-600 px-3 py-2 text-sm font-semibold text-white shadow-sm hover:bg-orange-500 sm:ml-3 sm:w-auto"
                >
                  Go back
                </button>
                <button
                  type="button"
                  onClick={() => void session.signOut()}
                  className="mt-3 inline-flex w-full justify-center rounded-md bg-white px-3 py-2 text-sm font-semibold text-red-700 shadow-sm ring-1 ring-red-300 ring-inset hover:bg-red-50 sm:mt-0 sm:w-auto"
                >
                  Sign out and lose changes
                </button>
              </div>
            </DialogPanel>
          </div>
        </div>
      </Dialog>
    );
  }

  return (
    <Dialog open onClose={() => undefined} className="relative z-50">
      <DialogBackdrop className="fixed inset-0 bg-gray-500/75" />
      <div className="fixed inset-0 z-10 w-screen overflow-y-auto">
        <div className="flex min-h-full items-end justify-center p-4 text-center sm:items-center sm:p-0">
          <DialogPanel className="relative w-full transform overflow-hidden rounded-lg bg-white px-4 pt-5 pb-4 text-left shadow-xl sm:my-8 sm:max-w-lg sm:p-6">
            <div className="sm:flex sm:items-start">
              <div className="mx-auto flex h-12 w-12 flex-shrink-0 items-center justify-center rounded-full bg-orange-100 sm:mx-0 sm:h-10 sm:w-10">
                <LockClosedIcon className="h-6 w-6 text-orange-600" aria-hidden="true" />
              </div>
              <div className="mt-3 text-center sm:mt-0 sm:ml-4 sm:text-left">
                <DialogTitle as="h3" className="text-base font-semibold text-gray-900">
                  {company ? 'Sign in again to continue' : 'Your session has ended'}
                </DialogTitle>
                <Description className="mt-2 text-sm text-gray-500">
                  {company
                    ? `FireBIM asks for a new sign-in through your company${reason.maxAge ? ` ${every(reason.maxAge)}` : ''}. Sign in again in a new tab; your work on this page is kept.`
                    : 'Sign in again in a new tab. Your work on this page is kept.'}
                </Description>
                {previousAccount && (
                  <p className="mt-1 text-sm text-gray-500">
                    You were signed in as{' '}
                    <span className="font-medium text-gray-700">{previousAccount}</span>.
                  </p>
                )}
                {unreachable && (
                  <p role="alert" className="mt-2 text-sm text-red-700">
                    FireBIM cannot reach the sign-in service right now.
                  </p>
                )}
                {problem && !unreachable && (
                  <p role="alert" className="mt-2 text-sm text-red-700">
                    {problem}
                  </p>
                )}
              </div>
            </div>
            <div className="mt-5 flex flex-col items-center gap-3 sm:mt-4 sm:items-end">
              {link ? (
                <>
                  {/* rel="opener" only lets the new tab close itself afterwards; the response
                      comes back over a BroadcastChannel, also from a tab opened with a middle
                      click. */}
                  <a
                    ref={linkRef}
                    href={link.url}
                    target="_blank"
                    rel="opener"
                    data-autofocus
                    className={linkClass}
                  >
                    Sign in again
                  </a>
                  {link.anotherAccountUrl ? (
                    <a
                      href={link.anotherAccountUrl}
                      target="_blank"
                      rel="opener"
                      className="text-xs text-gray-500 underline hover:text-gray-700"
                    >
                      Use another account
                    </a>
                  ) : (
                    <button
                      type="button"
                      onClick={() => setConfirmSignOut(true)}
                      className="text-xs text-gray-500 underline hover:text-gray-700"
                    >
                      Sign out
                    </button>
                  )}
                </>
              ) : unreachable ? (
                <button type="button" data-autofocus onClick={prepare} className={linkClass}>
                  Try again
                </button>
              ) : (
                <button type="button" disabled className={`${linkClass} opacity-50`}>
                  Preparing sign-in...
                </button>
              )}
            </div>
          </DialogPanel>
        </div>
      </div>
    </Dialog>
  );
}
