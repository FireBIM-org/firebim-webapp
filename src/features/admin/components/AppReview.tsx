import type { UseQueryResult } from '@tanstack/react-query';

import React, { useState } from 'react';

import type { App, Scope } from '@/api/generated/api.schemas';

import {
  Field,
  dangerButtonClass,
  inputClass,
  primaryButtonClass,
  secondaryButtonClass,
} from '../../developer/components/ui';
import { useApproveApp, useRejectApp, useSuspendApp, useUnsuspendApp } from '../../developer/hooks';
import { approvalScopesOf } from '../../developer/schemas';
import { formatDateTime } from '../format';
import { reviewIsOutdated, reviewRefusalMessage } from '../review-refusals';
import { AdminError } from './AdminLayout';

/**
 * One app's review on the approvals page. The app's details and Suspend (or Unsuspend), the
 * urgent action, never wait for the scope catalog. Approving and rejecting are decisions on a
 * pending request, sent with the `review_version` shown, so a request that changed meanwhile is
 * refused (STALE_REVIEW) and shown again. The editor of the granted scopes and Approve wait for
 * the catalog: approving sends the whole list, which replaces the app's grants. While it loads it
 * says so; on a failure it offers to try again. The API's refusals are explained in place.
 */
export default function AppReviewPanel({
  app,
  scopes,
}: {
  app: App;
  scopes: Pick<UseQueryResult<Scope[]>, 'data' | 'isError' | 'refetch'>;
}) {
  return <AppReview app={app} scopes={scopes} />;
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

function AppReview({
  app,
  scopes,
}: {
  app: App;
  scopes: Pick<UseQueryResult<Scope[]>, 'data' | 'isError' | 'refetch'>;
}) {
  const catalog = scopes.data;
  const requested = catalog ? approvalScopesOf(app.scopes, catalog) : [];
  // Null until the administrator changes the choice: until then it follows the app's grants, from
  // the catalog once that has loaded.
  const [chosen, setChosen] = useState<string[] | null>(null);
  const granted = chosen ?? requested;
  const [note, setNote] = useState('');
  const [noteError, setNoteError] = useState<string | null>(null);
  /** Why the API refused the last approval or rejection, in words. */
  const [refusal, setRefusal] = useState<string | null>(null);
  // Approving and rejecting are decisions on a submitted request, of the version shown here.
  const decidable = app.status === 'pending';
  const approve = useApproveApp();
  const reject = useRejectApp();
  const suspend = useSuspendApp();
  const unsuspend = useUnsuspendApp();
  const busy = approve.isPending || reject.isPending || suspend.isPending || unsuspend.isPending;

  const toggle = (scope: string) =>
    setChosen(granted.includes(scope) ? granted.filter((s) => s !== scope) : [...granted, scope]);

  const onRefused = (error: unknown) => {
    setRefusal(reviewRefusalMessage(error));
    // The queue is read again (useReviewMutation); the choice then follows the current request.
    if (reviewIsOutdated(error)) setChosen(null);
  };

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

      {app.status !== 'suspended' && !decidable && (
        <p className="text-gray-500">
          No approval request is waiting. Approving and rejecting are possible once the developer
          sends one.
        </p>
      )}

      {decidable && (
        <fieldset>
          <legend className="font-medium text-gray-900">Grant approval-required scopes</legend>
          {scopes.isError ? (
            <div className="mt-2">
              <AdminError onRetry={() => void scopes.refetch()}>
                The list of scopes could not be loaded, so the app cannot be approved yet.
              </AdminError>
            </div>
          ) : !catalog ? (
            <p className="mt-1 text-gray-500">Loading the list of scopes...</p>
          ) : requested.length === 0 ? (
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

      {refusal && (
        <p role="alert" className="rounded-md bg-yellow-50 p-3 text-yellow-800">
          {refusal}
        </p>
      )}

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
            {/* Only a submitted request can be decided on (the API refuses the rest). */}
            {decidable && (
              <button
                type="button"
                className={secondaryButtonClass}
                disabled={busy}
                onClick={() => {
                  if (!note.trim()) {
                    setNoteError('Say why the app is rejected.');
                    return;
                  }
                  setRefusal(null);
                  reject.mutate(
                    {
                      appId: app.id,
                      body: { note: note.trim(), review_version: app.review_version },
                    },
                    { onError: onRefused },
                  );
                }}
              >
                Reject
              </button>
            )}
            {decidable && catalog && (
              <button
                type="button"
                className={primaryButtonClass}
                disabled={busy}
                onClick={() => {
                  setRefusal(null);
                  approve.mutate(
                    {
                      appId: app.id,
                      body: {
                        scopes: granted,
                        review_version: app.review_version,
                        ...(note.trim() ? { note: note.trim() } : {}),
                      },
                    },
                    { onError: onRefused },
                  );
                }}
              >
                Approve
              </button>
            )}
          </>
        )}
      </div>
    </div>
  );
}
