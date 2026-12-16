import React, { useState } from 'react';

import type { App, AppStatus, Scope } from '../../features/developer/types';

import AdminLayout, {
  AdminError,
  AdminLoading,
  AdminSection,
} from '../../features/admin/components/AdminLayout';
import { formatDateTime } from '../../features/admin/format';
import {
  AppStatusBadge,
  Field,
  dangerButtonClass,
  formatUsers,
  inputClass,
  primaryButtonClass,
  secondaryButtonClass,
} from '../../features/developer/components/ui';
import {
  useApproveApp,
  useRejectApp,
  useReviewApps,
  useScopes,
  useSetServiceAccountSuspended,
  useSuspendApp,
  useUnsuspendApp,
} from '../../features/developer/hooks';
import { approvalScopesOf, sortForReview } from '../../features/developer/schemas';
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
                    <AppReview app={app} scopes={scopes.data ?? []} />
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

const Row: React.FC<{ label: string; children: React.ReactNode }> = ({ label, children }) => (
  <div>
    <dt className="text-gray-500">{label}</dt>
    <dd className="mt-1 break-words text-gray-900">{children}</dd>
  </div>
);

const Values: React.FC<{ items: readonly string[] }> = ({ items }) =>
  items.length ? (
    <span className="font-mono text-xs">{items.join(', ')}</span>
  ) : (
    <span className="text-gray-400">none</span>
  );

function AppReview({ app, scopes }: { app: App; scopes: readonly Scope[] }) {
  const requested = approvalScopesOf(app.scopes, scopes);
  const [granted, setGranted] = useState<string[]>(
    app.status === 'approved'
      ? app.approved_scopes.filter((s) => requested.includes(s))
      : requested,
  );
  const [note, setNote] = useState('');
  const [noteError, setNoteError] = useState<string | null>(null);
  const approve = useApproveApp();
  const reject = useRejectApp();
  const suspend = useSuspendApp();
  const unsuspend = useUnsuspendApp();
  const busy = approve.isPending || reject.isPending || suspend.isPending || unsuspend.isPending;

  const toggle = (scope: string) =>
    setGranted((current) =>
      current.includes(scope) ? current.filter((s) => s !== scope) : [...current, scope],
    );

  return (
    <div className="space-y-6 text-sm">
      <dl className="grid grid-cols-1 gap-x-6 gap-y-4 sm:grid-cols-2 lg:grid-cols-3">
        <Row label="Owner">
          {app.owner_type} <span className="font-mono text-xs">{app.owner_id}</span>
        </Row>
        <Row label="Client type">
          {app.client_type}
          {app.device_flow && ', device flow'}
        </Row>
        <Row label="Registered">{formatDateTime(app.created_at)}</Row>
        <Row label="Description">{app.description || '—'}</Row>
        <Row label="Homepage">{app.homepage_url || '—'}</Row>
        <Row label="Privacy policy">{app.privacy_policy_url || '—'}</Row>
        <Row label="Support contact">{app.support_contact || '—'}</Row>
        <Row label="Security contact">{app.security_contact || '—'}</Row>
        <Row label="Logo">{app.logo_url || '—'}</Row>
        <Row label="Redirect URIs">
          <Values items={app.redirect_uris} />
        </Row>
        <Row label="Web origins">
          <Values items={app.web_origins} />
        </Row>
        <Row label="Scopes asked for">
          <Values items={app.scopes} />
        </Row>
        <Row label="Approved scopes">
          <Values items={app.approved_scopes} />
        </Row>
        {app.review_note && <Row label="Last review note">{app.review_note}</Row>}
      </dl>

      {app.scope_justifications && Object.keys(app.scope_justifications).length > 0 && (
        <div>
          <h3 className="font-medium text-gray-900">Scope justifications</h3>
          <dl className="mt-2 space-y-2">
            {Object.entries(app.scope_justifications).map(([scope, text]) => (
              <div key={scope}>
                <dt className="font-mono text-xs text-gray-500">{scope}</dt>
                <dd className="text-gray-900">{text}</dd>
              </div>
            ))}
          </dl>
        </div>
      )}

      {app.status !== 'suspended' && (
        <fieldset>
          <legend className="font-medium text-gray-900">Grant approval-required scopes</legend>
          {requested.length === 0 ? (
            <p className="mt-1 text-gray-500">The app asks for open scopes only.</p>
          ) : (
            <div className="mt-2 space-y-2">
              {requested.map((scope) => (
                <label key={scope} className="flex items-center gap-3">
                  <input
                    type="checkbox"
                    checked={granted.includes(scope)}
                    onChange={() => toggle(scope)}
                    className="h-4 w-4 rounded border-gray-300 text-orange-600 focus:ring-orange-500"
                  />
                  <span className="font-mono text-xs">{scope}</span>
                </label>
              ))}
            </div>
          )}
        </fieldset>
      )}

      <Field
        label="Note to the developer"
        htmlFor={`note-${app.id}`}
        hint="Required to reject; optional otherwise."
        error={noteError ?? undefined}
      >
        <textarea
          id={`note-${app.id}`}
          rows={2}
          value={note}
          onChange={(event) => {
            setNote(event.target.value);
            setNoteError(null);
          }}
          className={inputClass}
        />
      </Field>

      <div className="flex flex-wrap justify-end gap-3">
        {app.status === 'suspended' ? (
          <button
            type="button"
            className={primaryButtonClass}
            disabled={busy}
            onClick={() => unsuspend.mutate(app.id)}
          >
            Unsuspend
          </button>
        ) : (
          <>
            <button
              type="button"
              className={dangerButtonClass}
              disabled={busy}
              onClick={() => suspend.mutate({ appId: app.id, note: note.trim() || undefined })}
            >
              Suspend
            </button>
            {app.status !== 'rejected' && app.status !== 'approved' && (
              <button
                type="button"
                className={secondaryButtonClass}
                disabled={busy}
                onClick={() => {
                  if (!note.trim()) {
                    setNoteError('Say why the app is rejected.');
                    return;
                  }
                  reject.mutate({ appId: app.id, note: note.trim() });
                }}
              >
                Reject
              </button>
            )}
            <button
              type="button"
              className={primaryButtonClass}
              disabled={busy}
              onClick={() =>
                approve.mutate({
                  appId: app.id,
                  body: { scopes: granted, ...(note.trim() ? { note: note.trim() } : {}) },
                })
              }
            >
              {app.status === 'approved' ? 'Update approval' : 'Approve'}
            </button>
          </>
        )}
      </div>
    </div>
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
