import { renderToStaticMarkup } from 'react-dom/server';
import { describe, expect, it } from 'vitest';

import type { Organization } from '@/api/generated/api.schemas';

import { OwnerSelect } from './ScopePicker';

const acme: Organization = { id: 'o1', name: 'Acme Corp', alias: 'acme', is_org_admin: false };
const beta: Organization = { id: 'o2', name: 'Beta Ltd', alias: 'beta', is_org_admin: true };

describe('OwnerSelect', () => {
  it('offers the organizations the user administers', () => {
    const html = renderToStaticMarkup(
      <OwnerSelect id="owner" organizations={[beta]} hint="General hint." />,
    );

    expect(html).toContain('<option value="user">Me (personal)</option>');
    expect(html).toContain('<option value="org:o2">Beta Ltd</option>');
    expect(html).not.toContain('organization admins only');
    expect(html).toContain('aria-describedby="owner-hint"');
    expect(html).toContain(
      '<p id="owner-hint" class="mt-1 text-xs text-gray-500">General hint.</p>',
    );
  });

  it('shows the others locked, with the reason in words and a hint on who can grant it', () => {
    const html = renderToStaticMarkup(
      <OwnerSelect id="owner" organizations={[acme, beta]} hint="General hint." />,
    );

    expect(html).toContain(
      '<option value="org:o1" disabled="">🔒 Acme Corp (organization admins only)</option>',
    );
    expect(html).toContain('aria-describedby="owner-hint"');
    expect(html).toContain(
      '<p id="owner-hint" class="mt-1 text-xs text-gray-500">Only an organization&#x27;s admins can choose it as the owner. A FireBIM administrator can make you an organization admin.</p>',
    );
    // One hint: the reason replaces the general one.
    expect(html).not.toContain('General hint.');
  });
});
