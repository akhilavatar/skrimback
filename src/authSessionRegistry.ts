// -----------------------------------------------------------------------------
// src/authSessionRegistry.ts
//
// Fix round 4 (TRM-B01): POST /auth/sign-out — "log out" now ends the login
// on the server, not only in the browser.
//
//   POST /auth/sign-out {deviceId?} -> {success: true}
//
// Ends the caller's current sign-in (see auth/revocation.ts for what a
// "sign-in" is): the token used for this call, and every token refreshed
// from the same login, stop working at once, and that login's open
// WebSockets close. If `deviceId` names one of the caller's own devices,
// it shows as signed out in Devices & Sessions (status 'deactivated'); the
// next time the app opens on it, POST /devices/me/seen makes it active
// again. A device you revoked stays revoked.
// -----------------------------------------------------------------------------

import { Router } from "express";
import type { NextFunction, Request, Response } from "express";
import { z } from "zod";
import { config } from "./config.js";
import { pool } from "./db/pool.js";
import { requireJwtAuth } from "./middleware/requireJwtAuth.js";
import { TokenBucketRateLimiter } from "./ratelimit/tokenBucket.js";
import { logAudit, logWarn } from "./logger.js";
import { revokeSession, sessionKeyOf } from "./auth/revocation.js";
import { closeSessionSockets } from "./redis/userNotify.js";
import { deviceIdSchema } from "./validators/keySchemas.js";

const signOutSchema = z.object({ deviceId: deviceIdSchema.optional() }).strict();
const signOutLimiter = new TokenBucketRateLimiter("http-auth-sign-out");

const authSessionRouter = Router();

authSessionRouter.post("/auth/sign-out", requireJwtAuth, (req: Request, res: Response, next: NextFunction) => {
  const parsed = signOutSchema.safeParse(req.body ?? {});
  if (!parsed.success) {
    res.status(400).json({ success: false, error: parsed.error.issues[0]?.message ?? "Invalid request body" });
    return;
  }
  const user = req.authUser!;
  const { deviceId } = parsed.data;

  (async () => {
    if (!(await signOutLimiter.consume(user.userId, config.signOutRateLimit))) {
      res.status(429).json({ success: false, error: "Too many requests." });
      return;
    }
    const sessionKey = sessionKeyOf(user.claims);
    if (!sessionKey) {
      // A token with neither origin_jti nor jti can't be listed; it still
      // expires on its own. Nothing else to end.
      logWarn("Sign-out with a token that has no session id", { userId: user.userId });
    } else {
      await revokeSession(user.userId, sessionKey, "sign_out");
    }

    let deviceSignedOut = false;
    if (deviceId) {
      const r = await pool.query(
        `UPDATE devices SET status = 'deactivated', session_key = NULL, last_seen_at = now()
         WHERE device_id = $1 AND user_id = $2 AND status = 'active'`,
        [deviceId, user.userId],
      );
      deviceSignedOut = (r.rowCount ?? 0) > 0;
    }

    if (sessionKey) await closeSessionSockets(user.userId, sessionKey);
    logAudit("session_signed_out", { actorUserId: user.userId, deviceId: deviceSignedOut ? deviceId : undefined }, !!sessionKey);
    res.status(200).json({ success: true });
  })().catch(next);
});

export { authSessionRouter };
