import { LinkSlashIcon } from '@heroicons/react/24/outline';
import Head from 'next/head';

/**
 * Shown in place of the whole app when the API refuses the sign-in with 409 ACCOUNT_NOT_LINKED:
 * the user signed in, but FireBIM already has an account with their username that belongs to
 * another sign-in (for example an account at the authorization server that was deleted and made
 * again). Only an administrator can link the two, so the app sends no further requests; a reload
 * asks the API once more.
 */
export default function AccountNotLinked({
  address,
  onSignOut,
}: {
  address: string;
  onSignOut: () => void;
}) {
  return (
    <main className="flex min-h-screen items-center justify-center bg-gray-50 px-4 py-12">
      <Head>
        <title>Account not connected | FireBIM</title>
      </Head>
      <div className="w-full max-w-lg rounded-lg bg-white p-6 shadow sm:p-8">
        <p className="text-xl font-bold text-orange-600">FireBIM</p>
        <div className="mt-6 flex items-start gap-4">
          <div className="flex h-10 w-10 flex-shrink-0 items-center justify-center rounded-full bg-orange-100">
            <LinkSlashIcon className="h-6 w-6 text-orange-600" aria-hidden="true" />
          </div>
          <div>
            <h1 className="text-lg font-semibold text-gray-900">
              This sign-in is not connected to your FireBIM account
            </h1>
            <p className="mt-2 text-sm text-gray-600">
              Signing in worked, but FireBIM already has an account for this address that is
              connected to a different sign-in, so FireBIM cannot open it for you.
            </p>
            <p className="mt-3 text-sm text-gray-600">
              Signed in as <span className="font-medium text-gray-900">{address}</span>
            </p>
            <p className="mt-3 text-sm text-gray-600">
              An administrator has to connect this sign-in to the account. Contact your FireBIM
              administrator, then reload this page.
            </p>
          </div>
        </div>
        <div className="mt-6 flex flex-col gap-2 sm:flex-row sm:items-center sm:justify-end">
          <p className="text-xs text-gray-500 sm:mr-auto">To use another account, sign out.</p>
          <button
            type="button"
            onClick={onSignOut}
            className="inline-flex justify-center rounded-md bg-orange-600 px-3 py-2 text-sm font-semibold text-white shadow-sm hover:bg-orange-500"
          >
            Sign out
          </button>
        </div>
      </div>
    </main>
  );
}
