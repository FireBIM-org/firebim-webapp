import { Description, Dialog, DialogBackdrop, DialogPanel, DialogTitle } from '@headlessui/react';
import { LockClosedIcon } from '@heroicons/react/24/outline';
import { useEffect, useRef, useState } from 'react';

import { currentPath, type AuthSession } from '../lib/auth';
import { popupErrorMessage } from '../lib/auth/requests';

type Step = 'ready' | 'signing-in' | 'confirm-leave' | 'other-user';

/**
 * Shown over a signed-in page whose session has ended. The page stays as it was underneath, and
 * its requests wait, until the user has signed in again in a popup. It cannot be dismissed: the
 * page would not work without a session. Signing in in this tab instead (for a browser that
 * blocks the popup) loses the page's unsaved changes, so it is a quiet link with a confirmation.
 */
export default function SessionEndedDialog({ session }: { session: AuthSession }) {
  const [step, setStep] = useState<Step>('ready');
  const [problem, setProblem] = useState<string | null>(null);
  const signInAgainButton = useRef<HTMLButtonElement>(null);
  const goBackButton = useRef<HTMLButtonElement>(null);

  // The focus follows the step: the buttons it was on are gone or were disabled.
  useEffect(() => {
    if (step === 'ready') signInAgainButton.current?.focus();
    if (step === 'confirm-leave') goBackButton.current?.focus();
  }, [step]);

  const signInAgain = () => {
    setStep('signing-in');
    setProblem(null);
    // Straight from the click: browsers allow a popup only then.
    session.signInInPopup().then(
      () => {
        // Still ended: somebody else signed in, and the app is loading afresh for them.
        if (session.hasEnded()) setStep('other-user');
      },
      (error: unknown) => {
        setProblem(popupErrorMessage(error));
        setStep('ready');
      },
    );
  };

  const signInHere = () => {
    void session.signIn('login', currentPath()).catch((error: unknown) => {
      setProblem(popupErrorMessage(error));
      setStep('ready');
    });
  };

  const confirming = step === 'confirm-leave';
  const description = {
    ready: 'Sign in again to continue. Your work on this page is kept.',
    'signing-in': 'Sign in again to continue. Your work on this page is kept.',
    'confirm-leave':
      'Signing in in this tab reloads the page. Unsaved changes on this page will be lost.',
    'other-user': 'You signed in as a different user. FireBIM is opening for that account.',
  }[step];

  return (
    // Escape (and a click outside) only steps back from the confirmation.
    <Dialog open onClose={() => confirming && setStep('ready')} className="relative z-50">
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
                  {confirming ? 'Sign in in this tab?' : 'Your session has ended'}
                </DialogTitle>
                <Description className="mt-2 text-sm text-gray-500">{description}</Description>
                {step === 'signing-in' && (
                  <p className="mt-2 text-sm text-gray-500">
                    Finish signing in in the window that opened.
                  </p>
                )}
                {problem && !confirming && (
                  <p role="alert" className="mt-2 text-sm text-red-700">
                    {problem}
                  </p>
                )}
              </div>
            </div>
            {(step === 'ready' || step === 'signing-in') && (
              <div className="mt-5 flex flex-col items-center gap-3 sm:mt-4 sm:items-end">
                <button
                  ref={signInAgainButton}
                  type="button"
                  data-autofocus
                  onClick={signInAgain}
                  disabled={step === 'signing-in'}
                  className="inline-flex w-full justify-center rounded-md bg-orange-600 px-3 py-2 text-sm font-semibold text-white shadow-sm hover:bg-orange-500 disabled:opacity-50 sm:w-auto"
                >
                  {step === 'signing-in' ? 'Signing in...' : 'Sign in again'}
                </button>
                <button
                  type="button"
                  onClick={() => setStep('confirm-leave')}
                  className="text-xs text-gray-500 underline hover:text-gray-700"
                >
                  Sign in in this tab
                </button>
              </div>
            )}
            {confirming && (
              <div className="mt-5 sm:mt-4 sm:flex sm:flex-row-reverse">
                <button
                  ref={goBackButton}
                  type="button"
                  onClick={() => setStep('ready')}
                  className="inline-flex w-full justify-center rounded-md bg-orange-600 px-3 py-2 text-sm font-semibold text-white shadow-sm hover:bg-orange-500 sm:ml-3 sm:w-auto"
                >
                  Go back
                </button>
                <button
                  type="button"
                  onClick={signInHere}
                  className="mt-3 inline-flex w-full justify-center rounded-md bg-white px-3 py-2 text-sm font-semibold text-red-700 shadow-sm ring-1 ring-red-300 ring-inset hover:bg-red-50 sm:mt-0 sm:w-auto"
                >
                  Discard changes and sign in
                </button>
              </div>
            )}
          </DialogPanel>
        </div>
      </div>
    </Dialog>
  );
}
