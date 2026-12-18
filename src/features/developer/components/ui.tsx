import { ClipboardDocumentIcon, ExclamationTriangleIcon } from '@heroicons/react/24/outline';
import React, { ReactNode, useState } from 'react';

import type { AppStatus } from '@/api/generated/api.schemas';

import Badge, { type BadgeTone } from '../../admin/components/Badge';

export const inputClass =
  'block w-full rounded-md border-0 px-3 py-1.5 text-sm text-gray-900 shadow-sm ring-1 ring-gray-300 ring-inset placeholder:text-gray-400 focus:ring-2 focus:ring-orange-500 focus:ring-inset disabled:bg-gray-50 disabled:text-gray-500';

export const primaryButtonClass =
  'inline-flex items-center justify-center rounded-md bg-orange-600 px-3 py-2 text-sm font-semibold text-white shadow-sm hover:bg-orange-700 disabled:opacity-50';

export const secondaryButtonClass =
  'inline-flex items-center justify-center rounded-md bg-white px-3 py-2 text-sm font-semibold text-gray-900 shadow-sm ring-1 ring-gray-300 ring-inset hover:bg-gray-50 disabled:opacity-50';

export const dangerButtonClass =
  'inline-flex items-center justify-center rounded-md bg-white px-3 py-2 text-sm font-semibold text-red-700 shadow-sm ring-1 ring-red-300 ring-inset hover:bg-red-50 disabled:opacity-50';

/** A labelled form field with an optional hint and its validation error. */
export const Field: React.FC<{
  label: string;
  htmlFor?: string;
  hint?: ReactNode;
  error?: string;
  children: ReactNode;
}> = ({ label, htmlFor, hint, error, children }) => (
  <div>
    <label htmlFor={htmlFor} className="block text-sm font-medium text-gray-900">
      {label}
    </label>
    <div className="mt-1">{children}</div>
    {hint && !error && <p className="mt-1 text-xs text-gray-500">{hint}</p>}
    {error && (
      <p role="alert" className="mt-1 text-xs text-red-600">
        {error}
      </p>
    )}
  </div>
);

/** A white card section with a heading. */
export const Card: React.FC<{
  title: string;
  description?: ReactNode;
  actions?: ReactNode;
  children: ReactNode;
}> = ({ title, description, actions, children }) => (
  <section className="overflow-hidden rounded-lg bg-white shadow">
    <div className="flex items-start justify-between gap-4 border-b border-gray-200 px-4 py-4 sm:px-6">
      <div>
        <h2 className="text-lg leading-6 font-medium text-gray-900">{title}</h2>
        {description && <p className="mt-1 text-sm text-gray-500">{description}</p>}
      </div>
      {actions}
    </div>
    <div className="px-4 py-5 sm:px-6">{children}</div>
  </section>
);

const STATUS: Record<AppStatus, { label: string; tone: BadgeTone }> = {
  unapproved: { label: 'Unapproved', tone: 'gray' },
  pending: { label: 'Pending review', tone: 'yellow' },
  approved: { label: 'Approved', tone: 'green' },
  rejected: { label: 'Rejected', tone: 'red' },
  suspended: { label: 'Suspended', tone: 'red' },
};

export const AppStatusBadge: React.FC<{ status: AppStatus }> = ({ status }) => (
  <Badge tone={STATUS[status]?.tone ?? 'gray'}>{STATUS[status]?.label ?? status}</Badge>
);

/** "12 of 25 users" for unapproved apps, "12 users" without a cap. */
export function formatUsers(count: number, cap: number | null): string {
  const users = `${count} ${count === 1 ? 'user' : 'users'}`;
  return cap == null ? users : `${count} of ${cap} users`;
}

/** A value with a copy button, for client ids and snippets. */
export const CopyValue: React.FC<{ value: string; label: string }> = ({ value, label }) => {
  const [copied, setCopied] = useState(false);
  const copy = async () => {
    try {
      await navigator.clipboard.writeText(value);
      setCopied(true);
      window.setTimeout(() => setCopied(false), 1500);
    } catch {
      setCopied(false);
    }
  };
  return (
    <div className="flex items-center gap-2">
      <code className="rounded bg-gray-100 px-2 py-1 font-mono text-sm break-all text-gray-900">
        {value}
      </code>
      <button
        type="button"
        onClick={() => void copy()}
        className="text-gray-500 hover:text-gray-700"
        aria-label={`Copy ${label}`}
        title={copied ? 'Copied' : `Copy ${label}`}
      >
        <ClipboardDocumentIcon className="h-5 w-5" aria-hidden="true" />
      </button>
      {copied && <span className="text-xs text-gray-500">Copied</span>}
    </div>
  );
};

/** A client secret, shown once: it is not stored in the app and cannot be shown again. */
export const SecretOnce: React.FC<{
  clientId: string;
  secret?: string | null;
  onDone: () => void;
  title?: string;
}> = ({ clientId, secret, onDone, title = 'Client credentials' }) => (
  <div className="rounded-md border border-yellow-300 bg-yellow-50 p-4" role="status">
    <div className="flex gap-3">
      <ExclamationTriangleIcon className="h-5 w-5 flex-none text-yellow-600" aria-hidden="true" />
      <div className="min-w-0 flex-1 space-y-3 text-sm text-yellow-900">
        <p className="font-medium">{title}</p>
        <div>
          <p className="text-xs text-yellow-800">Client ID</p>
          <CopyValue value={clientId} label="client ID" />
        </div>
        {secret && (
          <div>
            <p className="text-xs text-yellow-800">Client secret</p>
            <CopyValue value={secret} label="client secret" />
            <p className="mt-2">
              Copy the secret now. It is shown only once; FireBIM does not keep a copy you can see
              again. Store it like a password, never in a browser or desktop app.
            </p>
          </div>
        )}
        <button type="button" onClick={onDone} className={secondaryButtonClass}>
          {secret ? 'I have stored the secret' : 'Done'}
        </button>
      </div>
    </div>
  </div>
);

/** Shown when a query failed (the global handler has already shown a toast). */
export const LoadError: React.FC<{ onRetry?: () => void; children?: ReactNode }> = ({
  onRetry,
  children = 'Could not load this data.',
}) => (
  <div role="alert" className="rounded-md bg-red-50 p-4 text-sm text-red-700">
    {children}
    {onRetry && (
      <button
        type="button"
        onClick={onRetry}
        className="ml-3 font-medium text-red-800 underline hover:text-red-900"
      >
        Try again
      </button>
    )}
  </div>
);
