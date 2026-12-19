/** Rule API calls the rule book and the rule builder share. */

import type { RuleListItem as ApiRuleListItem } from '@/api/generated/api.schemas';

import { withHttpErrorMessage } from '@/api/errors';
import { getRulesHealth as fetchRulesHealth, getRulesList } from '@/api/generated/rules';

import type { RuleHealthResponse, RuleListItem } from './types';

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
  return withHttpErrorMessage(fetchRulesHealth(), (status) => `Rules health failed: ${status}`);
}

/** A stored rule as the rule book and the rule builder list it. */
export function toRuleListItem(rule: ApiRuleListItem): RuleListItem {
  const start_label = rule.label ?? null;
  return {
    rule_id: rule.rule_id,
    // The API sends no title for a rule stored as bare SHACL shapes.
    label: rule.title ?? displayRuleTitle(start_label) ?? rule.rule_id,
    start_label,
    graph_uri: rule.graph_uri,
    source: 'api',
    entry: rule.entry ?? null,
    rule_element_count: rule.element_count ?? null,
    // The API does not list target classes; the rule book reads them when there are some.
    target_classes: [],
    description: rule.description ?? null,
  };
}

export async function listRules(): Promise<RuleListItem[]> {
  const data = await withHttpErrorMessage(
    getRulesList(),
    (status, body) => `List rules failed: ${status} ${body}`,
  );
  return (data.rules ?? []).map(toRuleListItem);
}
