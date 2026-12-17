import { beforeEach, describe, expect, it, vi } from 'vitest';

const { listOntologies, listOntologyCatalogTerms, validateRuleTerms } = vi.hoisted(() => ({
  listOntologies: vi.fn(),
  listOntologyCatalogTerms: vi.fn(),
  validateRuleTerms: vi.fn(),
}));

vi.mock('@/api/generated/ontologies/ontologies', () => ({ getOntologies: listOntologies }));
vi.mock('@/api/generated/lexicon/lexicon', () => ({
  getLexiconCatalogByOntologyFamilyByCountryByVersionTerms: listOntologyCatalogTerms,
  postLexiconCatalogRuleTermValidation: validateRuleTerms,
}));

import {
  refreshOntologyLibrary,
  searchOntologyLibraryTerms,
  validateRuleTermsAgainstOntologyLibrary,
} from './library';

describe('searchOntologyLibraryTerms', () => {
  beforeEach(() => {
    listOntologyCatalogTerms.mockReset();
    listOntologies.mockReset();
  });

  it('discovers every ontology stored by the backend', async () => {
    listOntologies.mockResolvedValue({
      count: 3,
      ontologies: [
        { ontology_family: 'fbo', country: 'be', latest_version: '2026.09.04' },
        { ontology_family: 'fbo', country: 'dk', latest_version: '2026.09.04' },
        { ontology_family: 'fbo', country: 'pt', latest_version: '2026.09.04' },
      ],
    });

    const library = await refreshOntologyLibrary();

    expect(library.map((entry) => entry.id)).toEqual(
      expect.arrayContaining(['fbo/be/latest', 'fbo/dk/latest', 'fbo/pt/latest']),
    );
  });

  it('returns class suggestions from each selected ontology', async () => {
    listOntologyCatalogTerms.mockResolvedValue({
      terms: [
        {
          term_id: 'Room',
          uri: 'https://example.test/Room',
          kind: 'class',
          label: 'Room',
          is_predefined_type: false,
        },
        {
          term_id: 'area',
          uri: 'https://example.test/area',
          kind: 'datatype_property',
          label: 'Area',
          is_predefined_type: false,
        },
      ],
    });

    const suggestions = await searchOntologyLibraryTerms(
      ['fbo/dk/latest', 'ifc/global/latest'],
      'target_class',
      'room',
    );

    expect(listOntologyCatalogTerms).toHaveBeenCalledTimes(2);
    expect(listOntologyCatalogTerms).toHaveBeenCalledWith('fbo', 'dk', 'latest', {
      search: 'room',
      limit: 40,
    });
    expect(suggestions).toHaveLength(2);
    expect(suggestions.every((term) => term.term_id === 'Room')).toBe(true);
    expect(suggestions.map((term) => term.ontology_label)).toEqual(['FBO DK', 'IFC']);
  });

  it('keeps property terms and excludes property sets', async () => {
    listOntologyCatalogTerms.mockResolvedValue({
      terms: [
        {
          term_id: 'area',
          uri: 'https://example.test/area',
          kind: 'datatype_property',
          label: 'Area',
          is_predefined_type: false,
        },
        {
          term_id: 'dimensions',
          uri: 'https://example.test/dimensions',
          kind: 'property_set',
          label: 'Dimensions',
          is_predefined_type: false,
        },
      ],
    });

    const suggestions = await searchOntologyLibraryTerms(
      ['rir/global/latest'],
      'property_path',
      '',
    );

    expect(suggestions.map((term) => term.term_id)).toEqual(['area']);
  });
});

describe('validateRuleTermsAgainstOntologyLibrary', () => {
  const rule = { id: 'r1', entry: 'start', elements: [] };

  beforeEach(() => {
    validateRuleTerms.mockReset();
  });

  it('validates against the selected ontologies', async () => {
    const stats = {
      rule_count: 1,
      ontology_count: 1,
      validated_node_count: 0,
      validated_field_count: 0,
      invalid_node_count: 0,
      issue_count: 0,
    };
    validateRuleTerms.mockResolvedValue({ valid: true, stats });

    const result = await validateRuleTermsAgainstOntologyLibrary(['fbo/dk/latest'], rule);

    expect(validateRuleTerms).toHaveBeenCalledWith({
      selected_ontologies: [{ ontology_family: 'fbo', country: 'dk', version: 'latest' }],
      rule,
    });
    // `issues` is optional in the spec; callers get a list.
    expect(result).toEqual({ valid: true, stats, issues: [] });
  });

  it('calls nothing without a selected ontology', async () => {
    const result = await validateRuleTermsAgainstOntologyLibrary([], rule);

    expect(validateRuleTerms).not.toHaveBeenCalled();
    expect(result.valid).toBe(true);
    expect(result.issues).toEqual([]);
  });
});
