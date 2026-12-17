// @vitest-environment happy-dom
import { QueryClient, QueryClientProvider } from '@tanstack/react-query';
import { act } from 'react';
import { createRoot, type Root } from 'react-dom/client';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';

import type { App, Scope } from '../../developer/types';

import AppReviewPanel from './AppReview';

const approve = vi.fn(async (_appId: string, _body: unknown) => ({}) as App);
const suspend = vi.fn(async (_appId: string, _note?: string) => ({}) as App);
const unsuspend = vi.fn(async (_appId: string) => ({}) as App);
vi.mock('../../developer/api', async (original) => ({
  ...(await original<typeof import('../../developer/api')>()),
  appReviewApi: {
    approve: (appId: string, body: unknown) => approve(appId, body),
    reject: vi.fn(),
    suspend: (appId: string, note?: string) => suspend(appId, note),
    unsuspend: (appId: string) => unsuspend(appId),
  },
}));

const catalog: Scope[] = [
  { name: 'rules:read', description: 'Read rules', tier: 'open' },
  { name: 'demo:approved', description: 'Demo', tier: 'approval' },
];

const approvedApp = {
  id: 'a1',
  client_id: 'c1',
  name: 'Approved app',
  description: '',
  client_type: 'public',
  redirect_uris: ['https://app.example/cb'],
  web_origins: [],
  post_logout_redirect_uris: [],
  device_flow: false,
  scopes: ['rules:read', 'demo:approved'],
  approved_scopes: ['demo:approved'],
  status: 'approved',
  verified: true,
  user_count: 3,
  user_cap: null,
  owner_type: 'user',
  owner_id: 'u1',
  homepage_url: null,
  privacy_policy_url: null,
  logo_url: null,
  support_contact: null,
  security_contact: null,
  scope_justifications: null,
  review_note: null,
  created_at: '2026-12-17T10:00:00Z',
  updated_at: '2026-12-17T10:00:00Z',
} as unknown as App;

type Catalog = { data: Scope[] | undefined; isError: boolean; refetch: () => Promise<never> };

let root: Root;
let container: HTMLElement;
const client = new QueryClient();

async function render(scopes: Catalog, app = approvedApp) {
  await act(async () =>
    root.render(
      <QueryClientProvider client={client}>
        <AppReviewPanel app={app} scopes={scopes as never} />
      </QueryClientProvider>,
    ),
  );
}
const button = (label: string) =>
  [...container.querySelectorAll('button')].find((b) => b.textContent === label);
const checkbox = () => container.querySelector<HTMLInputElement>('input[type="checkbox"]');

beforeEach(() => {
  (globalThis as { IS_REACT_ACT_ENVIRONMENT?: boolean }).IS_REACT_ACT_ENVIRONMENT = true;
  container = document.createElement('div');
  document.body.appendChild(container);
  root = createRoot(container);
  approve.mockClear();
});

afterEach(async () => {
  await act(async () => root.unmount());
  document.body.innerHTML = '';
});

describe('AppReviewPanel', () => {
  it('waits for the scope catalog, then keeps an approved app’s grants', async () => {
    const refetch = vi.fn();
    await render({ data: undefined, isError: false, refetch } as unknown as Catalog);

    // No editor (and no approval) before the catalog is there.
    expect(container.textContent).toContain('Loading the list of scopes...');
    expect(checkbox()).toBeNull();
    expect(button('Update approval')).toBeUndefined();
    // The urgent action does not wait for the catalog.
    expect(button('Suspend')).toBeDefined();

    await render({ data: catalog, isError: false, refetch } as unknown as Catalog);

    expect(checkbox()?.checked).toBe(true);
    await act(async () => button('Update approval')?.click());
    expect(approve).toHaveBeenCalledWith('a1', { scopes: ['demo:approved'] });
  });

  it('offers a retry and no approval when the catalog cannot be loaded', async () => {
    const refetch = vi.fn();
    await render({ data: undefined, isError: true, refetch } as unknown as Catalog);

    expect(container.querySelector('[role="alert"]')?.textContent).toContain(
      'The list of scopes could not be loaded, so the app cannot be approved yet.',
    );
    expect(button('Update approval')).toBeUndefined();
    expect(button('Approve')).toBeUndefined();
    expect(container.textContent).not.toContain('open scopes only');
    expect(container.textContent).toContain('https://app.example/cb');

    await act(async () => button('Try again')?.click());
    expect(refetch).toHaveBeenCalled();
  });

  it('suspends an app while the catalog is loading or has failed', async () => {
    for (const isError of [false, true]) {
      suspend.mockClear();
      await render({ data: undefined, isError, refetch: vi.fn() } as unknown as Catalog);

      await act(async () => button('Suspend')?.click());

      expect(suspend).toHaveBeenCalledWith('a1', undefined);
    }
  });

  it('unsuspends a suspended app without the catalog', async () => {
    await render(
      { data: undefined, isError: true, refetch: vi.fn() } as unknown as Catalog,
      {
        ...approvedApp,
        status: 'suspended',
      } as App,
    );

    await act(async () => button('Unsuspend')?.click());

    expect(unsuspend).toHaveBeenCalledWith('a1');
  });

  it.each([
    ['pending', true],
    ['unapproved', false],
    ['approved', false],
    ['rejected', false],
  ])('offers Reject for a %s app: %s', async (status, offered) => {
    await render(
      { data: catalog, isError: false, refetch: vi.fn() } as unknown as Catalog,
      { ...approvedApp, status } as App,
    );
    expect(button('Reject') !== undefined).toBe(offered);
  });
});
