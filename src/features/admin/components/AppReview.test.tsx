// @vitest-environment happy-dom
import { QueryClient, QueryClientProvider } from '@tanstack/react-query';
import { AxiosError, AxiosHeaders } from 'axios';
import { act } from 'react';
import { createRoot, type Root } from 'react-dom/client';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';

import type { App, Scope } from '@/api/generated/model';

import AppReviewPanel from './AppReview';

const approve = vi.fn(async (_appId: string, _body: unknown) => ({}) as App);
const reject = vi.fn(async (_appId: string, _body: unknown) => ({}) as App);
const suspend = vi.fn(async (_appId: string, _body: unknown) => ({}) as App);
const unsuspend = vi.fn(async (_appId: string) => ({}) as App);
vi.mock('@/api/generated/admin/admin', async (original) => ({
  ...(await original<typeof import('@/api/generated/admin/admin')>()),
  postAdminAppsByAppIdApprove: (appId: string, body: unknown) => approve(appId, body),
  postAdminAppsByAppIdReject: (appId: string, body: unknown) => reject(appId, body),
  postAdminAppsByAppIdSuspend: (appId: string, body: unknown) => suspend(appId, body),
  postAdminAppsByAppIdUnsuspend: (appId: string) => unsuspend(appId),
}));

const catalog: Scope[] = [
  { name: 'rules:read', description: 'Read rules', tier: 'open' },
  { name: 'demo:approved', description: 'Demo', tier: 'approval' },
];

/** Approved before, now with a request waiting (pending). */
const pendingApp = {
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
  status: 'pending',
  verified: true,
  review_version: 4,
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

async function render(scopes: Catalog, app = pendingApp) {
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
  approve.mockReset();
  reject.mockReset();
  suspend.mockClear();
  unsuspend.mockClear();
});

afterEach(async () => {
  await act(async () => root.unmount());
  document.body.innerHTML = '';
});

const refused = (status: number, code: string) =>
  new AxiosError('refused', String(status), undefined, null, {
    status,
    statusText: String(status),
    data: { code, detail: code },
    headers: {},
    config: { headers: new AxiosHeaders() },
  });
const loaded = () => ({ data: catalog, isError: false, refetch: vi.fn() }) as unknown as Catalog;
const textarea = () => container.querySelector('textarea');

describe('AppReviewPanel', () => {
  it('waits for the scope catalog, then approves the request with the version shown', async () => {
    const refetch = vi.fn();
    await render({ data: undefined, isError: false, refetch } as unknown as Catalog);

    // No editor (and no approval) before the catalog is there; the urgent action is.
    expect(container.textContent).toContain('Loading the list of scopes...');
    expect(checkbox()).toBeNull();
    expect(button('Approve')).toBeUndefined();
    expect(button('Suspend')).toBeDefined();

    await render({ data: catalog, isError: false, refetch } as unknown as Catalog);

    expect(checkbox()?.checked).toBe(true);
    await act(async () => button('Approve')?.click());
    expect(approve).toHaveBeenCalledWith('a1', { scopes: ['demo:approved'], review_version: 4 });
  });

  it('offers a retry and no approval when the catalog cannot be loaded', async () => {
    const refetch = vi.fn();
    await render({ data: undefined, isError: true, refetch } as unknown as Catalog);

    expect(container.querySelector('[role="alert"]')?.textContent).toContain(
      'The list of scopes could not be loaded, so the app cannot be approved yet.',
    );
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

      expect(suspend).toHaveBeenCalledWith('a1', {});
    }
  });

  it('unsuspends a suspended app without the catalog', async () => {
    await render(
      { data: undefined, isError: true, refetch: vi.fn() } as unknown as Catalog,
      {
        ...pendingApp,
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
  ])('offers Approve and Reject for a %s app: %s', async (status, offered) => {
    await render(loaded(), { ...pendingApp, status } as App);

    expect(button('Approve') !== undefined).toBe(offered);
    expect(button('Reject') !== undefined).toBe(offered);
    expect(button('Update approval')).toBeUndefined();
    expect(container.textContent.includes('No approval request is waiting.')).toBe(!offered);
  });

  it('rejects with the note and the version shown', async () => {
    await render(loaded());
    await act(async () => {
      const area = textarea();
      if (!area) return;
      const setter = Object.getOwnPropertyDescriptor(HTMLTextAreaElement.prototype, 'value')?.set;
      setter?.call(area, 'No privacy policy');
      area.dispatchEvent(new Event('input', { bubbles: true }));
    });

    await act(async () => button('Reject')?.click());

    expect(reject).toHaveBeenCalledWith('a1', { note: 'No privacy policy', review_version: 4 });
  });

  it.each([
    [409, 'STALE_REVIEW', 'This app changed since you opened it.'],
    [409, 'NOT_PENDING', 'No approval request is waiting for this app any more.'],
    [409, 'INCOMPLETE_REQUEST', 'The approval request is incomplete'],
    [409, 'LOOPBACK_REDIRECT', 'only with HTTPS redirect and post-logout URIs'],
    [422, 'JUSTIFICATION_MISSING', 'Every scope you grant needs a justification'],
  ])('explains a %i %s refusal in place', async (status, code, text) => {
    approve.mockRejectedValueOnce(refused(status, code));
    await render(loaded());

    await act(async () => button('Approve')?.click());

    expect(container.querySelector('[role="alert"]')?.textContent).toContain(text);
  });
});
