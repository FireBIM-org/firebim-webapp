import type { NextConfig } from "next";

const securityHeaders = [
  { key: 'Strict-Transport-Security', value: 'max-age=31536000; includeSubDomains' },
  { key: 'X-Content-Type-Options', value: 'nosniff' },
  { key: 'Referrer-Policy', value: 'strict-origin-when-cross-origin' },
  { key: 'Permissions-Policy', value: 'camera=(), microphone=(), geolocation=()' },
  // The Content-Security-Policy and X-Frame-Options headers are set per request by src/proxy.ts
  // (src/lib/csp.ts): the policy carries a fresh script nonce and the configured API and issuer.
  { key: 'Reporting-Endpoints', value: 'csp-endpoint="/api/csp-report"' },
];

const nextConfig: NextConfig = {
  reactStrictMode: true,
  output: 'standalone',
  poweredByHeader: false,
  async headers() {
    return [{ source: '/:path*', headers: securityHeaders }];
  },
  turbopack: {
    root: __dirname,
    resolveAlias: {
      "env": "./src/utils/next-dummy.ts",
      "wasi_snapshot_preview1": "./src/utils/next-dummy.ts"
    }
  }
};

export default nextConfig;
