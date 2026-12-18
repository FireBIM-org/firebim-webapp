import { describe, expect, it } from 'vitest';

import type { RulePublishResponse } from '@/api/generated/api.schemas';

import { ruleUploadOutcome } from './ruleUpload';

describe('ruleUploadOutcome', () => {
  it('reports a stored rule with its warnings', () => {
    const result: RulePublishResponse = {
      published: true,
      rule_id: 'r1',
      label: 'Fire compartments',
      warnings: ['element x is not reachable from the entry'],
    };
    expect(ruleUploadOutcome(result, 'rule.json')).toEqual({
      saved: true,
      message:
        'Uploaded rule: Fire compartments · Warnings: element x is not reachable from the entry',
    });
  });

  it('falls back to the rule id, then the file name', () => {
    expect(ruleUploadOutcome({ published: true, rule_id: 'r1' }, 'rule.json')).toEqual({
      saved: true,
      message: 'Uploaded rule: r1',
    });
    expect(ruleUploadOutcome({ published: true }, 'rule.json')).toEqual({
      saved: true,
      message: 'Uploaded rule: rule.json',
    });
  });

  it('reports a 200 with published false as not saved, with the reason and the warnings', () => {
    const result: RulePublishResponse = {
      published: false,
      rule_id: 'r1',
      label: 'Fire compartments',
      success: false,
      error: 'storage_error',
      message: 'Temporary backend storage issue while publishing rule',
      fallback: true,
      warnings: [
        'property p is written by several derive elements (d1, d2); per path the last writer wins',
      ],
    };
    expect(ruleUploadOutcome(result, 'rule.json')).toEqual({
      saved: false,
      error:
        'Rule Fire compartments was not saved: Temporary backend storage issue while publishing rule. Try again.' +
        ' · Warnings: property p is written by several derive elements (d1, d2); per path the last writer wins',
    });
  });

  it('gives a reason when the failed response has none', () => {
    expect(ruleUploadOutcome({ published: false, rule_id: 'r1' }, 'rule.json')).toEqual({
      saved: false,
      error: 'Rule r1 was not saved: the API could not store it. Try again.',
    });
  });
});
