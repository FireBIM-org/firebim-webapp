import { describe, expect, it } from 'vitest';

import { publicIssuerHeaders } from './authentik-refresh';

describe('publicIssuerHeaders', () => {
  it('forwards the public host and scheme when the refresh uses the internal URL', () => {
    expect(
      publicIssuerHeaders(
        'https://auth.example.org/application/o/firebim',
        'http://authentik-server.firebim.svc.cluster.local/application/o/firebim',
      ),
    ).toEqual({ 'X-Forwarded-Host': 'auth.example.org', 'X-Forwarded-Proto': 'https' });
  });

  it('keeps a non-default port of the public URL (local Docker Compose)', () => {
    expect(
      publicIssuerHeaders(
        'http://localhost:9080/application/o/firebim',
        'http://authentik-server:9000/application/o/firebim',
      ),
    ).toEqual({ 'X-Forwarded-Host': 'localhost:9080', 'X-Forwarded-Proto': 'http' });
  });

  it('sends nothing when the refresh already goes to the public issuer', () => {
    expect(
      publicIssuerHeaders(
        'https://auth.example.org/application/o/firebim',
        'https://auth.example.org/application/o/firebim',
      ),
    ).toEqual({});
  });
});
