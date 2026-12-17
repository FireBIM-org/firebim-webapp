import React from 'react';

import type { Organization, Scope, ScopeTier } from '@/api/generated/model';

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
export const OwnerSelect: React.FC<
  {
    organizations: readonly Organization[];
    id: string;
  } & React.SelectHTMLAttributes<HTMLSelectElement>
> = ({ organizations, id, ...props }) => (
  <select id={id} className={inputClass} {...props}>
    <option value="user">Me (personal)</option>
    {organizations
      .filter((org) => org.is_org_admin)
      .map((org) => (
        <option key={org.id} value={`org:${org.id}`}>
          {org.name}
        </option>
      ))}
  </select>
);
