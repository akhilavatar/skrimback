// -----------------------------------------------------------------------------
// src/userResolveRegistry.ts
//
// Minimal user-discovery endpoint: resolves a known username/alias to its
// Cognito `sub`, so a caller (main-app) can turn "the other person in this
// chat" into the identity callEngine.call() actually needs. Wraps
// src/services/cognitoAdminService.ts's existing resolveCognitoUser —
// no new Cognito integration, this is the second caller of that function
// (the first being src/backupCodeRegistry.ts's redeem route).
//
// Route:
//   GET /users/resolve?username=<username>  (requireJwtAuth) — real Cognito
//     JWT required, same as every other non-deliberately-public route in
//     this repo (see CLAUDE.md's ground rules). Unlike backup-code
//     redeem/QR-pairing, this is NOT a public route: only an
//     already-authenticated caller can probe usernames at all, which is
//     the primary defense against this becoming a general enumeration
//     oracle. A dedicated rate-limit pair (config.userResolveRateLimits,
//     IP + requesting-user) on top of that bounds how many distinct
//     usernames any one caller (or IP) can probe per minute.
//
// Enumeration-safety, matching backupCodeRegistry.ts's / qrPairingRegistry.ts's
// indistinguishable-response pattern: a nonexistent username and a
// resolvable one take the same code path (one resolveCognitoUser call,
// itself a single AdminGetUser round trip either way — see that function's
// doc comment), so there's no artificial timing difference to close here.
// The only two response shapes for a syntactically-valid request are the
// success shape below and GENERIC_RESOLVE_FAILURE (404) — no separate
// "malformed username" vs "no such user" wording that would let a caller
// learn anything beyond "this exact string didn't resolve".
//
// Response contains ONLY `{ success: true, sub }` on success — never the
// resolved username/email/phone/etc. The caller already knows the username
// it searched for and needs nothing else back.
// -----------------------------------------------------------------------------

import { Router } from "express";
import type { NextFunction, Request, Response } from "express";
import { config } from "./config.js";
import { requireJwtAuth } from "./middleware/requireJwtAuth.js";
import { TokenBucketRateLimiter } from "./ratelimit/tokenBucket.js";
import { logWarn } from "./logger.js";
import { userResolveQuerySchema } from "./validators/userResolveSchemas.js";
import { resolveCognitoUser } from "./services/cognitoAdminService.js";
import { userResolveRequestsTotal } from "./metrics/definitions.js";

// Deliberately separate from keyRegistry.ts's shared "http-keyregistry"
// bucket (10 req/min, sized for already-authenticated device-management
// calls) — see config.ts's UserResolveRateLimitConfig doc comment for why
// this route gets its own pair.
const resolveIpLimiter = new TokenBucketRateLimiter("http-user-resolve-ip");
const resolveUserLimiter = new TokenBucketRateLimiter("http-user-resolve-user");
const RESOLVE_IP_RATE_LIMIT = config.userResolveRateLimits.ip;
const RESOLVE_USER_RATE_LIMIT = config.userResolveRateLimits.user;

/** Mirrors keyRegistry.ts's/backupCodeRegistry.ts's private getClientIp — same X-Forwarded-For-first, remoteAddress-fallback logic, duplicated locally per this codebase's existing convention for this small, self-contained helper. */
function getClientIp(req: Request): string {
  const forwarded = req.headers["x-forwarded-for"];
  if (typeof forwarded === "string" && forwarded.length > 0) {
    return forwarded.split(",")[0].trim();
  }
  if (Array.isArray(forwarded) && forwarded.length > 0) {
    return forwarded[0];
  }
  return req.socket.remoteAddress || "anonymous";
}

const GENERIC_RESOLVE_FAILURE = "No such user, or lookup unavailable.";

const userResolveRouter = Router();

userResolveRouter.get("/users/resolve", requireJwtAuth, (req: Request, res: Response, next: NextFunction) => {
  const parsed = userResolveQuerySchema.safeParse(req.query);
  if (!parsed.success) {
    res.status(400).json({ success: false, error: "Invalid request." });
    return;
  }
  const { username } = parsed.data;
  const ip = getClientIp(req);
  const requesterId = req.authUser!.userId;

  (async () => {
    const [ipAllowed, userAllowed] = await Promise.all([
      resolveIpLimiter.consume(ip, RESOLVE_IP_RATE_LIMIT),
      resolveUserLimiter.consume(requesterId, RESOLVE_USER_RATE_LIMIT),
    ]);
    if (!ipAllowed || !userAllowed) {
      logWarn("User resolve rate limited", { ip, requesterId });
      userResolveRequestsTotal.inc({ outcome: "rate_limited" });
      res.status(429).json({ success: false, error: "Too many requests. Try again later." });
      return;
    }

    const resolved = await resolveCognitoUser(username);
    if (!resolved) {
      userResolveRequestsTotal.inc({ outcome: "not_found" });
      res.status(404).json({ success: false, error: GENERIC_RESOLVE_FAILURE });
      return;
    }

    userResolveRequestsTotal.inc({ outcome: "success" });
    res.json({ success: true, sub: resolved.sub });
  })().catch(next);
});

export { userResolveRouter };
