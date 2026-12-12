/**
 * Pure helpers for src/instrumentation.ts, kept free of OpenTelemetry imports so they can be
 * unit tested.
 */

/** OTLP protocols the @vercel/otel exporter supports. Any other value loses every trace. */
export const SUPPORTED_OTLP_PROTOCOLS = ['http/protobuf', 'http/json'] as const;

/**
 * Prefix for the fetch instrumentation's `ignoreUrls`. @vercel/otel compares it with the
 * normalised request URL (`new URL(url).toString()`), so the backend URL must be normalised
 * the same way: `http://api:80` or an upper-case host would otherwise never match.
 */
export function fetchIgnorePrefix(apiBackendUrl: string): string | undefined {
  try {
    return `${new URL(apiBackendUrl).origin}/`;
  } catch {
    return undefined;
  }
}

/** The configured traces protocol when @vercel/otel cannot export with it, else undefined. */
export function unsupportedOtlpProtocol(
  env: Record<string, string | undefined>,
): string | undefined {
  const protocol = (
    env.OTEL_EXPORTER_OTLP_TRACES_PROTOCOL || env.OTEL_EXPORTER_OTLP_PROTOCOL
  )?.trim();
  if (!protocol) return undefined;
  return (SUPPORTED_OTLP_PROTOCOLS as readonly string[]).includes(protocol.toLowerCase())
    ? undefined
    : protocol;
}

/** Endpoint without trailing slashes: the exporter appends `/v1/traces` to it. */
export function trimEndpoint(value: string | undefined): string | undefined {
  return value?.trim().replace(/\/+$/, '') || undefined;
}
