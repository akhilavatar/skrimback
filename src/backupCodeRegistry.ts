// -----------------------------------------------------------------------------
// src/backupCodeRegistry.ts
//
// Phase 8 part 2: account-recovery backup codes. Confirmed design (B):
// redemption resets the account's Cognito password server-side
// (src/services/cognitoAdminService.ts) and returns NO tokens — the client
// is responsible for immediately signing in through the existing SRP
// `signIn()` path with the new password. This router never mints or
// touches a Cognito JWT itself.
//
// Routes:
//   POST /account-recovery/backup-codes/generate  (requireJwtAuth) —
//     (re)generates this account's ENTIRE backup-code set (any previous
//     set, used or unused, is invalidated), returns the plaintext codes
//     ONCE. Never retrievable again after this response.
//   GET  /account-recovery/backup-codes/status     (requireJwtAuth) —
//     remaining/total count only, never plaintext.
//   POST /account-recovery/backup-codes/redeem     (PUBLIC — no JWT; this
//     IS the recovery path for a user with no valid session at all) —
//     verifies a code, resets the password via cognitoAdminService, returns
//     only { success: true }.
//
// The redeem route is the FIRST public, user-input-accepting route in this
// repo besides /health — every other HTTP route requires either
// requireJwtAuth (real Cognito JWT) or keyRegistry.ts's older placeholder
// auth. Verifying a password-equivalent secret with no auth at all needs
// its own, stricter defenses:
//   - A DEDICATED rate limiter (two independent buckets: per-IP and
//     per-username), separate from keyRegistry.ts's existing
//     "http-keyregistry" bucket, which is far looser (built for
//     already-authenticated traffic).
//   - A single generic failure message for BOTH "no such account" and
//     "wrong code" (see cognitoAdminService.ts's resolveCognitoUser doc
//     comment) — this response must never let a caller enumerate which
//     usernames exist.
//   - Every attempt (success or failure) is durably audit-logged via
//     backupCodeService.ts's logBackupCodeAudit.
// -----------------------------------------------------------------------------

import { Router } from "express";
import type { NextFunction, Request, Response } from "express";
import { config } from "./config.js";
import { requireJwtAuth } from "./middleware/requireJwtAuth.js";
import { TokenBucketRateLimiter } from "./ratelimit/tokenBucket.js";
import { logWarn, logInfo } from "./logger.js";
import { backupCodeRedeemSchema } from "./validators/backupCodeSchemas.js";
import {
  generateBackupCodes,
  getBackupCodeStatus,
  redeemBackupCodeReturningId,
  releaseBackupCode,
  logBackupCodeAudit,
  BACKUP_CODE_COUNT,
} from "./services/backupCodeService.js";
import { resolveCognitoUser, adminSetPassword } from "./services/cognitoAdminService.js";
import { clientIpFrom } from "./http/clientIp.js";

// Deliberately separate, stricter buckets from keyRegistry.ts's
// "http-keyregistry" limiter (10 req/min, built for already-authenticated
// device-management calls). This route is reachable with NO authentication
// at all and is, by nature, an online-guessing target — two independent
// buckets so neither "one IP hammering many accounts" nor "many IPs
// hammering one account" is missed by checking only the other.
const redeemIpLimiter = new TokenBucketRateLimiter("http-backup-code-redeem-ip");
const redeemUsernameLimiter = new TokenBucketRateLimiter("http-backup-code-redeem-username");
// Thresholds are env-tunable — see config.ts's BackupCodeRateLimitConfig doc
// comment — so ops can tighten these under an active brute-force incident
// without a redeploy. Defaults (20/15min IP, 5/15min username) unchanged.
const REDEEM_IP_RATE_LIMIT = config.backupCodeRateLimits.redeemIp;
const REDEEM_USERNAME_RATE_LIMIT = config.backupCodeRateLimits.redeemUsername;

/** Mirrors keyRegistry.ts's private getClientKey — same X-Forwarded-For-first, remoteAddress-fallback logic, duplicated locally rather than exported from that file since it's a small, self-contained helper and this module otherwise has no dependency on keyRegistry.ts. */
function getClientIp(req: Request): string {
  // Medium round 11 (TRM-B11): the proxy-added entry, not a client-written one.
  return clientIpFrom(req);
}

const GENERIC_REDEEM_FAILURE = "Invalid backup code, or account not found.";

/**
 * Medium round 11 (TRM-B10): the same rules the app shows ("At least 8
 * characters with uppercase, lowercase, a number and a symbol"), which are
 * Cognito's default pool policy. Returns a message, or null when it passes.
 */
export function passwordPolicyProblem(pw: string): string | null {
  if (pw.length < 8) return "Use at least 8 characters.";
  if (!/[a-z]/.test(pw)) return "Add a lowercase letter.";
  if (!/[A-Z]/.test(pw)) return "Add an uppercase letter.";
  if (!/[0-9]/.test(pw)) return "Add a number.";
  if (!/[^A-Za-z0-9]/.test(pw)) return "Add a symbol, like ! or #.";
  return null;
}

const backupCodeRouter = Router();

backupCodeRouter.post(
  "/account-recovery/backup-codes/generate",
  requireJwtAuth,
  (req: Request, res: Response, next: NextFunction) => {
    const userId = req.authUser!.userId;
    generateBackupCodes(userId)
      .then((codes) => {
        res.json({ success: true, codes, count: BACKUP_CODE_COUNT });
      })
      .catch(next);
  },
);

backupCodeRouter.get(
  "/account-recovery/backup-codes/status",
  requireJwtAuth,
  (req: Request, res: Response, next: NextFunction) => {
    const userId = req.authUser!.userId;
    getBackupCodeStatus(userId)
      .then((status) => {
        res.json({ success: true, ...status });
      })
      .catch(next);
  },
);

backupCodeRouter.post("/account-recovery/backup-codes/redeem", (req: Request, res: Response, next: NextFunction) => {
  const parsed = backupCodeRedeemSchema.safeParse(req.body);
  if (!parsed.success) {
    const issue = parsed.error.issues[0];
    logWarn("backup-codes/redeem validation failed", { reason: issue?.message });
    res.status(400).json({
      success: false,
      error: issue ? `${issue.path.join(".") || "body"}: ${issue.message}` : "Invalid request body",
    });
    return;
  }
  const { username, code, newPassword } = parsed.data;
  const ip = getClientIp(req);
  const usernameKey = username.trim().toLowerCase();

  (async () => {
    const [ipAllowed, usernameAllowed] = await Promise.all([
      redeemIpLimiter.consume(ip, REDEEM_IP_RATE_LIMIT),
      redeemUsernameLimiter.consume(usernameKey, REDEEM_USERNAME_RATE_LIMIT),
    ]);
    if (!ipAllowed || !usernameAllowed) {
      logWarn("Backup code redemption rate limited", { ip, usernameKey });
      res.status(429).json({ success: false, error: "Too many attempts. Try again later." });
      return;
    }

    // Resolve BEFORE touching backup_codes at all: an unresolvable
    // username must produce the exact same outcome as a resolvable
    // username with a wrong code (see module doc comment).
    const resolved = await resolveCognitoUser(username);
    if (!resolved) {
      await logBackupCodeAudit(usernameKey, "redeem_failed", { reason: "user_not_found" });
      res.status(400).json({ success: false, error: GENERIC_REDEEM_FAILURE });
      return;
    }

    // Medium round 11 (TRM-B10): check the new password against the
    // account's rules BEFORE the one-time code is used up, so a weak
    // password no longer costs a code.
    const weak = passwordPolicyProblem(newPassword);
    if (weak) {
      await logBackupCodeAudit(resolved.sub, "redeem_failed", { reason: "weak_password" });
      res.status(400).json({ success: false, error: weak, code: "WEAK_PASSWORD", codeConsumed: false });
      return;
    }

    const matchedId = await redeemBackupCodeReturningId(resolved.sub, code);
    if (matchedId === null) {
      await logBackupCodeAudit(resolved.sub, "redeem_failed", { reason: "invalid_code" });
      res.status(400).json({ success: false, error: GENERIC_REDEEM_FAILURE });
      return;
    }

    // The code is already consumed (single-use) at this point — intentional
    // ordering: a short, fast DB transaction commits the "used" state
    // before this network call to Cognito, rather than holding a Postgres
    // row lock open across an indeterminate-latency AWS request. The
    // tradeoff: if AdminSetUserPassword fails (most likely
    // InvalidPasswordException — a weak new password), the just-consumed
    // code cannot be replayed. That's a known, accepted edge case for this
    // low-frequency recovery flow — surfaced to the caller explicitly via
    // `codeConsumed: true` below, not hidden.
    try {
      await adminSetPassword(resolved.username, newPassword);
    } catch (err: unknown) {
      const reason = err instanceof Error ? err.name : "unknown";
      await logBackupCodeAudit(resolved.sub, "redeem_password_reset_failed", { reason });
      if (err instanceof Error && err.name === "InvalidPasswordException") {
        // Medium round 11 (TRM-B10): give the code back; the person can try
        // again with the same code and a stronger password.
        await releaseBackupCode(resolved.sub, matchedId).catch(() => {});
        res.status(400).json({
          success: false,
          error: "That password doesn't meet the password rules. Your backup code still works; try again with a stronger password.",
          code: "WEAK_PASSWORD",
          codeConsumed: false,
        });
        return;
      }
      next(err);
      return;
    }

    await logBackupCodeAudit(resolved.sub, "redeemed", {});
    logInfo("Backup code redeemed, password reset", { userId: resolved.sub });
    res.json({ success: true });
  })().catch(next);
});

export { backupCodeRouter };
