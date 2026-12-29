import { type JWTVerifyGetKey, createRemoteJWKSet, jwtVerify } from 'jose';

/**
 * Verifies the signed identity token a zero-trust gateway (Cloudflare Access or similar) adds to each request, after it has done
 * the sign-in and the second factor. The back office never trusts a header it cannot verify: signature, issuer, audience and
 * expiry are all checked, the algorithm is pinned, and anything unusual is simply "not signed in".
 */

export interface GatewayIdentity {
  /** The person's email, lower-case. A token with no email (a machine token) is refused: staff sessions are for people. */
  email: string;
  /** The identity provider's own id for the person. */
  subject: string;
  /** When the gateway issued the token, which is when the person last proved themselves there. */
  issuedAt: Date;
  expiresAt: Date;
}

export interface GatewayConfig {
  /** For Cloudflare Access: https://<team>.cloudflareaccess.com */
  issuer: string;
  /** The application's audience tag. A token minted for another application is refused. */
  audience: string;
  /** In production a remote key set (see `remoteKeys`); in tests a local one. */
  keys: JWTVerifyGetKey;
  clockToleranceSeconds?: number;
}

const MAX_TOKEN_LENGTH = 8192;

/** Returns null for every failure, so a caller cannot tell the reasons apart and an attacker learns nothing from the difference. */
export function createGatewayVerifier(config: GatewayConfig) {
  return async (token: string | undefined): Promise<GatewayIdentity | null> => {
    if (!token || token.length > MAX_TOKEN_LENGTH) return null;
    try {
      const { payload } = await jwtVerify(token, config.keys, {
        issuer: config.issuer,
        audience: config.audience,
        // Pinned: a token cannot pick "none" or a symmetric algorithm keyed with the public key.
        algorithms: ['RS256', 'ES256'],
        clockTolerance: config.clockToleranceSeconds ?? 5,
        requiredClaims: ['exp', 'iat', 'sub'],
      });
      const email = typeof payload.email === 'string' ? payload.email.trim().toLowerCase() : '';
      if (!/^[^@\s]{1,64}@[^@\s]+$/.test(email) || email.length > 254) return null;
      if (typeof payload.sub !== 'string' || payload.sub.length === 0 || payload.sub.length > 512)
        return null;
      if (typeof payload.iat !== 'number' || typeof payload.exp !== 'number') return null;
      return {
        email,
        subject: payload.sub,
        issuedAt: new Date(payload.iat * 1000),
        expiresAt: new Date(payload.exp * 1000),
      };
    } catch {
      return null; // a key lookup that fails is "not signed in", never "allowed"
    }
  };
}

export type GatewayVerifier = ReturnType<typeof createGatewayVerifier>;

/**
 * The keys Cloudflare publishes for a team. They rotate, so they are fetched (and cached) rather than copied into settings.
 * `new URL(`${issuer}/cdn-cgi/access/certs`)` is where Cloudflare serves them.
 */
export const remoteKeys = (issuer: string, override?: string): JWTVerifyGetKey =>
  createRemoteJWKSet(new URL(override ?? `${issuer}/cdn-cgi/access/certs`));
