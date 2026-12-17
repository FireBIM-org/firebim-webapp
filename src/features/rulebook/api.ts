import { isAxiosError } from 'axios';

import type {
  CheckCompatibilityResponse,
  CheckDiagnosticResponse,
  CheckRunOptions,
  CheckSimpleRunResponse,
  GraphAnswersResponse,
  GraphAssertion,
  GraphFetchResponse,
  GraphListItem,
  GraphListResponse,
  GraphPublishRequest,
  GraphPublishResponse,
  GraphsHealthResponse,
  RuleFetchResponse,
  RulePublishRequest,
  RulePublishResponse,
} from '@/api/generated/model';

import {
  postChecksCompatibility,
  postChecksRun,
  postChecksRunDiagnostic,
} from '@/api/generated/checks/checks';
import {
  getGraphs,
  getGraphsByGraphId,
  getGraphsHealth as getGraphsHealthRequest,
  postGraphsByGraphIdAnswers,
  postGraphsPublish,
} from '@/api/generated/graphs/graphs';
import { getRulesByRuleId, postRulesDelete, postRulesPublish } from '@/api/generated/rules/rules';
import { getRuleIdFromGraphUri } from '@/features/rules/api';
import { errorBodyText, responseText } from '@/utils/api-client';

import type {
  BuildingGraphData,
  BuildingGraphEdge,
  BuildingGraphNode,
  RuleDefinition,
} from './types';

const ruleDefinitionCache = new Map<string, RuleDefinition>();
const missingRuleDefinitionCache = new Set<string>();

const DEFAULT_CHECK_OPTIONS = {
  solver: 'standard',
  inference: 'rdfs',
  advanced: true,
  include_report_text: true,
  include_report_graph_ttl: false,
  include_targets: true,
  include_trace: true,
  debug: false,
  persist_derived: false,
  use_derived_from: [],
  target_nodes: [],
  schema: 'auto',
  overrides: [],
  include_questions: true,
} satisfies CheckRunOptions;

type DeleteRuleInput = {
  rule_id?: string;
  graph_uri?: string | null;
};

/** A stored graph as the rule book lists it: the API's item, with the graph id taken from its URI. */
export type StoredBuildingGraph = GraphListItem & { graph_id: string };

/**
 * The error a failed call throws: for an HTTP error status, an Error whose message is the response
 * body as text (what getApiErrorInfo parses and the panels show), as the fetch-style client threw.
 * Other errors, such as network errors, are passed on unchanged.
 */
function bodyError(error: unknown): unknown {
  if (isAxiosError(error) && error.response) {
    return new Error(errorBodyText(error.response.data, error.response.status));
  }
  return error;
}

/** Awaits a generated call, turning an HTTP error status into a body error (bodyError). */
async function withBodyError<T>(request: Promise<T>): Promise<T> {
  try {
    return await request;
  } catch (error) {
    throw bodyError(error);
  }
}

function isRecord(value: unknown): value is Record<string, unknown> {
  return Boolean(value && typeof value === 'object' && !Array.isArray(value));
}

/**
 * The publish request for an uploaded rule file: the rule itself or wrapped in `rule`, with its
 * elements in `elements` or `rule_elements`. The API validates the rule (422 when it is not a
 * RuleDraft).
 */
function normalizeRulePublishPayload(input: unknown): RulePublishRequest {
  if (!isRecord(input)) {
    throw new Error('Rule upload must contain a JSON object.');
  }

  const raw_rule = isRecord(input.rule) ? input.rule : input;
  const { rule_elements, ...rest } = raw_rule;
  const elements = Array.isArray(raw_rule.elements)
    ? raw_rule.elements
    : Array.isArray(rule_elements)
      ? rule_elements
      : undefined;

  return {
    rule: {
      ...rest,
      ...(elements ? { elements } : {}),
    } as RulePublishRequest['rule'],
  };
}

/** The publish request for an uploaded graph file: the graph itself or wrapped in `graph`. */
function normalizeGraphPublishPayload(input: unknown): GraphPublishRequest {
  if (!isRecord(input)) {
    throw new Error('Graph upload must contain a JSON object.');
  }

  const raw_graph = isRecord(input.graph) ? input.graph : input;
  const graph_id =
    typeof raw_graph.graph_id === 'string'
      ? raw_graph.graph_id
      : typeof raw_graph.id === 'string'
        ? raw_graph.id
        : '';
  const ttl = typeof raw_graph.ttl === 'string' ? raw_graph.ttl : '';

  if (!graph_id || !ttl) {
    throw new Error('Graph JSON must include graph_id and ttl.');
  }

  return { graph_id, ttl };
}

/**
 * The rule of GET /rules/{rule_id} in the rule book's shape. `rule` is null when the stored rule
 * could not be read or decompiled; that gives an empty definition.
 */
function normalizeRuleDefinition(response: RuleFetchResponse): RuleDefinition {
  const rule = response.rule;

  return {
    id: rule?.id ?? '',
    entry: rule?.entry ?? '',
    rule_elements: (rule?.elements ?? []).map((element) => ({
      id: element.id,
      element_type:
        element.element_type === 'start' ||
        element.element_type === 'decision' ||
        element.element_type === 'end'
          ? element.element_type
          : 'decision',
      target_class: element.target_class ?? null,
      property_path: element.property_path ?? null,
      operator: element.operator ?? null,
      value: element.value,
      true_path: element.true_path ?? null,
      false_path: element.false_path ?? null,
      unknown_path: element.unknown_path ?? null,
      label: element.label ?? null,
      config: element.config ?? {},
      graph_uri: typeof element.graph_uri === 'string' ? element.graph_uri : null,
    })),
  };
}

function normalizeGraphListItems(response: GraphListResponse): StoredBuildingGraph[] {
  const result: StoredBuildingGraph[] = [];

  for (const graph of response.graphs ?? []) {
    const graph_id = getRuleIdFromGraphUri(graph.graph_uri);

    if (!graph_id) {
      continue;
    }

    result.push({
      graph_id,
      graph_uri: graph.graph_uri,
      label: graph.label ?? graph_id,
      description: graph.description ?? null,
      source: graph.source ?? 'api',
      triple_count: graph.triple_count ?? null,
    });
  }

  return result;
}

function localNameFromToken(token: string): string {
  if (token.includes(':')) {
    return token.split(':').pop() ?? token;
  }

  if (token.includes('#')) {
    return token.split('#').pop() ?? token;
  }

  const parts = token.split('/').filter(Boolean);
  return parts[parts.length - 1] ?? token;
}

function expandPrefixedIri(token: string, prefixes: Record<string, string>): string {
  if (token === 'a') {
    return 'http://www.w3.org/1999/02/22-rdf-syntax-ns#type';
  }

  if (token.startsWith('<') && token.endsWith('>')) {
    return token.slice(1, -1);
  }

  const [prefix, suffix] = token.split(':');
  if (prefix && suffix != null && prefixes[prefix]) {
    return `${prefixes[prefix]}${suffix}`;
  }

  return token;
}

function parseLiteralValue(value: string): unknown {
  const trimmed = value.trim();

  if (trimmed.startsWith('"') && trimmed.endsWith('"')) {
    return trimmed.slice(1, -1);
  }

  if (trimmed === 'true' || trimmed === 'TRUE') return true;
  if (trimmed === 'false' || trimmed === 'FALSE') return false;

  const numeric = Number(trimmed);
  if (!Number.isNaN(numeric)) return numeric;

  return trimmed;
}

function isLikelyLiteral(value: string): boolean {
  const trimmed = value.trim();
  return (
    trimmed.startsWith('"') ||
    /^-?\d+(\.\d+)?$/.test(trimmed) ||
    trimmed === 'true' ||
    trimmed === 'false' ||
    trimmed === 'TRUE' ||
    trimmed === 'FALSE'
  );
}

function kindFromTypeToken(type_token: string): BuildingGraphData['nodes'][number]['kind'] {
  const local_name = localNameFromToken(type_token);

  switch (local_name) {
    case 'Project':
    case 'Site':
    case 'Building':
    case 'Storey':
    case 'Wall':
    case 'Column':
    case 'Beam':
    case 'Floor':
    case 'Ceiling':
    case 'Space':
    case 'Room':
    case 'Room-Furniture':
      return local_name;
    default:
      return 'Room';
  }
}

export function parseBuildingGraphTtl(
  payload: GraphFetchResponse,
  ontology_catalog: BuildingGraphData['ontology_catalog'],
): BuildingGraphData {
  if (payload.nodes && payload.nodes.length > 0) {
    // The spec types nodes and edges as plain objects; the API sends them (an IFC model's sample,
    // app/storage/sampling_service.py) in the shape of BuildingGraphNode and BuildingGraphEdge.
    return {
      id: payload.graph_id,
      label: payload.graph_id,
      graph_uri: payload.graph_uri,
      source: 'api',
      triple_count: null,
      ttl: payload.ttl ?? null,
      nodes: payload.nodes as BuildingGraphNode[],
      edges: (payload.edges ?? []) as BuildingGraphEdge[],
      ontology_catalog,
    };
  }

  if (!payload.ttl) {
    throw new Error('Graph payload must include either ttl or nodes/edges');
  }

  const prefixes = Object.fromEntries(
    Array.from(payload.ttl.matchAll(/PREFIX\s+([A-Za-z][\w-]*):\s*<([^>]+)>/g)).map((match) => [
      match[1],
      match[2],
    ]),
  );

  const nodes = new Map<string, BuildingGraphData['nodes'][number]>();
  const edges = new Map<string, BuildingGraphData['edges'][number]>();

  const statement_regex = /([^\s;]+)\s+a\s+([^\s;]+)\s*;([\s\S]*?)\./g;
  const statements = Array.from(payload.ttl.matchAll(statement_regex));

  for (const statement of statements) {
    const subject_token = statement[1]?.trim();
    const type_token = statement[2]?.trim();
    const body = statement[3] ?? '';

    if (!subject_token || !type_token) continue;

    const subject_id = localNameFromToken(subject_token);
    const kind = kindFromTypeToken(type_token);

    const existing = nodes.get(subject_id);
    nodes.set(subject_id, {
      id: subject_id,
      kind,
      label: subject_id,
      parent_id: existing?.parent_id ?? null,
      metadata: { ...(existing?.metadata ?? {}) },
    });

    const predicate_parts = body
      .split(';')
      .map((part) => part.trim())
      .filter(Boolean);

    for (const part of predicate_parts) {
      const first_space_index = part.search(/\s/);
      if (first_space_index === -1) continue;

      const predicate_token = part.slice(0, first_space_index).trim();
      const object_chunk = part.slice(first_space_index).trim();
      if (!predicate_token || !object_chunk) continue;

      const predicate_iri = expandPrefixedIri(predicate_token, prefixes);
      const relation = localNameFromToken(predicate_token);
      const objects = object_chunk
        .split(',')
        .map((item) => item.trim())
        .filter(Boolean);

      for (const object_token of objects) {
        if (isLikelyLiteral(object_token)) {
          const node = nodes.get(subject_id);
          if (!node) continue;

          nodes.set(subject_id, {
            ...node,
            metadata: {
              ...(node.metadata ?? {}),
              [predicate_iri]: parseLiteralValue(object_token),
            },
          });
          continue;
        }

        const target_id = localNameFromToken(object_token);
        const edge_id = `${subject_id}-${relation}-${target_id}`;

        edges.set(edge_id, {
          id: edge_id,
          source: subject_id,
          target: target_id,
          relation,
        });

        const target_node = nodes.get(target_id);
        nodes.set(target_id, {
          id: target_id,
          kind: target_node?.kind ?? 'Room',
          label: target_id,
          parent_id:
            target_node?.parent_id ??
            (relation === 'hasRoom' || relation === 'contains' ? subject_id : null),
          metadata: { ...(target_node?.metadata ?? {}) },
        });
      }
    }
  }

  return {
    id: payload.graph_id,
    label: payload.graph_id,
    graph_uri: payload.graph_uri,
    source: 'api',
    triple_count: null,
    ttl: payload.ttl,
    nodes: Array.from(nodes.values()),
    edges: Array.from(edges.values()),
    ontology_catalog,
  };
}

export async function getRule(rule_id: string): Promise<RuleDefinition> {
  const cached = ruleDefinitionCache.get(rule_id);
  if (cached) {
    return cached;
  }

  const response = await withBodyError(getRulesByRuleId(rule_id));
  const normalized = normalizeRuleDefinition(response);
  ruleDefinitionCache.set(rule_id, normalized);
  missingRuleDefinitionCache.delete(rule_id);
  return normalized;
}

export async function getRuleOrNull(rule_id: string): Promise<RuleDefinition | null> {
  const cached = ruleDefinitionCache.get(rule_id);
  if (cached) {
    return cached;
  }

  if (missingRuleDefinitionCache.has(rule_id)) {
    return null;
  }

  let response: RuleFetchResponse;
  try {
    response = await getRulesByRuleId(rule_id);
  } catch (error) {
    if (isAxiosError(error) && error.response?.status === 404) {
      missingRuleDefinitionCache.add(rule_id);
      return null;
    }
    throw bodyError(error);
  }

  const normalized = normalizeRuleDefinition(response);
  ruleDefinitionCache.set(rule_id, normalized);
  missingRuleDefinitionCache.delete(rule_id);
  return normalized;
}

export async function deleteRule(
  input: DeleteRuleInput,
): Promise<{ deleted: boolean; rule_id: string; graph_uri: string }> {
  const rule_id = input.rule_id ?? getRuleIdFromGraphUri(input.graph_uri);

  if (!rule_id) {
    throw new Error('Delete rule failed: missing rule_id');
  }

  try {
    const response = await postRulesDelete({ rule_id });
    return { deleted: response.deleted, rule_id, graph_uri: response.graph_uri };
  } catch (error) {
    if (isAxiosError(error) && error.response) {
      const { status, data } = error.response;
      throw new Error(`Delete rule failed: ${status} ${responseText(data)}`);
    }
    throw error;
  }
}

export async function publishRuleJson(input: unknown): Promise<RulePublishResponse> {
  return withBodyError(postRulesPublish(normalizeRulePublishPayload(input)));
}

/** Write answers into the answered copy of a graph (`<graph_id>--answered`; created on the first call). */
export async function answerBuildingGraph(input: {
  graph_id: string;
  assertions: GraphAssertion[];
  answered_graph_id?: string | null;
}): Promise<GraphAnswersResponse> {
  return withBodyError(
    postGraphsByGraphIdAnswers(input.graph_id, {
      assertions: input.assertions,
      ...(input.answered_graph_id ? { answered_graph_id: input.answered_graph_id } : {}),
    }),
  );
}

export async function getGraphsHealth(): Promise<GraphsHealthResponse> {
  return withBodyError(getGraphsHealthRequest());
}

export async function publishBuildingGraphJson(input: unknown): Promise<GraphPublishResponse> {
  return withBodyError(postGraphsPublish(normalizeGraphPublishPayload(input)));
}

export async function listStoredBuildingGraphs(): Promise<StoredBuildingGraph[]> {
  return normalizeGraphListItems(await withBodyError(getGraphs()));
}

export async function fetchStoredBuildingGraphRaw(graph_id: string): Promise<GraphFetchResponse> {
  return withBodyError(getGraphsByGraphId(graph_id));
}

export async function runBackendCheck(input: {
  rule_id: string;
  graph_id: string;
  options?: CheckRunOptions;
}): Promise<CheckSimpleRunResponse> {
  return withBodyError(
    postChecksRun({
      rule_id: input.rule_id,
      graph_id: input.graph_id,
      options: {
        ...DEFAULT_CHECK_OPTIONS,
        ...(input.options ?? {}),
      },
    }),
  );
}

export async function runCompatibilityCheck(input: {
  rule_id: string;
  graph_id: string;
}): Promise<CheckCompatibilityResponse> {
  return withBodyError(
    postChecksCompatibility({
      rule_id: input.rule_id,
      graph_id: input.graph_id,
    }),
  );
}

export async function runDiagnosticCheck(input: {
  rule_id: string;
  graph_id: string;
  options?: CheckRunOptions;
}): Promise<CheckDiagnosticResponse> {
  return withBodyError(
    postChecksRunDiagnostic({
      rule_id: input.rule_id,
      graph_id: input.graph_id,
      options: {
        ...DEFAULT_CHECK_OPTIONS,
        include_targets: true,
        include_trace: true,
        debug: true,
        ...(input.options ?? {}),
      },
    }),
  );
}
