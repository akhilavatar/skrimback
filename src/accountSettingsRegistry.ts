/**
 * Medium round 11 — account settings and the Terms consent record.
 *
 *   GET   /users/me/settings   → typing, read receipts, online status, app
 *                                preferences, and the Terms version accepted
 *   PATCH /users/me/settings   {showTyping?, sendReadReceipts?, showOnlineStatus?, prefs?}
 *                                (prefs are merged key by key)
 *   POST  /users/me/terms      {version} → records that this account accepted
 *                                that version of the Terms (TRM-B07)
 */
import { Router } from "express";
import type { NextFunction, Request, Response } from "express";
import { z } from "zod";
import { requireJwtAuth } from "./middleware/requireJwtAuth.js";
import { sendValidationError } from "./utils/httpResponse.js";
import { TokenBucketRateLimiter } from "./ratelimit/tokenBucket.js";
import { logAudit } from "./logger.js";
import { clearPresence } from "./redis/presence.js";
import {
  CURRENT_TERMS_VERSION,
  accountSettingsPatchSchema,
  acceptTerms,
  getAccountSettings,
  updateAccountSettings,
} from "./services/accountSettingsService.js";

const router = Router();
const limiter = new TokenBucketRateLimiter("http-account-settings");
const LIMIT = { max: 60, windowMs: 60_000 };

router.get("/users/me/settings", requireJwtAuth, (req: Request, res: Response, next: NextFunction) => {
  const me = req.authUser!.userId;
  (async () => {
    if (!(await limiter.consume(`${me}:read`, LIMIT))) { res.status(429).json({ success: false, error: "Too many requests." }); return; }
    res.status(200).json({ success: true, settings: await getAccountSettings(me) });
  })().catch(next);
});

router.patch("/users/me/settings", requireJwtAuth, (req: Request, res: Response, next: NextFunction) => {
  const parsed = accountSettingsPatchSchema.safeParse(req.body ?? {});
  if (!parsed.success) { sendValidationError(res, parsed.error.issues[0]?.message ?? "Invalid settings"); return; }
  const me = req.authUser!.userId;
  (async () => {
    if (!(await limiter.consume(me, LIMIT))) { res.status(429).json({ success: false, error: "Too many changes. Try again in a minute." }); return; }
    let settings;
    try {
      settings = await updateAccountSettings(me, parsed.data);
    } catch (err) {
      if (err instanceof Error && err.message === "Settings are too large") { sendValidationError(res, err.message); return; }
      throw err;
    }
    if (parsed.data.showOnlineStatus === false) await clearPresence(me);
    if (parsed.data.showTyping !== undefined || parsed.data.sendReadReceipts !== undefined || parsed.data.showOnlineStatus !== undefined) {
      logAudit("account_privacy_settings_changed", {
        actorUserId: me,
        showTyping: parsed.data.showTyping,
        sendReadReceipts: parsed.data.sendReadReceipts,
        showOnlineStatus: parsed.data.showOnlineStatus,
      }, true);
    }
    res.status(200).json({ success: true, settings });
  })().catch(next);
});

router.post("/users/me/terms", requireJwtAuth, (req: Request, res: Response, next: NextFunction) => {
  const parsed = z.object({ version: z.string().trim().min(1).max(40) }).safeParse(req.body ?? {});
  if (!parsed.success) { sendValidationError(res, "version is required"); return; }
  if (parsed.data.version !== CURRENT_TERMS_VERSION) {
    res.status(409).json({ success: false, code: "TERMS_VERSION_CHANGED", error: "The Terms have changed. Please read the new version.", currentVersion: CURRENT_TERMS_VERSION });
    return;
  }
  const me = req.authUser!.userId;
  (async () => {
    if (!(await limiter.consume(`${me}:terms`, { max: 10, windowMs: 60_000 }))) { res.status(429).json({ success: false, error: "Too many requests." }); return; }
    const ua = typeof req.headers["user-agent"] === "string" ? req.headers["user-agent"] : null;
    const out = await acceptTerms(me, parsed.data.version, ua);
    logAudit("terms_accepted", { actorUserId: me, version: parsed.data.version }, true);
    res.status(200).json({ success: true, ...out });
  })().catch(next);
});

export { router as accountSettingsRouter };
