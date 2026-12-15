// -----------------------------------------------------------------------------
// Token revocation.
//
// Fix round 4 (TRM-B01): a real, Postgres-backed check. Logging out
// (POST /auth/sign-out) and revoking a device (POST /devices/revoke) write a
// row to `revoked_sessions`; every HTTP request and WebSocket upgrade then
// rejects a token whose login is in that table.
//
// A "login" is keyed by the Cognito access token's `origin_jti` — every
// access token refreshed from the same sign-in shares it, so ending it also
// stops the refresh token from minting working tokens. Tokens without one
// (older Cognito pools, the local test login) fall back to their own `jti`.
// -----------------------------------------------------------------------------

import { pool } from "../db/pool.js";
import { logError } from "../logger.js";
import type { JwtClaims } from "../types/auth.types.js";

export interface TokenRevocationChecker {
  isRevoked(params: { jti: string | undefined; userId: string; sessionKey?: string }): Promise<boolean>;
}

/** Kept for unit tests that build a JwtVerifier without a database. */
export class NoopRevocationChecker implements TokenRevocationChecker {
  async isRevoked(): Promise<boolean> {
    return false;
  }
}

/** How long a revocation row is kept: Cognito's longest refresh-token life. */
export const REVOKED_SESSION_TTL_DAYS = 30;

/** The key that identifies one sign-in (see the module comment). */
export function sessionKeyOf(claims: Pick<JwtClaims, "jti"> & { origin_jti?: unknown }): string | undefined {
  if (typeof claims.origin_jti === "string" && claims.origin_jti.length > 0) return claims.origin_jti;
  return typeof claims.jti === "string" && claims.jti.length > 0 ? claims.jti : undefined;
}

export class PostgresRevocationChecker implements TokenRevocationChecker {
  async isRevoked({ jti, userId, sessionKey }: { jti: string | undefined; userId: string; sessionKey?: string }): Promise<boolean> {
    const keys = Array.from(new Set([jti, sessionKey].filter((k): k is string => typeof k === "string" && k.length > 0)));
    if (keys.length === 0) return false;
    try {
      const r = await pool.query(
        `SELECT 1 FROM revoked_sessions WHERE session_key = ANY($1) AND user_id = $2 AND expires_at > now() LIMIT 1`,
        [keys, userId],
      );
      return (r.rowCount ?? 0) > 0;
    } catch (err) {
      // Fail open on a database error: a short outage must not sign every
      // user out. A revoked token still stops working when it expires (an
      // hour at most for a Cognito access token).
      logError("Token revocation check failed", { message: err instanceof Error ? err.message : String(err) });
      return false;
    }
  }
}

/** Ends one sign-in for `userId`. Safe to call twice. */
export async function revokeSession(userId: string, sessionKey: string, reason: string): Promise<void> {
  await pool.query(
    `INSERT INTO revoked_sessions (session_key, user_id, reason, expires_at)
     VALUES ($1, $2, $3, now() + make_interval(days => $4))
     ON CONFLICT (session_key) DO NOTHING`,
    [sessionKey, userId, reason, REVOKED_SESSION_TTL_DAYS],
  );
}

/** Daily clean-up of revocation rows whose login can no longer be used anyway. */
export async function deleteExpiredRevokedSessions(): Promise<number> {
  const r = await pool.query(`DELETE FROM revoked_sessions WHERE expires_at <= now()`);
  return r.rowCount ?? 0;
}
