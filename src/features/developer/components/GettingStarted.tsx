import Link from 'next/link';
import React, { ReactNode } from 'react';

import { env } from '../../../config/env';
import { CopyValue } from './ui';

const Step: React.FC<{ number: number; title: string; children: ReactNode }> = ({
  number,
  title,
  children,
}) => (
  <li className="flex gap-4">
    <span className="flex h-7 w-7 flex-none items-center justify-center rounded-full bg-orange-100 text-sm font-semibold text-orange-700">
      {number}
    </span>
    <div className="min-w-0 space-y-2 text-sm text-gray-700">
      <p className="font-medium text-gray-900">{title}</p>
      {children}
    </div>
  </li>
);

/**
 * The steps of registering an app, in plain words. Third-party examples send developers here, so
 * it also shows the addresses an app needs, for the environment this web app runs in.
 */
export const GettingStarted: React.FC = () => (
  <ol className="space-y-6">
    <Step number={1} title="Choose the kind of app">
      <ul className="list-disc space-y-1 pl-5">
        <li>
          <span className="font-medium">Public</span>: the app runs in a browser without a server of
          its own, on a desktop, or on the command line. It cannot keep a secret, so it signs users
          in with PKCE instead.
        </li>
        <li>
          <span className="font-medium">Confidential</span>: the app has its own server, which keeps
          a client secret. The secret never goes into a browser or a desktop app.
        </li>
        <li>
          A script or server that works on its own, with no user signing in, needs a{' '}
          <Link
            href="/developer/service-accounts"
            className="font-medium text-orange-600 hover:text-orange-700"
          >
            service account
          </Link>{' '}
          instead of an app.
        </li>
      </ul>
    </Step>
    <Step number={2} title="Say where users come back to">
      <p>
        After signing in at FireBIM, people are sent back to your app&apos;s redirect URI. It must
        match what you register exactly, character for character, so list each one. Use https. A
        desktop app registers its loopback address without a port, such as
        http://127.0.0.1/callback/: FireBIM then accepts any port there, so the app can listen on
        whichever port is free (RFC 8252). A server you are testing on your own computer may use
        http://localhost with its fixed port. Other schemes, such as myapp:/callback, are not
        accepted. A command-line tool can turn on the device flow: it shows a code that the user
        enters in a browser.
      </p>
      <p>
        If a web page calls the API itself, add the page&apos;s origin (such as
        https://app.example.com) as a web origin, so the browser allows the calls. Only public apps
        have web origins, and each must be the origin of one of the app&apos;s redirect URIs.
      </p>
    </Step>
    <Step number={3} title="Choose the scopes">
      <p>
        Scopes are what your app may do with a user&apos;s account, and users see them when they
        approve your app. Ask only for what you need. A sign-in that asks for a scope your app was
        not given fails as a whole, so ask for the same scopes you register. Scopes marked
        &ldquo;needs approval&rdquo; only work after a FireBIM review.
      </p>
      <p>
        A login normally ends with the user&apos;s FireBIM session in the browser. A command-line
        tool, a desktop app or a server that should stay signed in for longer, between runs or for
        days, also asks for <span className="font-mono">offline_access</span> when it signs in; any
        app may, without registering it. The approval screen then tells the user, and they can
        withdraw it at any time under &ldquo;Apps you have approved&rdquo;.
      </p>
    </Step>
    <Step number={4} title="Register, and keep your details">
      <p>
        You get a client ID, which is not secret. A confidential app also gets a client secret. It
        is shown once: store it like a password, outside your code.
      </p>
    </Step>
    <Step number={5} title="Configure your app">
      <p>Your app needs these addresses and its client ID. Any OpenID Connect library works.</p>
      <dl className="space-y-2">
        <div>
          <dt className="text-gray-500">Issuer (the library finds the rest from it)</dt>
          <dd>
            <CopyValue value={env.oidcIssuer} label="issuer" />
          </dd>
        </div>
        <div>
          <dt className="text-gray-500">API</dt>
          <dd>
            <CopyValue value={env.apiHost} label="API address" />
          </dd>
        </div>
      </dl>
    </Step>
    <Step number={6} title="Test, then ask for approval">
      <p>
        A new app works at once for a limited number of users, and the approval screen warns them
        that FireBIM has not checked it. When it is ready, request approval on the app&apos;s page.
        A FireBIM administrator reviews it by hand; approval lifts the limit, removes the warning
        and unlocks the scopes that need approval.
      </p>
      <p>
        Users can withdraw your app&apos;s access at any time. Your app then gets an error when it
        renews its tokens, and should ask the user to sign in again.
      </p>
    </Step>
  </ol>
);
