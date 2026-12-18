/** Rule API calls the rule book and the rule builder share. */

import apiClient, { responseText } from '@/utils/api-client';

import type { RuleHealthResponse, RuleListItem } from './types';

/** A list the API sends either as an array or wrapped in an object (older and newer versions). */
type ListBody =
  | unknown[]
  | {
      items?: unknown[];
      rules?: unknown[];
      graph_uris?: string[];
    };

export function getRuleIdFromGraphUri(graph_uri?: string | null): string | null {
  if (!graph_uri) return null;

  const parts = graph_uri.split('/').filter(Boolean);
  return parts.length > 0 ? parts[parts.length - 1] : null;
}

/** "Start: Flow-UseCategory" → "Flow-UseCategory" (the API does the same when a rule has no title). */
export function displayRuleTitle(label: string | null | undefined): string | null {
  if (!label) return null;
  const text = label.trim();
  const match = /^start\s*[:\-–]\s*(.+)$/i.exec(text);
  return (match ? match[1] : text).trim() || null;
}

export async function getRulesHealth(): Promise<RuleHealthResponse> {
  const res = await apiClient.requestRaw<unknown>({ url: '/rules/health' });

  if (!res.ok) {
    throw new Error(`Rules health failed: ${res.status}`);
  }

  return res.data as RuleHealthResponse;
}

export async function listRules(): Promise<RuleListItem[]> {
  const res = await apiClient.requestRaw<unknown>({ url: '/rules/list' });

  if (!res.ok) {
    const text = responseText(res.data);
    throw new Error(`List rules failed: ${res.status} ${text}`);
  }

  const data = res.data as ListBody;

  const items = Array.isArray(data)
    ? data
    : Array.isArray(data?.items)
      ? data.items
      : Array.isArray(data?.rules)
        ? data.rules
        : Array.isArray(data?.graph_uris)
          ? data.graph_uris.map((graph_uri: string) => ({ graph_uri }))
          : [];

  return items.map((item: unknown, index: number) => {
    const raw = (item ?? {}) as Record<string, unknown>;
    const graph_uri =
      (raw.graph_uri as string | undefined) ??
      (typeof item === 'string' ? item : undefined) ??
      null;

    const rule_id =
      (raw.rule_id as string | undefined) ??
      (raw.id as string | undefined) ??
      getRuleIdFromGraphUri(graph_uri) ??
      `rule-${index}`;

    const start_label =
      (raw.label as string | undefined) ?? (raw.name as string | undefined) ?? null;
    return {
      rule_id,
      label: (raw.title as string | undefined) ?? displayRuleTitle(start_label) ?? rule_id,
      start_label,
      graph_uri,
      source: raw.source === 'example' ? 'example' : 'api',
      entry: (raw.entry as string | undefined) ?? null,
      rule_element_count:
        typeof raw.rule_element_count === 'number'
          ? raw.rule_element_count
          : typeof raw.element_count === 'number'
            ? raw.element_count
            : null,
      target_classes: Array.isArray(raw.target_classes) ? (raw.target_classes as string[]) : [],
      description: (raw.description as string | undefined) ?? null,
    };
  });
}
