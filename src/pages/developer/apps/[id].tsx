import { useRouter } from 'next/router';
import React, { useState } from 'react';

import BackLink from '../../../components/BackLink';
import ConfirmDialog from '../../../components/ConfirmDialog';
import { formatDateTime } from '../../../features/admin/format';
import { AppForm } from '../../../features/developer/components/AppForm';
import { ApprovalRequestForm } from '../../../features/developer/components/ApprovalRequestForm';
import DeveloperLayout, {
  DeveloperLoading,
} from '../../../features/developer/components/DeveloperLayout';
import {
  AppStatusBadge,
  Card,
  CopyValue,
  LoadError,
  SecretOnce,
  dangerButtonClass,
  formatUsers,
  secondaryButtonClass,
} from '../../../features/developer/components/ui';
import {
  useApp,
  useDeleteApp,
  useOrganizations,
  useRequestApproval,
  useRotateAppSecret,
  useScopes,
  useUpdateApp,
} from '../../../features/developer/hooks';
import {
  appToFormValues,
  approvalScopesOf,
  canRequestApproval,
  httpCallbacks,
  materialChanges,
  toAppUpdate,
} from '../../../features/developer/schemas';
import { useRequireAuth } from '../../../hooks/useRequireAuth';

/** "a", "a and b", "a, b and c". */
function joinList(items: readonly string[]): string {
  return items.length <= 1
    ? (items[0] ?? '')
    : `${items.slice(0, -1).join(', ')} and ${items.at(-1)}`;
}

const List: React.FC<{ items: readonly string[] }> = ({ items }) =>
  items.length === 0 ? (
    <span className="text-gray-400">none</span>
  ) : (
    <ul className="space-y-0.5 font-mono text-xs">
      {items.map((item) => (
        <li key={item} className="break-all">
          {item}
        </li>
      ))}
    </ul>
  );

export default function DeveloperAppPage() {
  const { user } = useRequireAuth();
  const router = useRouter();
  const appId = typeof router.query.id === 'string' ? router.query.id : undefined;
  const enabled = !!user;
  const { data: app, isError, refetch } = useApp(appId, enabled);
  const scopes = useScopes(enabled);
  const organizations = useOrganizations(enabled);
  const updateApp = useUpdateApp(appId ?? '');
  const requestApproval = useRequestApproval(appId ?? '');
  const deleteApp = useDeleteApp();
  const rotateSecret = useRotateAppSecret(appId ?? '');
  const [confirmRotate, setConfirmRotate] = useState(false);
  const [newSecret, setNewSecret] = useState<string | null>(null);
  const [editing, setEditing] = useState(false);
  const [confirmDelete, setConfirmDelete] = useState(false);
  /** An edit of an approved app that sends it back to review, waiting for the developer's yes. */
  const [toReview, setToReview] = useState<{
    update: ReturnType<typeof toAppUpdate>;
    changes: string[];
  } | null>(null);

  if (!user) return <DeveloperLoading />;

  if (isError) {
    return (
      <DeveloperLayout title="App">
        <BackLink href="/developer">&larr; Back to apps</BackLink>
        <LoadError onRetry={() => void refetch()} />
      </DeveloperLayout>
    );
  }
  if (!app || !scopes.data) return <DeveloperLoading />;

  const approvalScopes = approvalScopesOf(app.scopes, scopes.data);
  const pendingApproval = approvalScopes.filter((s) => !app.approved_scopes.includes(s));

  return (
    <DeveloperLayout
      title={app.name}
      description={app.description || undefined}
      actions={
        <>
          {!editing && (
            <button type="button" className={secondaryButtonClass} onClick={() => setEditing(true)}>
              Edit
            </button>
          )}
          {app.client_type === 'confidential' && (
            <button
              type="button"
              className={secondaryButtonClass}
              onClick={() => setConfirmRotate(true)}
            >
              New client secret
            </button>
          )}
          <button
            type="button"
            className={dangerButtonClass}
            onClick={() => setConfirmDelete(true)}
          >
            Delete
          </button>
        </>
      }
    >
      <BackLink href="/developer">&larr; Back to apps</BackLink>

      {newSecret && (
        <SecretOnce
          title={`New client secret for "${app.name}"`}
          clientId={app.client_id}
          secret={newSecret}
          onDone={() => setNewSecret(null)}
        />
      )}

      <Card title="Overview">
        <dl className="grid grid-cols-1 gap-x-6 gap-y-4 text-sm sm:grid-cols-2 lg:grid-cols-3">
          <div>
            <dt className="text-gray-500">Client ID</dt>
            <dd className="mt-1">
              <CopyValue value={app.client_id} label="client ID" />
            </dd>
          </div>
          <div>
            <dt className="text-gray-500">Status</dt>
            <dd className="mt-1 flex items-center gap-2">
              <AppStatusBadge status={app.status} />
              {!app.verified && (
                <span className="text-xs text-gray-500">
                  users see an &ldquo;unverified&rdquo; warning
                </span>
              )}
            </dd>
          </div>
          <div>
            <dt className="text-gray-500">Users</dt>
            <dd className="mt-1 text-gray-900">{formatUsers(app.user_count, app.user_cap)}</dd>
          </div>
          <div>
            <dt className="text-gray-500">Client type</dt>
            <dd className="mt-1 text-gray-900">
              {app.client_type}
              {app.device_flow && ', device flow'}
            </dd>
          </div>
          <div>
            <dt className="text-gray-500">Scopes asked for</dt>
            <dd className="mt-1">
              <List items={app.scopes} />
            </dd>
          </div>
          <div>
            <dt className="text-gray-500">Approved scopes</dt>
            <dd className="mt-1">
              <List items={app.approved_scopes} />
            </dd>
          </div>
          <div>
            <dt className="text-gray-500">Redirect URIs</dt>
            <dd className="mt-1">
              <List items={app.redirect_uris} />
            </dd>
          </div>
          <div>
            <dt className="text-gray-500">Web origins</dt>
            <dd className="mt-1">
              <List items={app.web_origins} />
            </dd>
          </div>
          <div>
            <dt className="text-gray-500">Registered</dt>
            <dd className="mt-1 text-gray-900">{formatDateTime(app.created_at)}</dd>
          </div>
        </dl>
        {app.review_note && (
          <div className="mt-4 rounded-md bg-gray-50 p-3 text-sm text-gray-700">
            <span className="font-medium">Note from the review:</span> {app.review_note}
          </div>
        )}
        {pendingApproval.length > 0 && app.status !== 'pending' && (
          <p className="mt-4 text-sm text-yellow-800">
            Not usable until approved:{' '}
            <span className="font-mono">{pendingApproval.join(', ')}</span>
          </p>
        )}
      </Card>

      {editing && organizations.data && (
        <Card
          title="Edit app"
          description={
            app.status === 'approved'
              ? 'Changing the name, logo, homepage, privacy policy, redirect URIs, post-logout redirect URIs or web origins sends the app back to review.'
              : undefined
          }
        >
          <AppForm
            mode="edit"
            defaultValues={appToFormValues(app)}
            scopes={scopes.data}
            organizations={organizations.data}
            isSubmitting={updateApp.isPending}
            onCancel={() => setEditing(false)}
            onSubmit={async (values) => {
              const update = toAppUpdate(values);
              const changes = app.status === 'approved' ? materialChanges(app, update) : [];
              if (changes.length > 0) {
                setToReview({ update, changes });
                return;
              }
              await updateApp.mutateAsync(update);
              setEditing(false);
            }}
          />
        </Card>
      )}

      {app.status === 'pending' && !canRequestApproval(app, scopes.data) && (
        <Card title="Approval">
          <p className="text-sm text-gray-700">
            The approval request is waiting for review by a FireBIM administrator.
          </p>
        </Card>
      )}
      {app.status === 'suspended' && (
        <Card title="Suspended">
          <p className="text-sm text-gray-700">
            The app is suspended: it cannot sign anyone in and its tokens were revoked. Contact
            FireBIM support to resolve this.
          </p>
        </Card>
      )}
      {canRequestApproval(app, scopes.data) && (
        <Card
          title="Request approval"
          description={
            app.status === 'approved' || app.status === 'pending'
              ? 'The app asks for a scope that needs approval. Send a request for it: a FireBIM administrator reviews it by hand before the scope works.'
              : app.status === 'unapproved' && app.approved_scopes.length > 0
                ? 'The reviewed details of the app changed, so it needs a new review. A FireBIM administrator reviews the request by hand.'
                : 'A FireBIM administrator reviews the request by hand. No audit or penetration test is needed.'
          }
        >
          {app.client_type === 'confidential' && httpCallbacks(app).length > 0 && (
            <p role="alert" className="mb-4 rounded-md bg-yellow-50 p-3 text-sm text-yellow-800">
              A confidential app is approved only with HTTPS redirect and post-logout URIs. Replace{' '}
              <span className="font-mono">{joinList(httpCallbacks(app))}</span> with HTTPS addresses
              before you send the request.
            </p>
          )}
          <ApprovalRequestForm
            app={app}
            approvalScopes={approvalScopes}
            isSubmitting={requestApproval.isPending}
            onSubmit={(body) => requestApproval.mutateAsync(body)}
          />
        </Card>
      )}

      <ConfirmDialog
        isOpen={confirmRotate}
        onClose={() => setConfirmRotate(false)}
        title={`Issue a new client secret for ${app.name}?`}
        description="The current secret stops working immediately: until your server uses the new one, it cannot sign anyone in or renew their tokens. The new secret is shown once."
        confirmLabel="Issue new secret"
        isLoading={rotateSecret.isPending}
        onConfirm={() =>
          rotateSecret.mutate(undefined, {
            onSuccess: ({ client_secret }) => {
              setConfirmRotate(false);
              setNewSecret(client_secret);
            },
          })
        }
      />

      <ConfirmDialog
        isOpen={toReview !== null}
        onClose={() => setToReview(null)}
        title={`Send ${app.name} back to review?`}
        description={`You changed ${joinList(toReview?.changes ?? [])}. The app then needs a new approval request and a FireBIM administrator's approval: until then it is unverified, users see a warning, the user cap applies and the scopes that need approval stop working.${
          toReview && app.client_type === 'confidential' && httpCallbacks(toReview.update).length
            ? ` A confidential app is approved only with HTTPS redirect and post-logout URIs, so it cannot be approved again with ${joinList(httpCallbacks(toReview.update))}.`
            : ''
        }`}
        confirmLabel="Save and send to review"
        cancelLabel="Keep editing"
        isLoading={updateApp.isPending}
        onConfirm={() => {
          if (!toReview) return;
          updateApp.mutate(toReview.update, {
            onSuccess: () => {
              setToReview(null);
              setEditing(false);
            },
          });
        }}
      />

      <ConfirmDialog
        isOpen={confirmDelete}
        onClose={() => setConfirmDelete(false)}
        title={`Delete ${app.name}?`}
        description="The client is removed from FireBIM: nobody can sign in to the app any more and its tokens stop working. This cannot be undone."
        isLoading={deleteApp.isPending}
        onConfirm={() =>
          deleteApp.mutate(app.id, {
            onSuccess: () => {
              setConfirmDelete(false);
              void router.push('/developer');
            },
          })
        }
      />
    </DeveloperLayout>
  );
}
