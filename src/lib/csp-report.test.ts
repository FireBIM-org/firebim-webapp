import { describe, expect, it } from 'vitest';

import { MAX_REPORTS_PER_BODY, parseCspReports, trimReportUrl } from './csp-report';

describe('parseCspReports', () => {
  it('reads a report-uri (application/csp-report) body', () => {
    const raw = JSON.stringify({
      'csp-report': {
        'document-uri': 'https://app.example.org/viewer?token=secret#x',
        'blocked-uri': 'https://cdn.example.com/lib.js?v=1',
        'effective-directive': 'script-src-elem',
        disposition: 'report',
        'source-file': 'https://app.example.org/_next/static/chunk.js',
        'line-number': 12,
      },
    });
    expect(parseCspReports(raw)).toEqual([
      {
        documentUri: 'https://app.example.org/viewer',
        blockedUri: 'https://cdn.example.com/lib.js',
        directive: 'script-src-elem',
        disposition: 'report',
        sourceFile: 'https://app.example.org/_next/static/chunk.js',
        line: 12,
      },
    ]);
  });

  it('reads Reporting API (application/reports+json) batches and skips other report types', () => {
    const raw = JSON.stringify([
      {
        type: 'csp-violation',
        body: {
          documentURL: 'https://app.example.org/',
          blockedURL: 'inline',
          effectiveDirective: 'style-src-attr',
        },
      },
      { type: 'deprecation', body: { id: 'x' } },
    ]);
    expect(parseCspReports(raw)).toEqual([
      {
        documentUri: 'https://app.example.org/',
        blockedUri: 'inline',
        directive: 'style-src-attr',
        disposition: undefined,
        sourceFile: undefined,
        line: undefined,
      },
    ]);
  });

  it('caps a batch and ignores junk', () => {
    const batch = Array.from({ length: 50 }, () => ({ type: 'csp-violation', body: {} }));
    expect(parseCspReports(JSON.stringify(batch))).toHaveLength(MAX_REPORTS_PER_BODY);
    expect(parseCspReports('not json')).toEqual([]);
    expect(parseCspReports('{"something": 1}')).toEqual([]);
    expect(parseCspReports('null')).toEqual([]);
  });
});

describe('trimReportUrl', () => {
  it('drops query and fragment, keeps keywords and schemes', () => {
    expect(trimReportUrl('https://a.example/p?q=1#f')).toBe('https://a.example/p');
    expect(trimReportUrl('eval')).toBe('eval');
    expect(trimReportUrl('data:image/png;base64,AAAA')).toBe('data');
    expect(trimReportUrl(42)).toBeUndefined();
  });
});
