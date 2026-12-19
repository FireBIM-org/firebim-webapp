/** Rule types the rule book and the rule builder share. */

import type { RulesHealthResponse } from '@/api/generated/api.schemas';

/** GET /rules/health. */
export type RuleHealthResponse = RulesHealthResponse & {
  /** Never sent by the API; declared only because the rule book and the lexicon still read it. */
  ok?: undefined;
};

export type RuleElementType = 'start' | 'decision' | 'derive' | 'end';

export type RuleListItem = {
  rule_id: string;
  /** Human-facing name (the API's title; falls back to the start label without "Start:"). */
  label: string;
  /** The start element's raw label, kept for reference. */
  start_label?: string | null;
  graph_uri?: string | null;
  source: 'api' | 'example';
  entry?: string | null;
  /** The API's element_count. */
  rule_element_count?: number | null;
  target_classes?: string[];
  description?: string | null;
};
