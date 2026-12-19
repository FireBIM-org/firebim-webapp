import type { CheckDerivedValue, CheckQuestion } from '@/api/generated/api.schemas';
import type { RuleElementType } from '@/features/rules/types';

export type RuleDefinition = {
  id: string;
  entry: string;
  rule_elements: Array<{
    id: string;
    element_type: RuleElementType;
    target_class?: string | null;
    property_path?: string | null;
    operator?: string | null;
    value?: unknown;
    expression?: string | null;
    true_path?: string | null;
    false_path?: string | null;
    unknown_path?: string | null;
    label?: string | null;
    config?: Record<string, unknown>;
    graph_uri?: string | null;
  }>;
};

export type RuleBookCategory = {
  id: string;
  label: string;
  system?: boolean;
};

export type RuleBookLibraryState = {
  categories: RuleBookCategory[];
  rule_category_map: Record<string, string>;
  custom_rule_labels: Record<string, string>;
  trashed_rule_ids: string[];
};

export type RuleLibrarySelection = Record<string, boolean>;

export type RuleRunnerItem = {
  runner_item_id: string;
  rule_id: string;
  label: string;
  graph_uri?: string | null;
  /** Set on items the runner added itself because an earlier rule's end element links to this rule. */
  chained_from?: { rule_id: string; end_node_id: string } | null;
  /** Only these targets are evaluated (the ones that reached the linking end element). */
  target_nodes?: string[];
};

export type BuildingGraphTargetClass =
  | 'Project'
  | 'Site'
  | 'Building'
  | 'Storey'
  | 'Wall'
  | 'Column'
  | 'Beam'
  | 'Floor'
  | 'Ceiling'
  | 'Space'
  | 'Room'
  | 'Room-Furniture';

export type BuildingGraphPropertyType = 'string' | 'number' | 'boolean' | 'integer' | 'iri';

export type BuildingGraphPropertyDefinition = {
  property_path: string;
  property_type: BuildingGraphPropertyType;
  label: string;
};

export type BuildingGraphNode = {
  id: string;
  kind: BuildingGraphTargetClass;
  label: string;
  parent_id?: string | null;
  metadata?: Record<string, unknown>;
};

export type BuildingGraphEdge = {
  id: string;
  source: string;
  target: string;
  relation: string;
};

export type BuildingGraphData = {
  id: string;
  label: string;
  /** the graph's own note about itself (rdfs:comment on the graph URI) — e.g. expected rule outcomes */
  description?: string | null;
  graph_uri?: string | null;
  source?: string | null;
  triple_count?: number | null;
  ttl?: string | null;
  nodes: BuildingGraphNode[];
  edges: BuildingGraphEdge[];
  ontology_catalog: Record<BuildingGraphTargetClass, BuildingGraphPropertyDefinition[]>;
};

/** A question as the Rule Runner shows it: which run asked it. */
export type OpenQuestion = CheckQuestion & {
  rule_id: string;
  rule_label: string;
  runner_item_id: string;
  /** stable key: write_subject|write_property (or target|path when the answer cannot be written) */
  key: string;
};

export type NodeEvaluationResult = 'True' | 'False' | 'Unknown' | 'Untouched';

export type ExecutionStep = {
  step_index: number;
  rule_id: string;
  rule_label: string;
  /** The solver the API reports for the run */
  solver?: string;
  target_class?: string | null;
  summary: {
    true_count: number;
    false_count: number;
    unknown_count: number;
    affected_node_count: number;
  };
  node_results: Record<string, NodeEvaluationResult>;
  console_lines: string[];
  active_node_ids?: string[];
  derived_values?: CheckDerivedValue[];
  derived_graph_uri?: string | null;
  derived_persisted?: boolean;
  raw_json?: unknown;
};

/** One line per rule run: what the runner actually checked. */
export type RunSummary = {
  runner_item_id: string;
  rule_id: string;
  rule_label: string;
  success: boolean;
  error?: string | null;
  total_targets: number;
  passed: number;
  failed: number;
  unknown: number;
  target_classes_required: string[];
  missing_target_classes: string[];
  missing_properties: string[];
  chained_from?: string | null;
};

export type ExecutionTimeline = {
  graph_id: string;
  steps: ExecutionStep[];
  raw_result?: unknown;
  /** Open questions (Unknown targets) collected over every run of the timeline. */
  questions?: OpenQuestion[];
  /** What each run checked (0 targets = the rule found nothing to check in this graph). */
  run_summaries?: RunSummary[];
};
