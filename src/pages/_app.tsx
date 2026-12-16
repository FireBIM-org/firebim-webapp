import type { AppProps } from 'next/app';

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

