import React from 'react';

import type { Organization, Scope, ScopeTier } from '@/api/generated/api.schemas';

import Badge from '../../admin/components/Badge';
import { selectableScopes } from '../schemas';
import { inputClass } from './ui';

const TIER_TITLES: Partial<Record<ScopeTier, string>> = {
  open: 'Open scopes',
  approval: 'Scopes that need approval',
};

/**
 * Checkboxes for the scopes a client may ask for, grouped by tier. First-party-only scopes (the
 * admin scope) are never offered. Approval-required scopes can be chosen but only work once an
 * administrator has approved the app for them.
 */
export const ScopePicker: React.FC<{
  scopes: readonly Scope[];
  value: readonly string[];
  onChange: (next: string[]) => void;
  /** Service accounts cannot be approved: only open scopes. */
  openOnly?: boolean;
  idPrefix: string;
}> = ({ scopes, value, onChange, openOnly = false, idPrefix }) => {
  const offered = selectableScopes(scopes).filter((s) => !openOnly || s.tier === 'open');
  const groups = (['open', 'approval'] as const)
    .map((tier) => ({ tier, items: offered.filter((s) => s.tier === tier) }))
    .filter((group) => group.items.length > 0);
  const selected = new Set(value);

  const toggle = (name: string) => {
    const next = new Set(selected);
    if (next.has(name)) next.delete(name);
    else next.add(name);
    onChange(offered.map((s) => s.name).filter((n) => next.has(n)));
  };

  if (offered.length === 0) return <p className="text-sm text-gray-500">No scopes available.</p>;

  return (
    <div className="space-y-4">
      {groups.map((group) => (
        <fieldset key={group.tier}>
          <legend className="text-xs font-semibold tracking-wide text-gray-500 uppercase">
            {TIER_TITLES[group.tier]}
          </legend>
          <div className="mt-2 space-y-2">
            {group.items.map((scope) => {
              const id = `${idPrefix}-${scope.name}`;
              return (
                <div key={scope.name} className="flex items-start gap-3">
                  <input
                    id={id}
                    type="checkbox"
                    checked={selected.has(scope.name)}
                    onChange={() => toggle(scope.name)}
                    className="mt-0.5 h-4 w-4 rounded border-gray-300 text-orange-600 focus:ring-orange-500"
                  />
                  <label htmlFor={id} className="text-sm">
                    <span className="font-mono text-gray-900">{scope.name}</span>
                    {scope.tier === 'approval' && (
                      <span className="ml-2">
                        <Badge tone="yellow">needs approval</Badge>
                      </span>
                    )}
                    {scope.description && (
                      <span className="block text-gray-500">{scope.description}</span>
                    )}
                  </label>
                </div>
              );
            })}
          </div>
        </fieldset>
      ))}
    </div>
  );
};

/** Who owns a client: the user, or an organization where the user is an organization admin. */
/**
 * The owner of a new app or service account: the user, or an organization they administer. The
 * user's other organizations are listed too, disabled, with the reason in words (a native option
 * cannot hold an icon), so a member who is not an organization admin sees why they are missing.
 * The API refuses them as well. `hint` (what the choice means) gives way to the reason when an
 * organization is locked, so the field shows one hint.
 */
export const OwnerSelect: React.FC<
  {
    organizations: readonly Organization[];
    id: string;
    hint: string;
  } & React.SelectHTMLAttributes<HTMLSelectElement>
> = ({ organizations, id, hint, ...props }) => {
  const locked = organizations.some((org) => !org.is_org_admin);
  const hintId = `${id}-hint`;
  return (
    <>
      <select id={id} className={inputClass} aria-describedby={hintId} {...props}>
        <option value="user">Me (personal)</option>
        {organizations.map((org) =>
          org.is_org_admin ? (
            <option key={org.id} value={`org:${org.id}`}>
              {org.name}
            </option>
          ) : (
            <option key={org.id} value={`org:${org.id}`} disabled>
              {`\u{1F512} ${org.name} (organization admins only)`}
            </option>
          ),
        )}
      </select>
      <p id={hintId} className="mt-1 text-xs text-gray-500">
        {locked
          ? "Only an organization's admins can choose it as the owner. A FireBIM administrator can make you an organization admin."
          : hint}
      </p>
    </>
  );
};
