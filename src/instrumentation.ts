import { registerOTel } from '@vercel/otel';

import { fetchIgnorePrefix, trimEndpoint, unsupportedOtlpProtocol } from './lib/otel-config';

/**
 * OpenTelemetry for the Next.js server (picked up automatically by Next).
 *
 * Configured from the standard OTEL_* env vars (endpoint, protocol, sampler, resource attributes).
 * Telemetry is a complete no-op unless an OTLP endpoint is set, so local dev and tests are unaffected.
 * Only the http/protobuf and http/json protocols work: @vercel/otel has no gRPC exporter.
 */
export function register() {
  const endpoint =
    process.env.OTEL_EXPORTER_OTLP_TRACES_ENDPOINT || process.env.OTEL_EXPORTER_OTLP_ENDPOINT;
  if (!endpoint || process.env.OTEL_SDK_DISABLED?.toLowerCase() === 'true') return;

  const protocol = unsupportedOtlpProtocol(process.env);
  if (protocol) {
    // @vercel/otel would fall back to an exporter without a URL (localhost:4318) and drop
    // every trace silently, so say so and stay off.
    console.warn(
      `OpenTelemetry disabled: OTLP protocol "${protocol}" is not supported by the webapp; ` +
        'use http/protobuf or http/json.',
    );
    return;
  }

  // The exporter appends /v1/traces to the base endpoint; a trailing slash would give //v1/traces.
  const baseEndpoint = trimEndpoint(process.env.OTEL_EXPORTER_OTLP_ENDPOINT);
  if (baseEndpoint) process.env.OTEL_EXPORTER_OTLP_ENDPOINT = baseEndpoint;

  const ignorePrefix = fetchIgnorePrefix(process.env.API_BACKEND_URL || 'http://localhost:8000');

  registerOTel({
    serviceName: process.env.OTEL_SERVICE_NAME || 'firebim-webapp',
    instrumentationConfig: {
      fetch: {
        // The API proxy creates its own client span and injects traceparent itself.
        // The generic fetch instrumentation clones every response body to measure it,
        // which would buffer large streamed downloads in memory.
        ignoreUrls: ignorePrefix ? [ignorePrefix] : [],
      },
    },
  });
}
