import { describe, expect, it } from 'vitest';

import { fetchIgnorePrefix, trimEndpoint, unsupportedOtlpProtocol } from './otel-config';

describe('fetchIgnorePrefix', () => {
  it('normalises the backend URL like @vercel/otel normalises request URLs', () => {
    const matches = (backend: string, requestUrl: string) =>
      new URL(requestUrl).toString().startsWith(fetchIgnorePrefix(backend)!);
    expect(
      matches(
        'http://firebim-api.firebim.svc.cluster.local:8000',
        'http://firebim-api.firebim.svc.cluster.local:8000/models',
      ),
    ).toBe(true);
    expect(matches('http://api:80', 'http://api:80/models')).toBe(true);
    expect(matches('https://API.example.org:443/', 'https://api.example.org/models')).toBe(true);
    expect(matches('http://api:8000', 'http://api:8001/models')).toBe(false);
    expect(matches('http://api:8000', 'http://api:8000@evil.example/x')).toBe(false);
  });

  it('is undefined for an invalid URL', () => {
    expect(fetchIgnorePrefix('not a url')).toBeUndefined();
  });
});

describe('unsupportedOtlpProtocol', () => {
  it('accepts the HTTP protocols and an unset value', () => {
    expect(unsupportedOtlpProtocol({})).toBeUndefined();
    expect(
      unsupportedOtlpProtocol({ OTEL_EXPORTER_OTLP_PROTOCOL: 'http/protobuf' }),
    ).toBeUndefined();
    expect(unsupportedOtlpProtocol({ OTEL_EXPORTER_OTLP_PROTOCOL: 'HTTP/JSON' })).toBeUndefined();
  });

  it('reports grpc, preferring the traces-specific variable', () => {
    expect(unsupportedOtlpProtocol({ OTEL_EXPORTER_OTLP_PROTOCOL: 'grpc' })).toBe('grpc');
    expect(
      unsupportedOtlpProtocol({
        OTEL_EXPORTER_OTLP_PROTOCOL: 'grpc',
        OTEL_EXPORTER_OTLP_TRACES_PROTOCOL: 'http/protobuf',
      }),
    ).toBeUndefined();
  });
});

describe('trimEndpoint', () => {
  it('drops trailing slashes so the exporter does not build //v1/traces', () => {
    expect(trimEndpoint('http://alloy:4318/')).toBe('http://alloy:4318');
    expect(trimEndpoint('http://alloy:4318')).toBe('http://alloy:4318');
    expect(trimEndpoint('  ')).toBeUndefined();
    expect(trimEndpoint(undefined)).toBeUndefined();
  });
});
