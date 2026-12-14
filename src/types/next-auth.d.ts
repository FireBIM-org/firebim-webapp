import { DefaultSession } from 'next-auth';

declare module 'next-auth' {
  interface Session extends DefaultSession {
    accessToken?: string;
    error?: string;
    user: {
      id: string;
      username?: string;
    } & DefaultSession['user'];
  }
}

declare module 'next-auth/jwt' {
  interface JWT {
    accessToken?: string;
    refreshToken?: string;
    /** Sent to Authentik as id_token_hint on logout (/api/logout); not copied into the session. */
    idToken?: string;
    expiresAt?: number;
    username?: string;
    error?: string;
    sub?: string;
  }
}
