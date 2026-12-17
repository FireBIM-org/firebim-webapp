import React, { useState } from 'react';

import type { AppStatus } from '../../features/developer/types';

import AdminLayout, {
  AdminError,
  AdminLoading,
  AdminSection,
} from '../../features/admin/components/AdminLayout';
import AppReviewPanel from '../../features/admin/components/AppReview';
import {
  AppStatusBadge,
  Field,
  dangerButtonClass,
  formatUsers,
  inputClass,
  secondaryButtonClass,
} from '../../features/developer/components/ui';
import {
  useReviewApps,
  useScopes,
  useSetServiceAccountSuspended,
} from '../../features/developer/hooks';
import { sortForReview } from '../../features/developer/schemas';
import { useRequireAdmin } from '../../hooks/useRequireAdmin';

const FILTERS: Array<{ value: AppStatus | 'all'; label: string }> = [
  { value: 'pending', label: 'Pending' },
  { value: 'all', label: 'All' },
  { value: 'unapproved', label: 'Unapproved' },
  { value: 'approved', label: 'Approved' },
  { value: 'rejected', label: 'Rejected' },
  { value: 'suspended', label: 'Suspended' },
];

/** The approval queue: review third-party apps, approve or reject them, suspend misbehaving ones. */
export default function AdminApprovalsPage() {
  const { user } = useRequireAdmin();
  const [status, setStatus] = useState<AppStatus | 'all'>('pending');
  const apps = useReviewApps(status, !!user);
  const scopes = useScopes(!!user);
  const [openId, setOpenId] = useState<string | null>(null);

  if (!user) return <AdminLoading />;

  const list = apps.data ? sortForReview(apps.data) : [];

  return (
    <AdminLayout
      title="App approvals"
      description="Third-party apps registered on the developer page. Approval lifts the user cap, removes the “unverified” warning and grants the approval-required scopes chosen here."
    >
      <div className="space-y-8">
        <div className="flex flex-wrap gap-2" role="tablist" aria-label="Status">
          {FILTERS.map((filter) => (
            <button
              key={filter.value}
              type="button"
              role="tab"
              aria-selected={status === filter.value}
              onClick={() => setStatus(filter.value)}
              className={
                status === filter.value
                  ? 'rounded-full bg-orange-600 px-3 py-1 text-sm font-medium text-white'
                  : 'rounded-full bg-white px-3 py-1 text-sm font-medium text-gray-700 ring-1 ring-gray-300 hover:bg-gray-50'
              }
            >
              {filter.label}
            </button>
          ))}
        </div>

        {apps.isError ? (
          <AdminError onRetry={() => void apps.refetch()} />
        ) : !apps.data ? (
          <p className="text-sm text-gray-500">Loading...</p>
        ) : list.length === 0 ? (
          <p className="text-sm text-gray-500">No apps with this status.</p>
        ) : (
          <ul className="space-y-4">
            {list.map((app) => (
              <li key={app.id} className="overflow-hidden rounded-lg bg-white shadow">
                <button
                  type="button"
                  className="flex w-full flex-wrap items-center justify-between gap-4 px-4 py-4 text-left sm:px-6"
                  aria-expanded={openId === app.id}
                  onClick={() => setOpenId(openId === app.id ? null : app.id)}
                >
                  <span className="min-w-0">
                    <span className="block font-medium text-gray-900">{app.name}</span>
                    <span className="block font-mono text-xs text-gray-500">{app.client_id}</span>
                  </span>
                  <span className="flex items-center gap-3 text-sm text-gray-500">
                    {formatUsers(app.user_count, app.user_cap)}
                    <AppStatusBadge status={app.status} />
                  </span>
                </button>
                {openId === app.id && (
                  <div className="border-t border-gray-200 px-4 py-5 sm:px-6">
                    <AppReviewPanel app={app} scopes={scopes} />
                  </div>
                )}
              </li>
            ))}
          </ul>
        )}

        <ServiceAccountSuspension />
      </div>
    </AdminLayout>
  );
}

/** Suspends or reinstates a service account by its ID (there is no list of all of them). */
function ServiceAccountSuspension() {
  const [saId, setSaId] = useState('');
  const [done, setDone] = useState<string | null>(null);
  const setSuspended = useSetServiceAccountSuspended();

  const run = (suspended: boolean) => {
    const id = saId.trim();
    if (!id) return;
    setSuspended.mutate(
      { saId: id, suspended },
      {
        onSuccess: (account) =>
          setDone(`${account.name} (${account.client_id}) is now ${account.status}.`),
      },
    );
  };

  return (
    <AdminSection
      title="Service accounts"
      description="Suspension disables the client and revokes its tokens."
    >
      <div className="flex flex-wrap items-end gap-3">
        <div className="min-w-64 flex-1">
          <Field label="Service account ID" htmlFor="sa-suspend-id">
            <input
              id="sa-suspend-id"
              value={saId}
              onChange={(event) => {
                setSaId(event.target.value);
                setDone(null);
              }}
              className={`${inputClass} font-mono`}
            />
          </Field>
        </div>
        <button
          type="button"
          className={dangerButtonClass}
          disabled={setSuspended.isPending || !saId.trim()}
          onClick={() => run(true)}
        >
          Suspend
        </button>
        <button
          type="button"
          className={secondaryButtonClass}
          disabled={setSuspended.isPending || !saId.trim()}
          onClick={() => run(false)}
        >
          Unsuspend
        </button>
      </div>
      {done && (
        <p role="status" className="mt-3 text-sm text-gray-700">
          {done}
        </p>
      )}
    </AdminSection>
  );
}
