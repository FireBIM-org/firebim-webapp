import { AxiosError, AxiosHeaders, type AxiosResponse } from 'axios';
import { afterEach, describe, expect, it, vi } from 'vitest';

import apiClient from '@/utils/api-client';

import {
  deleteRule,
  getRule,
  getRuleOrNull,
  listStoredBuildingGraphs,
  publishRuleJson,
  runDiagnosticCheck,
} from './api';

function httpError(status: number, data: unknown): AxiosError {
  const config = { headers: new AxiosHeaders() };
  const response = { status, statusText: '', data, headers: {}, config } as AxiosResponse;
  return new AxiosError(
    `Request failed with status code ${status}`,
    'ERR_BAD_REQUEST',
    config,
    {},
    response,
  );
}

function stubRequest() {
  return vi.spyOn(apiClient.http, 'request');
}

describe('rule book API', () => {
  afterEach(() => vi.restoreAllMocks());

  it('maps a fetched rule and caches it', async () => {
    const request = stubRequest().mockResolvedValue({
      data: {
        graph_uri: 'https://example.org/rules/r1',
        rule: {
          id: 'r1',
          entry: 'start',
          elements: [{ id: 'start', element_type: 'start', true_path: 'end' }],
        },
      },
    });

    const rule = await getRule('r1');
    expect(rule).toEqual({
      id: 'r1',
      entry: 'start',
      rule_elements: [
        expect.objectContaining({ id: 'start', element_type: 'start', true_path: 'end' }),
      ],
    });
    expect(request).toHaveBeenLastCalledWith(
      expect.objectContaining({ url: '/rules/r1', method: 'GET' }),
    );

    await getRule('r1');
    expect(request).toHaveBeenCalledTimes(1);
  });

  it('gives an empty definition when the API could not decompile the rule', async () => {
    stubRequest().mockResolvedValue({ data: { graph_uri: 'g', ttl: '', rule: null } });
    await expect(getRule('r-undecompiled')).resolves.toEqual({
      id: '',
      entry: '',
      rule_elements: [],
    });
  });

  it('getRuleOrNull returns null for a missing rule and remembers it', async () => {
    const request = stubRequest().mockRejectedValue(httpError(404, { detail: 'Rule not found' }));

    await expect(getRuleOrNull('missing')).resolves.toBeNull();
    await expect(getRuleOrNull('missing')).resolves.toBeNull();
    expect(request).toHaveBeenCalledTimes(1);
  });

  it('throws the response body as the error message on other HTTP errors', async () => {
    stubRequest().mockRejectedValue(httpError(502, { detail: 'storage down' }));
    await expect(getRuleOrNull('r-502')).rejects.toThrow('{"detail":"storage down"}');
    await expect(getRule('r-502')).rejects.toThrow('{"detail":"storage down"}');

    vi.restoreAllMocks();
    stubRequest().mockRejectedValue(httpError(500, ''));
    await expect(publishRuleJson({ id: 'x', entry: 'start' })).rejects.toThrow('HTTP 500');
  });

  it('passes network errors on unchanged', async () => {
    const network = new AxiosError('Network Error', 'ERR_NETWORK');
    stubRequest().mockRejectedValue(network);
    await expect(getRuleOrNull('r-offline')).rejects.toBe(network);
  });

  it('reports a failed delete with its status and body', async () => {
    const request = stubRequest().mockRejectedValue(httpError(400, { detail: 'bad id' }));
    await expect(deleteRule({ graph_uri: 'https://example.org/rules/r9' })).rejects.toThrow(
      'Delete rule failed: 400 {"detail":"bad id"}',
    );
    expect(request).toHaveBeenLastCalledWith(
      expect.objectContaining({ url: '/rules/delete', method: 'POST', data: { rule_id: 'r9' } }),
    );
  });

  it('sends an uploaded rule with rule_elements as elements', async () => {
    const request = stubRequest().mockResolvedValue({ data: { published: true } });
    await publishRuleJson({ rule: { id: 'r', entry: 's', rule_elements: [{ id: 's' }] } });
    expect(request).toHaveBeenLastCalledWith(
      expect.objectContaining({
        url: '/rules/publish',
        data: { rule: { id: 'r', entry: 's', elements: [{ id: 's' }] } },
      }),
    );
  });

  it('lists stored graphs with the graph id taken from the URI', async () => {
    stubRequest().mockResolvedValue({
      data: {
        count: 2,
        graph_uris: ['https://example.org/buildings/house', 'ifc://model-1'],
        graphs: [
          { graph_uri: 'https://example.org/buildings/house', triple_count: 12, label: 'House' },
          { graph_uri: 'ifc://model-1', label: null },
        ],
      },
    });

    await expect(listStoredBuildingGraphs()).resolves.toEqual([
      {
        graph_id: 'house',
        graph_uri: 'https://example.org/buildings/house',
        label: 'House',
        description: null,
        source: 'api',
        triple_count: 12,
      },
      {
        graph_id: 'model-1',
        graph_uri: 'ifc://model-1',
        label: 'model-1',
        description: null,
        source: 'api',
        triple_count: null,
      },
    ]);
  });

  it('runs a diagnostic check with the default options, overridden by the caller', async () => {
    const request = stubRequest().mockResolvedValue({ data: { rule_id: 'r', graph_id: 'g' } });
    await runDiagnosticCheck({ rule_id: 'r', graph_id: 'g', options: { solver: 'vertical' } });
    expect(request).toHaveBeenLastCalledWith(
      expect.objectContaining({
        url: '/checks/run-diagnostic',
        method: 'POST',
        data: expect.objectContaining({
          rule_id: 'r',
          graph_id: 'g',
          options: expect.objectContaining({
            solver: 'vertical',
            inference: 'rdfs',
            debug: true,
            include_questions: true,
          }),
        }),
      }),
    );
  });
});
