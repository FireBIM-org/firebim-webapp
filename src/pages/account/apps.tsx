import React, { useState } from 'react';
import { toast } from 'react-toastify';

import type { AuthorizedApp } from '@/api/generated/api.schemas';

import ConfirmDialog from '../../components/ConfirmDialog';
import Layout from '../../components/Layout';
import LoadingSpinner from '../../components/LoadingSpinner';
import { accountConsoleUrl } from '../../config/env';
import {
  needsAccountConsole,
  useAuthorizedApps,
  useWithdrawApp,
} from '../../features/account/hooks';
import Badge from '../../features/admin/components/Badge';
import { formatDateTime } from '../../features/admin/format';
import { Card, LoadError, dangerButtonClass } from '../../features/developer/components/ui';
import { useRequireAuth } from '../../hooks/useRequireAuth';

/** The third-party apps the user has given access to their account, and withdrawing it. */
export default function AuthorizedAppsPage() {
  const { user } = useRequireAuth();
  const enabled = !!user;
  const apps = useAuthorizedApps(enabled);
  const withdraw = useWithdrawApp();
  const [withdrawing, setWithdrawing] = useState<AuthorizedApp | null>(null);
  /** An app an administrator tried to withdraw here; they do it in the account console. */
  const [inConsole, setInConsole] = useState<AuthorizedApp | null>(null);

  if (!user) {
    return (
      <Layout title="Loading... | FireBIM">
        <LoadingSpinner />
      </Layout>
    );
  }

  return (
    <Layout title="Apps you have approved | FireBIM">
      <h1 className="text-2xl font-semibold text-gray-900">Apps you have approved</h1>
      <p className="mt-2 max-w-3xl text-sm text-gray-700">
        These apps were made by others, not by FireBIM. Each one can use your FireBIM account in the
        ways listed, because you said yes when it asked. Withdraw access from any app you no longer
        use or trust.
      </p>

      <div className="mt-6">
        <Card title="Your approved apps">
          {apps.isError ? (
            <LoadError onRetry={() => void apps.refetch()} />
          ) : !apps.data ? (
            <p className="text-sm text-gray-500">Loading...</p>
          ) : apps.data.length === 0 ? (
            <p className="text-sm text-gray-500">You have not given any app access.</p>
          ) : (
            <ul className="divide-y divide-gray-100">
              {apps.data.map((app) => (
                <li key={app.client_id} className="py-4 first:pt-0 last:pb-0">
                  <div className="flex flex-wrap items-start justify-between gap-4">
                    <div className="min-w-0 space-y-2 text-sm">
                      <p className="font-medium text-gray-900">
                        {app.name}{' '}
                        {app.unverified && (
                          <Badge tone="yellow" title="FireBIM has not reviewed this app">
                            Unverified
                          </Badge>
                        )}
                      </p>
                      {app.unverified && (
                        <p className="text-gray-600">
                          FireBIM has not reviewed this app or its developer.
                        </p>
                      )}
                      <div>
                        <p className="text-gray-500">It can:</p>
                        <ul className="mt-1 list-disc space-y-0.5 pl-5 text-gray-900">
                          {app.scopes.map((scope) => (
                            <li key={scope.name}>{scope.description}</li>
                          ))}
                        </ul>
                      </div>
                      <p className="text-gray-500">Approved {formatDateTime(app.granted_at)}</p>
                      {inConsole?.client_id === app.client_id && (
                        <p role="status" className="rounded-md bg-yellow-50 p-3 text-yellow-900">
                          FireBIM cannot change administrator accounts for you, so you withdraw this
                          app&apos;s access yourself, in your account console under
                          &ldquo;Applications&rdquo;.{' '}
                          <a
                            href={accountConsoleUrl('/applications')}
                            className="font-medium underline"
                          >
                            Open the account console
                          </a>
                        </p>
                      )}
                    </div>
                    <button
                      type="button"
                      className={dangerButtonClass}
                      onClick={() => setWithdrawing(app)}
                    >
                      Withdraw access
                    </button>
                  </div>
                </li>
              ))}
            </ul>
          )}
        </Card>
      </div>

      <ConfirmDialog
        isOpen={!!withdrawing}
        onClose={() => setWithdrawing(null)}
        title={`Withdraw access for ${withdrawing?.name ?? ''}?`}
        description="The app can no longer get access to your FireBIM account, and the access it has now ends within a few minutes. If you use the app again, it has to ask for your permission again."
        confirmLabel="Withdraw access"
        isLoading={withdraw.isPending}
        onConfirm={() => {
          const app = withdrawing;
          if (!app) return;
          withdraw.mutate(app.client_id, {
            onSuccess: () => {
              setWithdrawing(null);
              toast.success(`${app.name} no longer has access to your account.`);
            },
            onError: (error) => {
              setWithdrawing(null);
              if (needsAccountConsole(error)) setInConsole(app);
            },
          });
        }}
      />
    </Layout>
  );
}
