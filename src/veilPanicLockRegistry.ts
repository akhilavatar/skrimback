// -----------------------------------------------------------------------------
// src/veilPanicLockRegistry.ts
//
// Feature: real Panic Lock for Veil. Root cause + full design: see
// src/services/veilPanicLockService.ts's module doc comment.
//
// A DELIBERATELY separate file/router from src/veilWebauthnRegistry.ts even
// though both are "Veil security" features shipped in the same task —
// Panic Lock has nothing to do with WebAuthn specifically (it doesn't
// require config.webauthn to be set at all — it works purely off Redis
// session-unlock state, which any future unlock mechanism, PIN included,
// could also populate) and is a genuinely separate concern: "how do I
// prove I'm me" (WebAuthn) vs. "immediately stop trusting that I already
// proved it" (Panic Lock). Also deliberately NOT folded into
// src/privacySettingsRegistry.ts — that file owns general Privacy & Safety
// settings (Private Account, Block/Mute/Restrict, Keyword Filters/Hidden
// Words), a different feature domain from Veil's own security settings.
//
// Routes (all requireJwtAuth):
//   GET    /veil/panic-lock-settings   — the caller's current settings.
//     Not explicitly named by this feature's own instructions, but added
//     for the same reason every other settings resource in this repo has a
//     GET counterpart (notification/data-retention/privacy preferences,
//     etc.) — a PATCH-only settings resource with no way to read current
//     state back is a real gap, not a deliberate omission.
//   PATCH  /veil/panic-lock-settings   — {enabled, gesture?}. `enabled` is
//     the field this feature's own instructions named explicitly;
//     `gesture` is an additive extension beyond that literal spec — without
//     SOME way to set panic_lock_gesture, that column would be permanently
//     unreachable via this API. Omitting `gesture` leaves any existing
//     value untouched; sending it as `null` explicitly clears it.
//   POST   /veil/panic-lock/trigger    — no body. The client calls this the
//     INSTANT it detects its own configured panic gesture. Forcibly
//     invalidates any active Veil unlock session
//     (src/redis/veilWebauthn.ts) for the caller — the next attempt to view
//     Veil content requires a fresh PIN or WebAuthn authentication.
// -----------------------------------------------------------------------------

import { Router } from "express";
import type { NextFunction, Request, Response } from "express";
import { config } from "./config.js";
import { requireJwtAuth } from "./middleware/requireJwtAuth.js";
import { TokenBucketRateLimiter } from "./ratelimit/tokenBucket.js";
import { logInfo, logWarn, logAudit } from "./logger.js";
import { sendValidationError } from "./utils/httpResponse.js";
import { updatePanicLockSettingsSchema } from "./validators/veilPanicLockSchemas.js";
import { getPanicLockSettings, updatePanicLockSettings, triggerPanicLock } from "./services/veilPanicLockService.js";
import { veilPanicLockRequestsTotal } from "./metrics/definitions.js";

const settingsLimiter = new TokenBucketRateLimiter("http-veil-panic-lock-settings");
const triggerLimiter = new TokenBucketRateLimiter("http-veil-panic-lock-trigger");

const veilPanicLockRouter = Router();

function rateLimited(res: Response, action: string): void {
  veilPanicLockRequestsTotal.inc({ action, outcome: "rate_limited" });
  res.status(429).json({ success: false, error: "Too many requests. Try again later." });
}

// -----------------------------------------------------------------------------
// GET / PATCH /veil/panic-lock-settings
// -----------------------------------------------------------------------------

veilPanicLockRouter.get("/veil/panic-lock-settings", requireJwtAuth, (req: Request, res: Response, next: NextFunction) => {
  const callerUserId = req.authUser!.userId;

  (async () => {
    const allowed = await settingsLimiter.consume(callerUserId, config.veilPanicLockRateLimits.settings);
    if (!allowed) {
      logWarn("Veil Panic Lock get-settings rate limited", { callerUserId });
      rateLimited(res, "get_settings");
      return;
    }

    const settings = await getPanicLockSettings(callerUserId);
    veilPanicLockRequestsTotal.inc({ action: "get_settings", outcome: "success" });
    res.status(200).json({ success: true, ...settings });
  })().catch(next);
});

veilPanicLockRouter.patch("/veil/panic-lock-settings", requireJwtAuth, (req: Request, res: Response, next: NextFunction) => {
  const bodyParsed = updatePanicLockSettingsSchema.safeParse(req.body);
  if (!bodyParsed.success) {
    veilPanicLockRequestsTotal.inc({ action: "update_settings", outcome: "invalid" });
    sendValidationError(res, bodyParsed.error.issues[0]?.message ?? "Invalid request body");
    return;
  }
  const callerUserId = req.authUser!.userId;
  const { enabled, gesture } = bodyParsed.data;

  (async () => {
    const allowed = await settingsLimiter.consume(callerUserId, config.veilPanicLockRateLimits.settings);
    if (!allowed) {
      logWarn("Veil Panic Lock update-settings rate limited", { callerUserId });
      rateLimited(res, "update_settings");
      return;
    }

    const settings = await updatePanicLockSettings(callerUserId, { enabled, gesture });
    logInfo("Veil Panic Lock settings updated", { callerUserId, enabled });
    logAudit("veil_panic_lock_settings_updated", { actorUserId: callerUserId, enabled }, true);
    veilPanicLockRequestsTotal.inc({ action: "update_settings", outcome: "success" });
    res.status(200).json({ success: true, ...settings });
  })().catch(next);
});

// -----------------------------------------------------------------------------
// POST /veil/panic-lock/trigger
// -----------------------------------------------------------------------------

veilPanicLockRouter.post("/veil/panic-lock/trigger", requireJwtAuth, (req: Request, res: Response, next: NextFunction) => {
  const callerUserId = req.authUser!.userId;

  (async () => {
    const allowed = await triggerLimiter.consume(callerUserId, config.veilPanicLockRateLimits.trigger);
    if (!allowed) {
      logWarn("Veil Panic Lock trigger rate limited", { callerUserId });
      rateLimited(res, "trigger");
      return;
    }

    const result = await triggerPanicLock(callerUserId);
    // Always a real, auditable event, per this feature's own explicit
    // instruction ("useful for the user's own peace of mind that it's a
    // real, auditable event, not silent") — logged regardless of whether
    // there was an active unlock session to actually revoke, since the
    // trigger ITSELF (the user invoking their emergency lock) is the
    // security-relevant fact, not just its observable side effect.
    logAudit("veil_panic_lock_triggered", { actorUserId: callerUserId, wasUnlockedBeforeTrigger: result.wasUnlockedBeforeTrigger }, false);
    veilPanicLockRequestsTotal.inc({ action: "trigger", outcome: "success" });
    res.status(200).json({ success: true, wasUnlockedBeforeTrigger: result.wasUnlockedBeforeTrigger });
  })().catch(next);
});

export { veilPanicLockRouter };
