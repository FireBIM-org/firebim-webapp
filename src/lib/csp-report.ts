/**
 * Parsing for Content-Security-Policy violation reports (src/pages/api/csp-report.ts).
 * Handles both formats browsers send:
 * - `application/csp-report` (report-uri): `{"csp-report": {"document-uri": ..., ...}}`
 * - `application/reports+json` (Reporting API, report-to): `[{"type": "csp-violation", "body": {...}}]`
 */

export interface CspViolation {
  documentUri?: string;
  blockedUri?: string;
  directive?: string;
  disposition?: string;
  sourceFile?: string;
  line?: number;
}

/** Most reports kept from one request body (the Reporting API batches them). */
export const MAX_REPORTS_PER_BODY = 20;

type Json = Record<string, unknown>;

function str(value: unknown): string | undefined {
  return typeof value === 'string' && value ? value.slice(0, 500) : undefined;
}

/**
 * Keeps origin and path of a URL, dropping query string and fragment (they can carry tokens).
 * Keywords such as `inline`, `eval` or `data` are kept as they are.
 */
export function trimReportUrl(value: unknown): string | undefined {
  const text = str(value);
  if (!text) return undefined;
  try {
    const url = new URL(text);
    if (url.protocol === 'http:' || url.protocol === 'https:')
      return `${url.origin}${url.pathname}`;
    return url.protocol.replace(/:$/, '');
  } catch {
    return text;
  }
}

function fromLegacy(report: Json): CspViolation {
  const line = report['line-number'];
  return {
    documentUri: trimReportUrl(report['document-uri']),
    blockedUri: trimReportUrl(report['blocked-uri']),
    directive: str(report['effective-directive']) ?? str(report['violated-directive']),
    disposition: str(report.disposition),
    sourceFile: trimReportUrl(report['source-file']),
    line: typeof line === 'number' ? line : undefined,
  };
}

function fromReportingApi(body: Json): CspViolation {
  const line = body.lineNumber;
  return {
    documentUri: trimReportUrl(body.documentURL),
    blockedUri: trimReportUrl(body.blockedURL),
    directive: str(body.effectiveDirective),
    disposition: str(body.disposition),
    sourceFile: trimReportUrl(body.sourceFile),
    line: typeof line === 'number' ? line : undefined,
  };
}

/** The violations in a report body; empty for anything that isn't a CSP report. */
export function parseCspReports(raw: string): CspViolation[] {
  let parsed: unknown;
  try {
    parsed = JSON.parse(raw);
  } catch {
    return [];
  }
  if (Array.isArray(parsed)) {
    return parsed
      .filter(
        (item): item is Json =>
          !!item && typeof item === 'object' && (item as Json).type === 'csp-violation',
      )
      .map((item) =>
        item.body && typeof item.body === 'object' ? fromReportingApi(item.body as Json) : {},
      )
      .slice(0, MAX_REPORTS_PER_BODY);
  }
  if (parsed && typeof parsed === 'object') {
    const report = (parsed as Json)['csp-report'];
    if (report && typeof report === 'object') return [fromLegacy(report as Json)];
  }
  return [];
}
