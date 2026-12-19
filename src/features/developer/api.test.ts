import type { AxiosInstance } from 'axios';

import { describe, expect, it, vi } from 'vitest';

import { appReviewKeys, createAppReviewApi, createDeveloperApi, developerKeys } from './api';

function stubHttp() {
  const respond = vi.fn().mockResolvedValue({ data: { ok: true } });
  const http = {
    get: respond,
    post: respond,
    patch: respond,
    delete: respond,
  } as unknown as AxiosInstance;
  return { http, respond };
}

describe('createDeveloperApi', () => {
  it('reads scopes, organizations, apps and service accounts', async () => {
    const { http, respond } = stubHttp();
    const api = createDeveloperApi(http);
    expect(await api.listScopes()).toEqual({ ok: true });
    expect(respond).toHaveBeenLastCalledWith('/developer/scopes');
    await api.listOrganizations();
    expect(respond).toHaveBeenLastCalledWith('/developer/organizations');
    await api.listApps();
    expect(respond).toHaveBeenLastCalledWith('/developer/apps');
    await api.getApp('a/b');
    expect(respond).toHaveBeenLastCalledWith('/developer/apps/a%2Fb');
    await api.listServiceAccounts();
    expect(respond).toHaveBeenLastCalledWith('/developer/service-accounts');
  });

  it('creates, edits, deletes apps and requests approval', async () => {
    const { http, respond } = stubHttp();
    const api = createDeveloperApi(http);
    const body = {
      name: 'App',
      client_type: 'public' as const,
      redirect_uris: ['https://app.example/cb'],
      web_origins: [],
      post_logout_redirect_uris: [],
      device_flow: false,
      scopes: ['models:read'],
      owner: { type: 'user' as const },
    };
    await api.createApp(body);
    expect(respond).toHaveBeenLastCalledWith('/developer/apps', body);
    await api.updateApp('app-1', { name: 'New' });
    expect(respond).toHaveBeenLastCalledWith('/developer/apps/app-1', { name: 'New' });
    await api.deleteApp('app-1');
    expect(respond).toHaveBeenLastCalledWith('/developer/apps/app-1');
    const request = {
      scope_justifications: { 'demo:approved': 'Shows the demo resource to its users.' },
      homepage_url: 'https://app.example',
      privacy_policy_url: 'https://app.example/privacy',
      support_contact: 'support@app.example',
      security_contact: 'security@app.example',
      accepts_terms: true as const,
    };
    await api.requestApproval('app-1', request);
    expect(respond).toHaveBeenLastCalledWith('/developer/apps/app-1/approval-request', request);
    await api.rotateAppSecret('app/1');
    expect(respond).toHaveBeenLastCalledWith('/developer/apps/app%2F1/secret');
  });

  it('manages service accounts and their credentials', async () => {
    const { http, respond } = stubHttp();
    const api = createDeveloperApi(http);
    await api.createServiceAccount({
      name: 'CI',
      owner: { type: 'organization', organization_id: 'org-1' },
      auth_method: 'client_secret',
      scopes: ['models:read'],
    });
    expect(respond).toHaveBeenLastCalledWith('/developer/service-accounts', {
      name: 'CI',
      owner: { type: 'organization', organization_id: 'org-1' },
      auth_method: 'client_secret',
      scopes: ['models:read'],
    });
    const jwks = { keys: [{ kty: 'EC', crv: 'P-256', x: 'x', y: 'y' }] };
    await api.replaceKeys('sa-1', jwks);
    expect(respond).toHaveBeenLastCalledWith('/developer/service-accounts/sa-1/keys', { jwks });
    await api.rotateSecret('sa-1');
    expect(respond).toHaveBeenLastCalledWith('/developer/service-accounts/sa-1/secret');
    await api.deleteServiceAccount('sa-1');
    expect(respond).toHaveBeenLastCalledWith('/developer/service-accounts/sa-1');
  });
});

describe('createAppReviewApi', () => {
  it('lists apps by status, or all', async () => {
    const { http, respond } = stubHttp();
    const api = createAppReviewApi(http);
    await api.listApps('pending');
    expect(respond).toHaveBeenLastCalledWith('/admin/apps', { params: { status: 'pending' } });
    await api.listApps('all');
    expect(respond).toHaveBeenLastCalledWith('/admin/apps', { params: undefined });
  });

  it('approves, rejects, suspends and unsuspends', async () => {
    const { http, respond } = stubHttp();
    const api = createAppReviewApi(http);
    await api.approve('app-1', { scopes: ['demo:approved'], note: 'ok', review_version: 3 });
    expect(respond).toHaveBeenLastCalledWith('/admin/apps/app-1/approve', {
      scopes: ['demo:approved'],
      note: 'ok',
      review_version: 3,
    });
    await api.reject('app-1', { note: 'No privacy policy', review_version: 3 });
    expect(respond).toHaveBeenLastCalledWith('/admin/apps/app-1/reject', {
      note: 'No privacy policy',
      review_version: 3,
    });
    await api.suspend('app-1');
    expect(respond).toHaveBeenLastCalledWith('/admin/apps/app-1/suspend', {});
    await api.suspend('app-1', 'abuse');
    expect(respond).toHaveBeenLastCalledWith('/admin/apps/app-1/suspend', { note: 'abuse' });
    await api.unsuspend('app-1');
    expect(respond).toHaveBeenLastCalledWith('/admin/apps/app-1/unsuspend');
    await api.suspendServiceAccount('sa-1');
    expect(respond).toHaveBeenLastCalledWith('/admin/service-accounts/sa-1/suspend');
    await api.unsuspendServiceAccount('sa-1');
    expect(respond).toHaveBeenLastCalledWith('/admin/service-accounts/sa-1/unsuspend');
  });
});

describe('query keys', () => {
  it('nest under one root each, so one invalidation refreshes everything', () => {
    expect(developerKeys.app('x').slice(0, 2)).toEqual(developerKeys.apps());
    expect(appReviewKeys.apps('pending')[0]).toBe(appReviewKeys.all[0]);
  });
});
