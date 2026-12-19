import { AxiosError, AxiosHeaders, type AxiosResponse } from 'axios';
import { afterEach, describe, expect, it, vi } from 'vitest';

import apiClient from '@/utils/api-client';

import { getRulesHealth, listRules } from './api';

function httpError(status: number, data: unknown): AxiosError {
  return new AxiosError('failed', String(status), undefined, null, {
    status,
    data,
    headers: new AxiosHeaders(),
  } as AxiosResponse);
}

describe('rules api', () => {
  afterEach(() => vi.restoreAllMocks());

  it('lists rules with the API title, or the start label without "Start:"', async () => {
    const request = vi.spyOn(apiClient.http, 'request').mockResolvedValue({
      data: {
        count: 2,
        rules: [
          {
            rule_id: 'a',
            graph_uri: 'https://example.org/rules/a',
            label: 'Start: Flow A',
            title: 'Flow A title',
            element_count: 4,
            entry: 'start-a',
          },
          { rule_id: 'b', graph_uri: 'https://example.org/rules/b', label: 'Start: Flow B' },
        ],
      },
    } as never);

    expect(await listRules()).toEqual([
      {
        rule_id: 'a',
        label: 'Flow A title',
        start_label: 'Start: Flow A',
        graph_uri: 'https://example.org/rules/a',
        source: 'api',
        entry: 'start-a',
        rule_element_count: 4,
        target_classes: [],
        description: null,
      },
      {
        rule_id: 'b',
        label: 'Flow B',
        start_label: 'Start: Flow B',
        graph_uri: 'https://example.org/rules/b',
        source: 'api',
        entry: null,
        rule_element_count: null,
        target_classes: [],
        description: null,
      },
    ]);
    expect(request).toHaveBeenLastCalledWith(
      expect.objectContaining({ url: '/rules/list', method: 'GET' }),
    );
  });

  it('keeps the error messages of an HTTP error status', async () => {
    vi.spyOn(apiClient.http, 'request').mockRejectedValue(httpError(500, { detail: 'down' }));
    await expect(listRules()).rejects.toThrow('List rules failed: 500 {"detail":"down"}');
    await expect(getRulesHealth()).rejects.toThrow('Rules health failed: 500');
  });

  it('rethrows a network error as it is', async () => {
    const networkError = new AxiosError('Network Error');
    vi.spyOn(apiClient.http, 'request').mockRejectedValue(networkError);
    await expect(listRules()).rejects.toBe(networkError);
  });
});
