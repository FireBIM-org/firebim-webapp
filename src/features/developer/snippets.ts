import type { ServiceAccountAuthMethod } from '@/api/generated/api.schemas';

export interface SnippetInput {
  tokenEndpoint: string;
  apiHost: string;
  clientId: string;
  authMethod: ServiceAccountAuthMethod;
  scopes: readonly string[];
}

/**
 * "How to call the API" for a service account: the standard client-credentials grant at the
 * issuer's token endpoint, then a call with the access token. Service-account tokens are plain
 * Bearer tokens.
 */
export function clientCredentialsSnippet(input: SnippetInput): string {
  const scope = input.scopes.join(' ');
  const api = input.apiHost;
  if (input.authMethod === 'client_secret') {
    return [
      '# Client credentials with a client secret (curl and jq)',
      `CLIENT_ID='${input.clientId}'`,
      "CLIENT_SECRET='...'   # shown once when it was created or rotated",
      `TOKEN=$(curl -s -u "$CLIENT_ID:$CLIENT_SECRET" \\`,
      `  -d grant_type=client_credentials${scope ? ` -d 'scope=${scope}'` : ''} \\`,
      `  '${input.tokenEndpoint}' | jq -r .access_token)`,
      `curl -H "Authorization: Bearer $TOKEN" '${api}/ifc-models'`,
    ].join('\n');
  }
  return [
    '# Client credentials with a key pair (private_key_jwt, RFC 7523), Python and Authlib',
    'from authlib.integrations.requests_client import OAuth2Session',
    'from authlib.oauth2.rfc7523 import PrivateKeyJWT',
    '',
    `TOKEN_ENDPOINT = '${input.tokenEndpoint}'`,
    "private_key = open('private-key.pem').read()  # the key whose public part you registered",
    `session = OAuth2Session('${input.clientId}', private_key,`,
    "                        token_endpoint_auth_method='private_key_jwt'" +
      (scope ? `, scope='${scope}')` : ')'),
    'session.register_client_auth_method(PrivateKeyJWT(TOKEN_ENDPOINT))',
    "session.fetch_token(TOKEN_ENDPOINT, grant_type='client_credentials')",
    `print(session.get('${api}/ifc-models').json())`,
  ].join('\n');
}
