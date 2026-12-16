import { useRouter } from 'next/router';
import React, { useEffect } from 'react';

import Layout from '../components/Layout';
import LoadingSpinner from '../components/LoadingSpinner';
import { useAuth } from '../contexts/AuthContext';

/** Sends the user to the authorization server's registration form (`prompt=create`). */
export default function Register() {
  const { user, isLoading, register } = useAuth();
  const router = useRouter();

  useEffect(() => {
    if (isLoading) return;
    if (user) {
      router.push('/dashboard');
      return;
    }
    void register('/dashboard');
  }, [isLoading, user, router, register]);

  return (
    <Layout title="Register | FireBIM">
      <div className="flex min-h-[calc(100vh-12rem)] flex-col justify-center px-6 py-12 lg:px-8">
        <div className="text-center sm:mx-auto sm:w-full sm:max-w-md">
          <LoadingSpinner />
          <p className="mt-4 text-gray-600">Redirecting to registration...</p>
        </div>
      </div>
    </Layout>
  );
}
