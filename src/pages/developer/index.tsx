import Link from 'next/link';
import React, { useState } from 'react';

import type { AppCreated } from '../../features/developer/types';

import { formatRelativeTime } from '../../features/admin/format';
import { AppForm } from '../../features/developer/components/AppForm';
import DeveloperLayout, {
  DeveloperLoading,
} from '../../features/developer/components/DeveloperLayout';
import { GettingStarted } from '../../features/developer/components/GettingStarted';
import {
  AppStatusBadge,
  Card,
  LoadError,
  SecretOnce,
  formatUsers,
  primaryButtonClass,
} from '../../features/developer/components/ui';
import { useApps, useCreateApp, useOrganizations, useScopes } from '../../features/developer/hooks';
import { emptyAppForm, toAppCreate } from '../../features/developer/schemas';
import { useRequireAuth } from '../../hooks/useRequireAuth';

/** The developer page: the user's own apps, and registering a new one. */
export default function DeveloperAppsPage() {
  const { user } = useRequireAuth();
  const enabled = !!user;
  const apps = useApps(enabled);
  const scopes = useScopes(enabled);
  const organizations = useOrganizations(enabled);
  const createApp = useCreateApp();
  const [showForm, setShowForm] = useState(false);
  const [created, setCreated] = useState<AppCreated | null>(null);

  if (!user) return <DeveloperLoading />;

  return (
    <DeveloperLayout
      title="Apps"
      description={
        <>
          Register an app to let it sign users in to FireBIM and call the API for them, with their
          permission. New apps work right away for a limited number of users;{' '}
          <span className="font-medium">approval</span> lifts the limit.
        </>
      }
      actions={
        !showForm && (
          <button
            type="button"
            className={primaryButtonClass}
            onClick={() => {
              setCreated(null);
              setShowForm(true);
            }}
          >
            Register an app
          </button>
        )
      }
    >
      {created && (
        <SecretOnce
          title={`"${created.name}" is registered`}
          clientId={created.client_id}
          secret={created.client_secret}
          onDone={() => setCreated(null)}
        />
      )}

      {showForm && (
        <Card title="Register an app">
          {scopes.isError || organizations.isError ? (
            <LoadError
              onRetry={() => {
                void scopes.refetch();
                void organizations.refetch();
              }}
            />
          ) : scopes.data && organizations.data ? (
            <AppForm
              mode="create"
              defaultValues={emptyAppForm}
              scopes={scopes.data}
              organizations={organizations.data}
              isSubmitting={createApp.isPending}
              onCancel={() => setShowForm(false)}
              onSubmit={async (values) => {
                const app = await createApp.mutateAsync(toAppCreate(values));
                setCreated(app);
                setShowForm(false);
              }}
            />
          ) : (
            <p className="text-sm text-gray-500">Loading scopes...</p>
          )}
        </Card>
      )}

      <Card title="How to register an app">
        <GettingStarted />
      </Card>

      <Card title="Your apps">
        {apps.isError ? (
          <LoadError onRetry={() => void apps.refetch()} />
        ) : !apps.data ? (
          <p className="text-sm text-gray-500">Loading...</p>
        ) : apps.data.length === 0 ? (
          <p className="text-sm text-gray-500">You have not registered an app yet.</p>
        ) : (
          <div className="-mx-4 overflow-x-auto sm:-mx-6">
            <table className="min-w-full divide-y divide-gray-200 text-sm">
              <thead>
                <tr className="text-left text-xs font-semibold tracking-wide text-gray-500 uppercase">
                  <th className="px-4 py-2 sm:px-6">Name</th>
                  <th className="px-4 py-2">Client ID</th>
                  <th className="px-4 py-2">Type</th>
                  <th className="px-4 py-2">Status</th>
                  <th className="px-4 py-2">Users</th>
                  <th className="px-4 py-2">Updated</th>
                </tr>
              </thead>
              <tbody className="divide-y divide-gray-100">
                {apps.data.map((app) => (
                  <tr key={app.id}>
                    <td className="px-4 py-3 sm:px-6">
                      <Link
                        href={`/developer/apps/${encodeURIComponent(app.id)}`}
                        className="font-medium text-orange-600 hover:text-orange-700"
                      >
                        {app.name}
                      </Link>
                      {app.owner_type === 'organization' && (
                        <span className="ml-2 text-xs text-gray-500">organization</span>
                      )}
                    </td>
                    <td className="px-4 py-3 font-mono text-gray-700">{app.client_id}</td>
                    <td className="px-4 py-3 text-gray-700">{app.client_type}</td>
                    <td className="px-4 py-3">
                      <AppStatusBadge status={app.status} />
                    </td>
                    <td className="px-4 py-3 text-gray-700">
                      {formatUsers(app.user_count, app.user_cap)}
                    </td>
                    <td className="px-4 py-3 text-gray-500">
                      {formatRelativeTime(app.updated_at)}
                    </td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
        )}
      </Card>
    </DeveloperLayout>
  );
}
