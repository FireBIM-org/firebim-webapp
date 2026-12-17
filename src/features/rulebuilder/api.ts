/**
 * Rule builder API calls: rule elements, rules and the canvas workspaces. The workspace calls are
 * the generated ones (src/api/generated/rulebuilder/); the calls here map between the API and the
 * canvas, or keep the error messages the page shows.
 */

import { isAxiosError } from 'axios';

import type {
  RuleCompletenessRequest,
  RuleCompletenessResponse,
  RuleConnectRequest,
  RuleConnectResponse,
  RuleElementDeleteResponse,
  RuleElementFetchResponse,
  RuleElementListItem,
  RuleElementPublishResponse,
  RulePublishRequest,
  RulePublishResponse,
  RuleValidateRequest,
  RuleValidateResponse,
} from '@/api/generated/model';
import type { RuleData } from '@/features/rulebuilder/editorStore';
import type { RuleElementType } from '@/features/rules/types';

import {
  getRulesRuleElements,
  getRulesRuleElementsByElementId,
  postRulesCheckCompleteness,
  postRulesConnect,
  postRulesPublish,
  postRulesRuleElements,
  postRulesRuleElementsDelete,
  postRulesValidate,
} from '@/api/generated/rules/rules';
import { withHttpErrorMessage } from '@/features/rules/httpError';
import { responseText } from '@/utils/api-client';

export type RuleBranch = 'true_path' | 'false_path' | 'unknown_path';

/** The branch names /rules/connect takes. */
const API_BRANCH: Record<RuleBranch, string> = {
  true_path: 'true',
  false_path: 'false',
  unknown_path: 'unknown',
};

/** A stored rule element as the library lists it. */
export type DetailedRuleElementListItem = {
  item_id: string;
  element_id: string;
  graph_uri: string;
  element_type: RuleElementType;
  label: string;
};

export type EnsureRuleElementsResult = {
  createdIds: string[];
  existingIds: string[];
};

export const EXAMPLE_RULE_ELEMENTS: RuleData[] = [
  {
    id: 'decision-example-room-area',
    element_type: 'decision',
    target_class: 'Room',
    property_path: 'http://example.org/fbo/1.0/roomArea',
    operator: '>',
    value: 120,
    true_path: null,
    false_path: null,
    unknown_path: null,
    label: 'Example rule element',
    config: {
      library_category: 'Examples',
    },
    graph_uri: null,
    element_id: null,
  },
  {
    id: 'start-example',
    element_type: 'start',
    target_class: null,
    property_path: null,
    operator: null,
    value: null,
    true_path: null,
    false_path: null,
    unknown_path: null,
    label: 'Example start rule element - this name will be used for the entire rule',
    config: {
      library_category: 'Examples',
    },
    graph_uri: null,
    element_id: null,
  },
  {
    id: 'end-example-pass',
    element_type: 'end',
    target_class: null,
    property_path: null,
    operator: null,
    value: 'The rule passed',
    true_path: null,
    false_path: null,
    unknown_path: null,
    label: 'Example end rule element — Passed',
    config: {
      library_category: 'Examples',
      end_kind: 'output',
      output_text: 'The rule passed',
    },
    graph_uri: null,
    element_id: null,
  },
  {
    id: 'end-example-fail',
    element_type: 'end',
    target_class: null,
    property_path: null,
    operator: null,
    value: 'The rule did not pass',
    true_path: null,
    false_path: null,
    unknown_path: null,
    label: 'Example end rule element — Failed',
    config: {
      library_category: 'Examples',
      end_kind: 'output',
      output_text: 'The rule did not pass',
    },
    graph_uri: null,
    element_id: null,
  },
  {
    id: 'end-example-missing-data',
    element_type: 'end',
    target_class: null,
    property_path: null,
    operator: null,
    value: 'The rule is missing data and cannot be evaluated',
    true_path: null,
    false_path: null,
    unknown_path: null,
    label: 'Example end rule element — Missing data',
    config: {
      library_category: 'Examples',
      end_kind: 'missing_data',
      output_text: 'The rule is missing data and cannot be evaluated',
    },
    graph_uri: null,
    element_id: null,
  },
  // --- rule elements v2 -----------------------------------------------------------------------------------
  {
    id: 'derive-example-permitted-area',
    element_type: 'derive',
    target_class: 'https://firebim.org/ontologies/fbo/dk#FireCompartment',
    property_path: 'https://firebim.org/ontologies/fbo/dk#MaxAreaFireCompartment',
    operator: null,
    value: null,
    expression: '2000',
    true_path: null,
    false_path: null,
    unknown_path: null,
    label: 'Derive — permitted area = 2 000 m² (constant)',
    config: {
      library_category: 'Examples',
      description:
        'Writes a value on the target and continues. Put one of these on each branch of a flow, then compare the actual area with $ref → MaxAreaFireCompartment in one decision.',
    },
    graph_uri: null,
    element_id: null,
  },
  {
    id: 'derive-example-formula',
    element_type: 'derive',
    target_class: 'https://firebim.org/ontologies/fbo/lt#FireCompartment',
    property_path: 'https://firebim.org/ontologies/fbo/lt#MaxAreaFireCompartment',
    operator: null,
    value: null,
    expression:
      '$https://firebim.org/ontologies/fbo/lt#FsAreaConditionalFireCompartment * $https://firebim.org/ontologies/fbo/lt#GCoeficient * cosd(90 * $https://firebim.org/ontologies/fbo/lt#FireCompartmentHeight / $https://firebim.org/ontologies/fbo/lt#HabsCalculatedAltitude)',
    true_path: null,
    false_path: null,
    unknown_path: null,
    label: 'Derive — formula (Lithuanian Fg = Fs · G · cos(90°·H/Habs))',
    config: {
      library_category: 'Examples',
      description:
        '$<property> reads a value of the target; + - * / ^, min max abs round sqrt, sin cos tan (degrees: sind cosd tand), if(cond, a, b), lookup(). A missing input → Unknown → unknown path.',
    },
    graph_uri: null,
    element_id: null,
  },
  {
    id: 'derive-example-count',
    element_type: 'derive',
    target_class: 'https://firebim.org/ontologies/fbo/dk#BuildingFunctionalFireUnit',
    property_path: 'https://firebim.org/ontologies/fbo/dk#NumberOfExits',
    operator: null,
    value: null,
    expression:
      'sum($https://firebim.org/ontologies/fbo#hasSubitem/https://firebim.org/ontologies/fbo#hasSubitem/https://firebim.org/ontologies/fbo/dk#IsFireExit)',
    true_path: null,
    false_path: null,
    unknown_path: null,
    label: 'Derive — aggregate over a path: number of exit doors = sum(…/IsFireExit)',
    config: {
      library_category: 'Examples',
      description:
        'count / sum / min / max / avg / any / all over every value of a path (a/b/c walks the graph, ^p goes backwards). count of nothing is 0; the others are Unknown when the path has no values.',
    },
    graph_uri: null,
    element_id: null,
  },
  {
    id: 'derive-example-max-code',
    element_type: 'derive',
    target_class: 'https://firebim.org/ontologies/fbo/dk#BuildingFunctionalFireUnit',
    property_path: 'https://firebim.org/ontologies/fbo/dk#RiskClass',
    operator: null,
    value: null,
    expression:
      'max($https://firebim.org/ontologies/fbo#hasSubitem/https://firebim.org/ontologies/fbo/dk#RiskClass)',
    true_path: null,
    false_path: null,
    unknown_path: null,
    label: "Derive — highest code: unit RiskClass = max(compartments' RiskClass)",
    config: {
      library_category: 'Examples',
      description:
        'min/max on codes such as "RK1" < "RK2" < "RK4" or "AK2" < "AK3" compare the codes as text.',
    },
    graph_uri: null,
    element_id: null,
  },
  {
    id: 'decision-example-ref',
    element_type: 'decision',
    target_class: 'https://firebim.org/ontologies/fbo/dk#FireCompartment',
    property_path: 'https://firebim.org/ontologies/fbo/dk#AreaFireCompartment',
    operator: '<=',
    value: { $ref: 'https://firebim.org/ontologies/fbo/dk#MaxAreaFireCompartment' },
    true_path: null,
    false_path: null,
    unknown_path: null,
    label: 'Decision — compare with another property ($ref): area ≤ permitted area',
    config: {
      library_category: 'Examples',
      description:
        'The value is read from another property of the same target — typically one a derive element wrote just before.',
    },
    graph_uri: null,
    element_id: null,
  },
  {
    id: 'decision-example-exists',
    element_type: 'decision',
    target_class: 'https://firebim.org/ontologies/fbo/dk#FireCompartment',
    property_path:
      'https://firebim.org/ontologies/fbo/dk#partOf/https://firebim.org/ontologies/fbo/dk#EmergencyExitLighting',
    operator: 'exists',
    value: null,
    true_path: null,
    false_path: null,
    unknown_path: null,
    label: 'Decision — presence check (exists): emergency exit lighting in the unit?',
    config: {
      library_category: 'Examples',
      description:
        '"exists" is True when the path has a value and False otherwise — never Unknown. The path walks partOf to the bygningsafsnit first.',
    },
    graph_uri: null,
    element_id: null,
  },
  {
    id: 'decision-example-classification',
    element_type: 'decision',
    target_class: 'https://firebim.org/ontologies/fbo/dk#FireCompartment',
    property_path: 'https://firebim.org/ontologies/fbo/dk#RiskClass',
    operator: '==',
    value: ['RK1', 'RK2'],
    true_path: null,
    false_path: null,
    unknown_path: null,
    label: 'Decision — classification check: risk class is RK1 or RK2',
    config: {
      library_category: 'Examples',
      description:
        'Codes such as RiskClass / UseCategory / a fire-resistance class are compared as text. A list means "one of"; a single code ("AK2") is an exact match. Several values on the target → Unknown, never a guess.',
    },
    graph_uri: null,
    element_id: null,
  },
  {
    id: 'end-example-rule-link',
    element_type: 'end',
    target_class: null,
    property_path: null,
    operator: null,
    value: '→ dk-compartments-size-ak2-v2',
    true_path: null,
    false_path: null,
    unknown_path: null,
    label: 'End — continue in another rule (link)',
    config: {
      library_category: 'Examples',
      end_kind: 'rule',
      next_rule: 'dk-compartments-size-ak2-v2',
      output_text: '→ dk-compartments-size-ak2-v2',
      description:
        'In the RuleBook the linked rule runs right after this one, only for the targets that ended here — the "What is the maximum area?" dispatcher uses six of these.',
    },
    graph_uri: null,
    element_id: null,
  },
];

export function isRuleElementType(value: unknown): value is RuleElementType {
  return value === 'start' || value === 'decision' || value === 'derive' || value === 'end';
}

function optionalString(value: unknown): string | null {
  return typeof value === 'string' ? value : null;
}

/**
 * A fetched rule element as the canvas uses it. The API sends the decompiled element as an untyped
 * object, with its type in `node_type`, and the element's graph next to it.
 */
function toRuleData(response: RuleElementFetchResponse): RuleData {
  const element = response.rule_element ?? {};
  const id = String(element.id ?? '');

  return {
    id,
    element_id: id,
    element_type: isRuleElementType(element.node_type) ? element.node_type : 'decision',
    target_class: optionalString(element.target_class),
    property_path: optionalString(element.property_path),
    operator: optionalString(element.operator),
    value: element.value,
    expression: optionalString(element.expression),
    true_path: optionalString(element.true_path),
    false_path: optionalString(element.false_path),
    unknown_path: optionalString(element.unknown_path),
    label: optionalString(element.label),
    config:
      element.config && typeof element.config === 'object'
        ? (element.config as Record<string, unknown>)
        : {},
    graph_uri: response.graph_uri,
  };
}

/** POST /rules/rule-elements/delete. */
export async function deleteRuleElement(elementId: string): Promise<RuleElementDeleteResponse> {
  if (!elementId) {
    throw new Error('Delete rule element failed: missing element_id');
  }

  return withHttpErrorMessage(
    postRulesRuleElementsDelete({ element_id: elementId }),
    (status, body) => `Delete rule element failed: ${status} ${body}`,
  );
}

/** POST /rules/connect, with the canvas's branch name. */
export async function connectRuleElementBranch(
  request: Omit<RuleConnectRequest, 'branch'> & { branch: RuleBranch },
): Promise<RuleConnectResponse> {
  return withHttpErrorMessage(postRulesConnect({ ...request, branch: API_BRANCH[request.branch] }));
}

export async function checkRuleCompleteness(
  request: RuleCompletenessRequest,
): Promise<RuleCompletenessResponse> {
  return withHttpErrorMessage(postRulesCheckCompleteness(request));
}

export async function validateRule(request: RuleValidateRequest): Promise<RuleValidateResponse> {
  return withHttpErrorMessage(postRulesValidate(request));
}

export async function publishRule(request: RulePublishRequest): Promise<RulePublishResponse> {
  return withHttpErrorMessage(postRulesPublish(request));
}

/** GET /rules/rule-elements; an HTTP error is logged and gives an empty list. */
export async function listRuleElements(): Promise<RuleElementListItem[]> {
  try {
    const data = await getRulesRuleElements();
    return data.rule_elements ?? [];
  } catch (error) {
    if (isAxiosError(error) && error.response) {
      console.error(`List rule elements failed: ${error.response.status}`);
      return [];
    }
    throw error;
  }
}

export async function getRuleElement(id: string): Promise<{ rule_element: RuleData }> {
  const data = await withHttpErrorMessage(getRulesRuleElementsByElementId(id));
  return { rule_element: toRuleData(data) };
}

/** The stored rule element, or null when there is none (404). */
export async function getRuleElementOrNull(id: string): Promise<{ rule_element: RuleData } | null> {
  try {
    const data = await getRulesRuleElementsByElementId(id);
    return { rule_element: toRuleData(data) };
  } catch (error) {
    if (!isAxiosError(error) || !error.response) throw error;
    const { status, data } = error.response;
    if (status === 404) return null;
    throw new Error(`Get rule element failed: ${status} ${responseText(data)}`);
  }
}

export async function listRuleElementsDetailed(): Promise<DetailedRuleElementListItem[]> {
  const basic = await listRuleElements();
  const detailed = await Promise.all(
    basic.map(
      async (item: RuleElementListItem, index: number): Promise<DetailedRuleElementListItem> => {
        const id = item.element_id || `rule-element-${index}`;
        const listElementType = isRuleElementType(item.element_type) ? item.element_type : null;
        const listLabel = item.label?.trim() || null;

        if (listLabel && listElementType !== null) {
          return {
            item_id: `api:${id}`,
            element_id: id,
            graph_uri: item.graph_uri,
            element_type: listElementType,
            label: listLabel,
          };
        }

        try {
          const res = await getRuleElement(id);
          const ruleElement = res.rule_element;

          return {
            item_id: `api:${id}`,
            element_id: id,
            graph_uri: item.graph_uri || ruleElement.graph_uri || '',
            element_type: ruleElement.element_type,
            label: ruleElement.label || ruleElement.id || id,
          };
        } catch {
          return {
            item_id: `api:${id}`,
            element_id: id,
            graph_uri: item.graph_uri,
            element_type: listElementType ?? 'decision',
            label: listLabel || id,
          };
        }
      },
    ),
  );

  return detailed;
}

/** POST /rules/rule-elements. The API reads the payload fields and ignores the canvas's others. */
export async function publishRuleElement(payload: RuleData): Promise<RuleElementPublishResponse> {
  return withHttpErrorMessage(postRulesRuleElements(payload));
}

export async function ensureExampleRuleElements(): Promise<EnsureRuleElementsResult> {
  const createdIds: string[] = [];
  const existingIds: string[] = [];

  for (const example of EXAMPLE_RULE_ELEMENTS) {
    const existing = await getRuleElementOrNull(example.id);

    if (existing?.rule_element) {
      existingIds.push(example.id);
      continue;
    }

    await publishRuleElement({
      ...example,
      element_id: null,
      graph_uri: null,
      true_path: null,
      false_path: null,
      unknown_path: null,
    });

    createdIds.push(example.id);
  }

  return {
    createdIds,
    existingIds,
  };
}
