import type { RulePublishResponse } from '@/api/generated/api.schemas';

export type RuleUploadOutcome = { saved: true; message: string } | { saved: false; error: string };

/**
 * What to tell the user after publishing an uploaded rule. A 200 from POST /rules/publish does not
 * mean the rule was stored: with `published: false` storage failed and nothing was saved. The
 * lint warnings are listed either way.
 */
export function ruleUploadOutcome(
  result: RulePublishResponse,
  fileName: string,
): RuleUploadOutcome {
  const label = result.label || result.rule_id || fileName;
  const warnings = (result.warnings ?? []).filter(Boolean);
  const warningText = warnings.length > 0 ? ` · Warnings: ${warnings.join('; ')}` : '';
  if (!result.published) {
    const reason = result.message || result.error || 'the API could not store it';
    return {
      saved: false,
      error: `Rule ${label} was not saved: ${reason}. Try again.${warningText}`,
    };
  }
  return { saved: true, message: `Uploaded rule: ${label}${warningText}` };
}
