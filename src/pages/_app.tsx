import type { AppContext, AppProps } from 'next/app';

import NextApp from 'next/app';
import React from 'react';
import { ToastContainer } from 'react-toastify';

import { AuthProvider } from '../contexts/AuthContext';
import { QueryProvider } from '../contexts/QueryProvider';
import { CALLBACK_PATH } from '../lib/auth/config';
import '../styles/globals.css';
import 'react-toastify/dist/ReactToastify.css';

export default function App({ Component, pageProps, router }: AppProps) {
  return (
    <QueryProvider>
      {/* The callback page finishes a sign-in itself: no silent restore there. */}
      <AuthProvider skipRestore={router.pathname === CALLBACK_PATH}>
        <Component {...pageProps} />
        <ToastContainer position="top-right" autoClose={5000} />
      </AuthProvider>
    </QueryProvider>
  );
}

// Renders every page per request instead of prerendering it at build time: the Content Security
// Policy (src/proxy.ts) puts a fresh nonce on each response, and only a page rendered for that
// request can carry it on its <script> tags (see _document.tsx).
App.getInitialProps = async (context: AppContext) => NextApp.getInitialProps(context);
