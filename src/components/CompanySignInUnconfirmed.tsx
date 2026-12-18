import { BuildingOffice2Icon } from '@heroicons/react/24/outline';
import Head from 'next/head';

/**
 * Shown in place of the whole app when the API still answers 401 REAUTH_REQUIRED right after the
 * user signed in again through their company (a clock difference, or a company's sign-in that did
 * not sign the user in afresh). Signing in once more would loop, so the app sends no further
 * requests; "Try again" loads the page afresh, which signs in through the company once more.
 */
export default function CompanySignInUnconfirmed({
  address,
  onSignOut,
}: {
  address: string;
  onSignOut: () => void;
}) {
  return (
    <main className="flex min-h-screen items-center justify-center bg-gray-50 px-4 py-12">
      <Head>
        <title>Company sign-in not confirmed | FireBIM</title>
      </Head>
      <div className="w-full max-w-lg rounded-lg bg-white p-6 shadow sm:p-8">
        <p className="text-xl font-bold text-orange-600">FireBIM</p>
        <div className="mt-6 flex items-start gap-4">
          <div className="flex h-10 w-10 flex-shrink-0 items-center justify-center rounded-full bg-orange-100">
            <BuildingOffice2Icon className="h-6 w-6 text-orange-600" aria-hidden="true" />
          </div>
          <div>
            <h1 className="text-lg font-semibold text-gray-900">
              Your company sign-in could not be confirmed
            </h1>
            <p className="mt-2 text-sm text-gray-600">
              You signed in again through your company, but FireBIM still asks for a more recent
              company sign-in, so it cannot open your account right now.
            </p>
            {address && (
              <p className="mt-3 text-sm text-gray-600">
                Signed in as <span className="font-medium text-gray-900">{address}</span>
              </p>
            )}
            <p className="mt-3 text-sm text-gray-600">
              Try again, or sign out to use another account. If this keeps happening, contact your
              FireBIM administrator.
            </p>
          </div>
        </div>
        <div className="mt-6 flex flex-col gap-2 sm:flex-row sm:justify-end">
          <button
            type="button"
            onClick={onSignOut}
            className="inline-flex justify-center rounded-md bg-white px-3 py-2 text-sm font-semibold text-gray-900 shadow-sm ring-1 ring-gray-300 ring-inset hover:bg-gray-50"
          >
            Sign out
          </button>
          <button
            type="button"
            onClick={() => window.location.reload()}
            className="inline-flex justify-center rounded-md bg-orange-600 px-3 py-2 text-sm font-semibold text-white shadow-sm hover:bg-orange-500"
          >
            Try again
          </button>
        </div>
      </div>
    </main>
  );
}
