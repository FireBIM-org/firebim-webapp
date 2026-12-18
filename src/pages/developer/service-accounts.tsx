import { Dialog, DialogBackdrop, DialogPanel, DialogTitle } from '@headlessui/react';
import { useQuery } from '@tanstack/react-query';
import React, { useState } from 'react';

import type { ServiceAccount } from '../../features/developer/types';

import ConfirmDialog from '../../components/ConfirmDialog';
import { env } from '../../config/env';
import Badge from '../../features/admin/components/Badge';
import { formatRelativeTime } from '../../features/admin/format';
import DeveloperLayout, {
  DeveloperLoading,
} from '../../features/developer/components/DeveloperLayout';
import {
  JWKS_PLACEHOLDER,
  ServiceAccountForm,
} from '../../features/developer/components/ServiceAccountForm';
import {
  Card,
  CopyValue,
  Field,
  LoadError,
  SecretOnce,
  dangerButtonClass,
  inputClass,
  primaryButtonClass,
  secondaryButtonClass,
} from '../../features/developer/components/ui';
import {
  useCreateServiceAccount,
  useDeleteServiceAccount,
  useOrganizations,
  useReplaceKeys,
  useRotateSecret,
  useScopes,
  useServiceAccounts,
} from '../../features/developer/hooks';
import { parseJwks, toServiceAccountCreate } from '../../features/developer/schemas';
import { clientCredentialsSnippet } from '../../features/developer/snippets';
import { useRequireAuth } from '../../hooks/useRequireAuth';
import { getAuthSession } from '../../lib/auth';

interface Shown {
  title: string;
  clientId: string;
  secret?: string | null;
}

/** Service accounts: clients for scripts and servers that act as themselves, not as a user. */
export default function ServiceAccountsPage() {
  const { user } = useRequireAuth();
  const enabled = !!user;
  const accounts = useServiceAccounts(enabled);
  const scopes = useScopes(enabled);
  const organizations = useOrganizations(enabled);
  const create = useCreateServiceAccount();
  const rotate = useRotateSecret();
  const remove = useDeleteServiceAccount();
  const tokenEndpoint = useQuery({
    queryKey: ['oidc', 'token-endpoint'],
    queryFn: async () => (await getAuthSession()?.tokenEndpoint()) ?? '',
    enabled,
    staleTime: Infinity,
    meta: { suppressErrorToast: true },
  });
  const [showForm, setShowForm] = useState(false);
  const [shown, setShown] = useState<Shown | null>(null);
  const [rotating, setRotating] = useState<ServiceAccount | null>(null);
  const [deleting, setDeleting] = useState<ServiceAccount | null>(null);
  const [replacingKeys, setReplacingKeys] = useState<ServiceAccount | null>(null);
  const [snippetFor, setSnippetFor] = useState<string | null>(null);

  if (!user) return <DeveloperLoading />;

  // Until the discovery document has answered: where the token endpoint is listed.
  const endpoint = tokenEndpoint.data || `${env.oidcIssuer}/.well-known/openid-configuration`;

  return (
    <DeveloperLayout
      title="Service accounts"
      description="For scripts, CI jobs and servers that call the API without a user signing in (client credentials). Each one has its own client ID and scopes."
      actions={
        !showForm && (
          <button
            type="button"
            className={primaryButtonClass}
            onClick={() => {
              setShown(null);
              setShowForm(true);
            }}
          >
            New service account
          </button>
        )
      }
    >
      {shown && (
        <SecretOnce
          title={shown.title}
          clientId={shown.clientId}
          secret={shown.secret}
          onDone={() => setShown(null)}
        />
      )}

      {showForm && (
        <Card title="New service account">
          {scopes.data && organizations.data ? (
            <ServiceAccountForm
              scopes={scopes.data}
              organizations={organizations.data}
              isSubmitting={create.isPending}
              onCancel={() => setShowForm(false)}
              onSubmit={async (values) => {
                const account = await create.mutateAsync(toServiceAccountCreate(values));
                setShown({
                  title: `"${account.name}" is created`,
                  clientId: account.client_id,
                  secret: account.client_secret,
                });
                setSnippetFor(account.id);
                setShowForm(false);
              }}
            />
          ) : scopes.isError || organizations.isError ? (
            <LoadError />
          ) : (
            <p className="text-sm text-gray-500">Loading scopes...</p>
          )}
        </Card>
      )}

      <Card title="Your service accounts">
        {accounts.isError ? (
          <LoadError onRetry={() => void accounts.refetch()} />
        ) : !accounts.data ? (
          <p className="text-sm text-gray-500">Loading...</p>
        ) : accounts.data.length === 0 ? (
          <p className="text-sm text-gray-500">You have no service accounts yet.</p>
        ) : (
          <ul className="divide-y divide-gray-100">
            {accounts.data.map((account) => (
              <li key={account.id} className="py-4 first:pt-0 last:pb-0">
                <div className="flex flex-wrap items-start justify-between gap-4">
                  <div className="min-w-0 space-y-1 text-sm">
                    <p className="font-medium text-gray-900">
                      {account.name}{' '}
                      {account.status === 'suspended' ? (
                        <Badge tone="red">Suspended</Badge>
                      ) : (
                        <Badge tone="green">Active</Badge>
                      )}
                      {account.owner_type === 'organization' && (
                        <span className="ml-2 text-xs text-gray-500">organization</span>
                      )}
                    </p>
                    <CopyValue value={account.client_id} label="client ID" />
                    <p className="text-gray-500">
                      {account.auth_method === 'client_secret'
                        ? 'Client secret'
                        : `Key pair: ${account.key_ids.length ? account.key_ids.join(', ') : 'no key id'}`}
                      {' · '}
                      <span className="font-mono">{account.scopes.join(' ') || 'no scopes'}</span>
                      {' · created '}
                      {formatRelativeTime(account.created_at)}
                    </p>
                    {account.auth_method === 'private_key_jwt' && (
                      <p className="text-xs text-gray-500">
                        Replacing keys replaces all of them at once. To change keys without
                        downtime, first upload a set with both the old and the new public key, and
                        remove the old one once nothing signs with it.
                      </p>
                    )}
                  </div>
                  <div className="flex flex-wrap gap-2">
                    <button
                      type="button"
                      className={secondaryButtonClass}
                      onClick={() => setSnippetFor(snippetFor === account.id ? null : account.id)}
                    >
                      How to call the API
                    </button>
                    {account.auth_method === 'client_secret' ? (
                      <button
                        type="button"
                        className={secondaryButtonClass}
                        onClick={() => setRotating(account)}
                      >
                        Rotate secret
                      </button>
                    ) : (
                      <button
                        type="button"
                        className={secondaryButtonClass}
                        onClick={() => setReplacingKeys(account)}
                      >
                        Replace keys
                      </button>
                    )}
                    <button
                      type="button"
                      className={dangerButtonClass}
                      onClick={() => setDeleting(account)}
                    >
                      Delete
                    </button>
                  </div>
                </div>
                {snippetFor === account.id && (
                  <pre className="mt-3 overflow-x-auto rounded-md bg-gray-900 p-4 text-xs text-gray-100">
                    {clientCredentialsSnippet({
                      tokenEndpoint: endpoint,
                      apiHost: env.apiHost,
                      clientId: account.client_id,
                      authMethod: account.auth_method,
                      scopes: account.scopes,
                    })}
                  </pre>
                )}
              </li>
            ))}
          </ul>
        )}
      </Card>

      <ConfirmDialog
        isOpen={!!rotating}
        onClose={() => setRotating(null)}
        title={`Rotate the secret of ${rotating?.name ?? ''}?`}
        description="A new secret is generated and the old one stops working at once. Update every script that uses it."
        confirmLabel="Rotate"
        isLoading={rotate.isPending}
        onConfirm={() => {
          const account = rotating;
          if (!account) return;
          rotate.mutate(account.id, {
            onSuccess: ({ client_secret }) => {
              setRotating(null);
              setShown({
                title: `New secret for "${account.name}"`,
                clientId: account.client_id,
                secret: client_secret,
              });
            },
          });
        }}
      />

      <ConfirmDialog
        isOpen={!!deleting}
        onClose={() => setDeleting(null)}
        title={`Delete ${deleting?.name ?? ''}?`}
        description="The service account is removed and its tokens stop working. This cannot be undone."
        isLoading={remove.isPending}
        onConfirm={() => {
          if (!deleting) return;
          remove.mutate(deleting.id, { onSuccess: () => setDeleting(null) });
        }}
      />

      <ReplaceKeysDialog account={replacingKeys} onClose={() => setReplacingKeys(null)} />
    </DeveloperLayout>
  );
}

/** Replaces a key-pair service account's public keys (e.g. to roll over to a new key). */
function ReplaceKeysDialog({
  account,
  onClose,
}: {
  account: ServiceAccount | null;
  onClose: () => void;
}) {
  const replace = useReplaceKeys();
  const [text, setText] = useState('');
  const [error, setError] = useState<string | null>(null);

  const close = () => {
    setText('');
    setError(null);
    onClose();
  };

  const submit = () => {
    if (!account) return;
    const parsed = parseJwks(text);
    if ('error' in parsed) {
      setError(parsed.error);
      return;
    }
    replace.mutate({ saId: account.id, jwks: parsed.jwks }, { onSuccess: close });
  };

  return (
    <Dialog open={!!account} onClose={close} className="relative z-50">
      <DialogBackdrop className="fixed inset-0 bg-gray-500/75" />
      <div className="fixed inset-0 z-10 w-screen overflow-y-auto">
        <div className="flex min-h-full items-center justify-center p-4">
          <DialogPanel className="w-full max-w-lg rounded-lg bg-white p-6 shadow-xl">
            <DialogTitle as="h3" className="text-base font-semibold text-gray-900">
              Replace the keys of {account?.name}
            </DialogTitle>
            <p className="mt-2 text-sm text-gray-500">
              The keys below replace all current keys. To roll over without downtime, paste a JWKS
              with both the old and the new public key, then remove the old one later.
            </p>
            <div className="mt-4">
              <Field
                label="Public keys (JWK or JWKS)"
                htmlFor="replace-jwks"
                error={error ?? undefined}
              >
                <textarea
                  id="replace-jwks"
                  rows={6}
                  value={text}
                  onChange={(event) => {
                    setText(event.target.value);
                    setError(null);
                  }}
                  className={`${inputClass} font-mono text-xs`}
                  placeholder={JWKS_PLACEHOLDER}
                />
              </Field>
            </div>
            <div className="mt-5 flex justify-end gap-3">
              <button type="button" className={secondaryButtonClass} onClick={close}>
                Cancel
              </button>
              <button
                type="button"
                className={primaryButtonClass}
                disabled={replace.isPending || !text.trim()}
                onClick={submit}
              >
                {replace.isPending ? 'Saving...' : 'Replace keys'}
              </button>
            </div>
          </DialogPanel>
        </div>
      </div>
    </Dialog>
  );
}
