import Link from 'next/link';
import { useRouter } from 'next/router';
import React, { useEffect, useRef, useState } from 'react';

import Layout from '../../components/Layout';
import LoadingSpinner from '../../components/LoadingSpinner';
import { getAuthSession } from '../../lib/auth';
import { signinErrorMessage } from '../../lib/auth/requests';
import { handOver, isSignInTabResponse } from '../../lib/auth/sign-in-tab';

/**
 * The client's exact redirect URI: finishes a sign-in (full page) or a silent restore (iframe),
 * or, in the tab opened by the session-ended dialog, hands the response to the page that opened
 * it and closes.
 */
export default function AuthCallback() {
  const router = useRouter();
  const [error, setError] = useState<string | null>(null);
  const [inIframe, setInIframe] = useState(false);
  /** In the sign-in tab: what the page that asked for the sign-in reported. */
  const [tabOutcome, setTabOutcome] = useState<
    { kind: 'signed-in' } | { kind: 'failed'; message: string } | { kind: 'no-result' } | null
  >(null);
  const started = useRef(false);
  // Known from the URL on the server too, so the header never shows sign-in buttons here.
  const inSignInTab = isSignInTabResponse(router.asPath);

  useEffect(() => {
    const session = getAuthSession();
    if (!session || started.current) return;
    started.current = true;
    const framed = window.parent !== window;
    setInIframe(framed);
    if (isSignInTabResponse(window.location.href)) {
      void handOver(window.location.href).then((outcome) => {
        if (outcome.kind === 'gone') {
          // The page that asked for the sign-in is gone: be the app instead, which picks up the
          // new session at Keycloak through the silent restore.
          window.location.replace('/dashboard');
        } else if (outcome.kind === 'signed-in') {
          window.close();
          // Still here: the browser does not let a page close a tab it did not open by script.
          setTabOutcome(outcome);
        } else if (outcome.kind === 'failed') {
          setTabOutcome({ kind: 'failed', message: signinErrorMessage(outcome.error) });
        } else {
          setTabOutcome(outcome);
        }
      });
      return;
    }
    session
      .completeSignIn(window.location.href)
      .then((state) => {
        // In the iframe the parent page has the response now; nothing else to do here.
        if (state) void router.replace(state.returnTo);
      })
      .catch((err: unknown) => {
        if (framed) return;
        console.error('Sign-in callback failed:', err);
        setError(signinErrorMessage(err));
      });
  }, [router]);

  if (inIframe) return null;

  return (
    <Layout title="Signing in | FireBIM" logoOnly={inSignInTab}>
      <div className="flex min-h-[calc(100vh-12rem)] flex-col justify-center px-6 py-12 lg:px-8">
        <div className="text-center sm:mx-auto sm:w-full sm:max-w-md">
          {tabOutcome?.kind === 'signed-in' ? (
            <div role="status">
              <p className="text-lg font-semibold text-gray-900">You are signed in</p>
              <p className="mt-2 text-gray-600">
                You can close this tab and go back to FireBIM in your other tab.
              </p>
            </div>
          ) : tabOutcome?.kind === 'failed' ? (
            <div role="alert" className="rounded-md bg-red-50 p-4 text-sm text-red-700">
              <p className="font-medium">The sign-in did not complete.</p>
              <p className="mt-1 break-words">{tabOutcome.message}</p>
              <p className="mt-3">
                Close this tab, go back to FireBIM in your other tab and choose “Sign in again”
                there.
              </p>
            </div>
          ) : tabOutcome?.kind === 'no-result' ? (
            <p role="status" className="text-gray-600">
              Go back to FireBIM in your other tab; you can close this one.
            </p>
          ) : error ? (
            <div role="alert" className="rounded-md bg-red-50 p-4 text-sm text-red-700">
              <p className="font-medium">Sign-in did not complete.</p>
              <p className="mt-1 break-words">{error}</p>
              <p className="mt-3 space-x-4">
                <Link href="/login" className="font-medium text-red-800 underline">
                  Try again
                </Link>
                <Link href="/" className="font-medium text-red-800 underline">
                  Home
                </Link>
              </p>
            </div>
          ) : (
            <>
              <LoadingSpinner />
              <p className="mt-4 text-gray-600">Signing in...</p>
            </>
          )}
        </div>
      </div>
    </Layout>
  );
}
