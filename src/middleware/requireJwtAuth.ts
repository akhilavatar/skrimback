// -----------------------------------------------------------------------------
// src/middleware/requireJwtAuth.ts
//
// Encryption Phase E3: real Cognito-JWKS-verified HTTP authentication —
// via the SAME `JwtVerifier` class the WebSocket upgrade path already uses
// (src/auth/jwtVerifier.ts, src/ws/authenticateUpgrade.ts), not the
// placeholder `X-Session-Token`-presence check `requireSessionToken` in
// src/keyRegistry.ts uses (that check only verifies a header is non-empty,
// not that it's a real/valid token — see that file's own TODO comment).
// The E3 group-key routes (src/groupKeyRegistry.ts) are the first HTTP
// routes in this repo to require a REAL verified identity, so this
// middleware exists to give them one — every other keyRegistry.ts route's
// existing auth is untouched.
//
// This intentionally instantiates its OWN `JwtVerifier`/`CognitoJwksClient`
// rather than importing the instances server.ts already creates for the
// WS path: server.ts doesn't currently export them, and this repo's HTTP
// routers (see keyRegistry.ts) already follow a "self-contained module,
// own dependencies" convention rather than reaching into server.ts's
// internals. The minor cost is a second independent JWKS cache; the
// benefit is not needing to change server.ts's existing WS auth wiring at
// all to add this.
// -----------------------------------------------------------------------------

import type { NextFunction, Request, Response } from "express";
import { config } from "../config.js";
import { JwtVerifier } from "../auth/jwtVerifier.js";
import { PostgresRevocationChecker } from "../auth/revocation.js";
import { makeSigningKeySource } from "../auth/localTestLogin.js";
import { AuthError, type AuthenticatedUser } from "../types/auth.types.js";
import { logWarn } from "../logger.js";
import { authFailuresTotal } from "../metrics/definitions.js";

declare global {
  // eslint-disable-next-line @typescript-eslint/no-namespace
  namespace Express {
    interface Request {
      /** Set by requireJwtAuth once a request's Bearer token has been verified. Never trust any client-supplied identity field instead of this. */
      authUser?: AuthenticatedUser;
    }
  }
}

const cognitoJwksClient = makeSigningKeySource(); // Cognito JWKS (or the local test login key — localTestLogin.ts)
const jwtVerifier = new JwtVerifier(config.jwt, new PostgresRevocationChecker(), cognitoJwksClient);

function extractBearerToken(req: Request): string | undefined {
  const header = req.header("Authorization");
  if (!header) return undefined;
  const match = /^Bearer\s+(.+)$/i.exec(header);
  return match?.[1];
}

/**
 * Express middleware: verifies the request's `Authorization: Bearer
 * <token>` header against Cognito's JWKS (same verification logic as the
 * WS upgrade path — algorithm confirmation, `kid`-based key resolution,
 * signature/exp/nbf/issuer/`client_id` checks; see jwtVerifier.ts). On
 * success, sets `req.authUser` and calls `next()`; on failure, responds
 * 401 directly and does not call `next()`.
 */
export async function requireJwtAuth(req: Request, res: Response, next: NextFunction): Promise<void> {
  const token = extractBearerToken(req);
  if (!token) {
    authFailuresTotal.inc({ surface: "http", reason: "missing_token" });
    res.status(401).json({ success: false, error: "Missing or invalid Authorization: Bearer <token> header" });
    return;
  }

  try {
    req.authUser = await jwtVerifier.verify(token);
    next();
  } catch (err) {
    const reason = err instanceof AuthError ? err.reason : "unknown";
    logWarn("HTTP JWT authentication failed", { reason, path: req.path });
    authFailuresTotal.inc({ surface: "http", reason });
    res.status(401).json({ success: false, error: "Invalid or expired token." });
  }
}
