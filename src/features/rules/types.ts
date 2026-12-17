/** Rule types the rule book and the rule builder share. */

export type RuleHealthResponse = {
  status?: string;
  ok?: boolean;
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
  rule_element_count?: number | null;
  target_classes?: string[];
  description?: string | null;
};
