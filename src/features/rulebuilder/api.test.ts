import { AxiosError, AxiosHeaders, type AxiosResponse } from 'axios';
import { afterEach, describe, expect, it, vi } from 'vitest';

import apiClient from '@/utils/api-client';

import {
  connectRuleElementBranch,
  deleteRuleElement,
  getRuleElement,
  getRuleElementOrNull,
  listRuleElements,
  listRuleElementsDetailed,
  validateRule,
} from './api';

function httpError(status: number, data: unknown): AxiosError {
  return new AxiosError('failed', String(status), undefined, null, {
    status,
    data,
    headers: new AxiosHeaders(),
  } as AxiosResponse);
}

const rule = { id: 'rule', entry: 'start', elements: [] };

const storedElement = {
  graph_uri: 'https://example.org/rule-elements/d1',
  ttl: '',
  rule_element: {
    id: 'd1',
    node_type: 'derive',
    target_class: 'https://example.org#Room',
    property_path: 'https://example.org#area',
    operator: null,
    value: null,
    expression: '2000',
    true_path: 'end',
    false_path: null,
    unknown_path: null,
    label: 'Derive area',
    config: { description: 'x' },
  },
};

describe('rule builder api', () => {
  afterEach(() => vi.restoreAllMocks());

  it('sends the branch to /rules/connect as true, false or unknown', async () => {
    const request = vi
      .spyOn(apiClient.http, 'request')
      .mockResolvedValue({ data: { updated: true, overwritten: false, rule } } as never);

    for (const [branch, sent] of [
      ['true_path', 'true'],
      ['false_path', 'false'],
      ['unknown_path', 'unknown'],
    ] as const) {
      await connectRuleElementBranch({ rule, source_id: 'a', branch, target_id: 'b' });
      expect(request).toHaveBeenLastCalledWith(
        expect.objectContaining({
          url: '/rules/connect',
          method: 'POST',
          data: { rule, source_id: 'a', branch: sent, target_id: 'b' },
        }),
      );
    }
  });

  it('gives an Error with the response body, or the status, on an HTTP error status', async () => {
    const request = vi.spyOn(apiClient.http, 'request');

    request.mockRejectedValueOnce(httpError(400, { detail: 'bad rule' }));
    await expect(validateRule({ rule })).rejects.toThrow('{"detail":"bad rule"}');

    request.mockRejectedValueOnce(httpError(502, ''));
    await expect(validateRule({ rule })).rejects.toThrow('HTTP 502');

    request.mockRejectedValueOnce(httpError(404, { detail: 'gone' }));
    await expect(deleteRuleElement('d1')).rejects.toThrow(
      'Delete rule element failed: 404 {"detail":"gone"}',
    );
  });

  it('reads a stored rule element: its type from node_type, its graph from the response', async () => {
    const request = vi
      .spyOn(apiClient.http, 'request')
      .mockResolvedValue({ data: storedElement } as never);

    expect(await getRuleElement('d1')).toEqual({
      rule_element: {
        id: 'd1',
        element_id: 'd1',
        element_type: 'derive',
        target_class: 'https://example.org#Room',
        property_path: 'https://example.org#area',
        operator: null,
        value: null,
        expression: '2000',
        true_path: 'end',
        false_path: null,
        unknown_path: null,
        label: 'Derive area',
        config: { description: 'x' },
        graph_uri: 'https://example.org/rule-elements/d1',
      },
    });
    expect(request).toHaveBeenLastCalledWith(
      expect.objectContaining({ url: '/rules/rule-elements/d1', method: 'GET' }),
    );
  });

  it('gives null for a rule element that is not stored, and an Error for other failures', async () => {
    const request = vi.spyOn(apiClient.http, 'request');

    request.mockRejectedValueOnce(httpError(404, { detail: 'not found' }));
    expect(await getRuleElementOrNull('missing')).toBeNull();

    request.mockRejectedValueOnce(httpError(500, { detail: 'down' }));
    await expect(getRuleElementOrNull('d1')).rejects.toThrow(
      'Get rule element failed: 500 {"detail":"down"}',
    );
  });

  it('lists no rule elements when the list fails with an HTTP error', async () => {
    const log = vi.spyOn(console, 'error').mockImplementation(() => {});
    vi.spyOn(apiClient.http, 'request').mockRejectedValue(httpError(503, ''));

    expect(await listRuleElements()).toEqual([]);
    expect(log).toHaveBeenCalledWith('List rule elements failed: 503');
  });

  it('fetches a listed rule element only when the list has no type or label for it', async () => {
    const request = vi.spyOn(apiClient.http, 'request').mockImplementation((config) => {
      if (config.url === '/rules/rule-elements') {
        return Promise.resolve({
          data: {
            count: 2,
            rule_elements: [
              {
                element_id: 's1',
                graph_uri: 'https://example.org/rule-elements/s1',
                element_type: 'start',
                label: ' Start ',
              },
              { element_id: 'd1', graph_uri: 'https://example.org/rule-elements/d1' },
            ],
          },
        });
      }
      return Promise.resolve({ data: storedElement });
    });

    expect(await listRuleElementsDetailed()).toEqual([
      {
        item_id: 'api:s1',
        element_id: 's1',
        graph_uri: 'https://example.org/rule-elements/s1',
        element_type: 'start',
        label: 'Start',
      },
      {
        item_id: 'api:d1',
        element_id: 'd1',
        graph_uri: 'https://example.org/rule-elements/d1',
        element_type: 'derive',
        label: 'Derive area',
      },
    ]);
    expect(request).toHaveBeenCalledTimes(2);
  });
});
