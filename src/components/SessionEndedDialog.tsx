import { Description, Dialog, DialogBackdrop, DialogPanel, DialogTitle } from '@headlessui/react';
import { LockClosedIcon } from '@heroicons/react/24/outline';
import { useState } from 'react';

import { currentPath, type AuthSession } from '../lib/auth';
import { popupErrorMessage } from '../lib/auth/requests';

type Step = 'ready' | 'signing-in' | 'other-user';

/**
 * Shown over a signed-in page whose session has ended. The page stays as it was underneath, and
 * its requests wait, until the user has signed in again in a popup. It cannot be dismissed: the
 * page would not work without a session.
 */
export default function SessionEndedDialog({ session }: { session: AuthSession }) {
  const [step, setStep] = useState<Step>('ready');
  const [problem, setProblem] = useState<string | null>(null);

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
    });
  };

  return (
    <Dialog open onClose={() => undefined} className="relative z-50">
      <DialogBackdrop className="fixed inset-0 bg-gray-500/75" />
      <div className="fixed inset-0 z-10 w-screen overflow-y-auto">
        <div className="flex min-h-full items-end justify-center p-4 text-center sm:items-center sm:p-0">
          <DialogPanel className="relative transform overflow-hidden rounded-lg bg-white px-4 pt-5 pb-4 text-left shadow-xl sm:my-8 sm:w-full sm:max-w-lg sm:p-6">
            <div className="sm:flex sm:items-start">
              <div className="mx-auto flex h-12 w-12 flex-shrink-0 items-center justify-center rounded-full bg-orange-100 sm:mx-0 sm:h-10 sm:w-10">
                <LockClosedIcon className="h-6 w-6 text-orange-600" aria-hidden="true" />
              </div>
              <div className="mt-3 text-center sm:mt-0 sm:ml-4 sm:text-left">
                <DialogTitle as="h3" className="text-base font-semibold text-gray-900">
                  Your session has ended
                </DialogTitle>
                <Description className="mt-2 text-sm text-gray-500">
                  {step === 'other-user'
                    ? 'You signed in as a different user. FireBIM is opening for that account.'
                    : 'Sign in again to continue. Your work on this page is kept.'}
                </Description>
                {step === 'signing-in' && (
                  <p className="mt-2 text-sm text-gray-500">
                    Finish signing in in the window that opened.
                  </p>
                )}
                {problem && (
                  <p role="alert" className="mt-2 text-sm text-red-700">
                    {problem}
                  </p>
                )}
              </div>
            </div>
            {step !== 'other-user' && (
              <div className="mt-5 sm:mt-4">
                <div className="sm:flex sm:flex-row-reverse">
                  <button
                    type="button"
                    data-autofocus
                    onClick={signInAgain}
                    disabled={step === 'signing-in'}
                    className="inline-flex w-full justify-center rounded-md bg-orange-600 px-3 py-2 text-sm font-semibold text-white shadow-sm hover:bg-orange-500 disabled:opacity-50 sm:ml-3 sm:w-auto"
                  >
                    {step === 'signing-in' ? 'Signing in...' : 'Sign in again'}
                  </button>
                  <button
                    type="button"
                    onClick={signInHere}
                    className="mt-3 inline-flex w-full justify-center rounded-md bg-white px-3 py-2 text-sm font-semibold text-gray-900 shadow-sm ring-1 ring-gray-300 ring-inset hover:bg-gray-50 sm:mt-0 sm:w-auto"
                  >
                    Sign in in this tab
                  </button>
                </div>
                <p className="mt-3 text-xs text-gray-500 sm:text-right">
                  Signing in in this tab reloads the page: unsaved changes on it are lost.
                </p>
              </div>
            )}
          </DialogPanel>
        </div>
      </div>
    </Dialog>
  );
}
