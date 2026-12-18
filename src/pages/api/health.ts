import type { NextApiRequest, NextApiResponse } from 'next';

import { configValue } from '../../config/env';
import {
  type HealthReport,
  NOT_CONFIGURED,
  aggregateHealth,
  resolveHealthConfig,
  runHealthCheck,
} from '../../lib/health';

/**
 * Aggregate health of the webapp's dependencies, for humans, blackbox probes and dashboards.
 * Not used by Kubernetes probes: they use /api/livez, so a slow API or an authorization server outage
 * never restarts the webapp.
 */

const API_BACKEND = (process.env.API_BACKEND_URL || 'http://localhost:8000').replace(/\/+$/, '');
// The issuer's discovery document, fetched from inside the cluster when OIDC_INTERNAL_URL is set
// (the public issuer URL may not be reachable from the pod).
const OIDC_ISSUER_URL = (
  process.env.OIDC_INTERNAL_URL?.trim() ||
  configValue(process.env.NEXT_PUBLIC_OIDC_ISSUER) ||
  ''
).replace(/\/+$/, '');
const CONFIG = resolveHealthConfig(process.env);

export default async function handler(_req: NextApiRequest, res: NextApiResponse<HealthReport>) {
  // Run upstream checks concurrently to avoid additive timeouts
  const [api, authServer] = await Promise.all([
    runHealthCheck(`${API_BACKEND}/health`, CONFIG.apiTimeoutMs),
    OIDC_ISSUER_URL
      ? runHealthCheck(
          `${OIDC_ISSUER_URL}/.well-known/openid-configuration`,
          CONFIG.authServerTimeoutMs,
        )
      : NOT_CONFIGURED,
  ]);

  const { httpStatus, report } = aggregateHealth({ api, auth_server: authServer });
  res.setHeader('Cache-Control', 'no-store');
  res.status(httpStatus).json(report);
}
