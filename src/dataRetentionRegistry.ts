// -----------------------------------------------------------------------------
// src/dataRetentionRegistry.ts
//
// Data Retention / Auto-Delete settings — the REST routes main-app's Data
// Retention screen previously had nothing real to call at all (see
// migration 1735200000000_data-retention-settings.cjs's doc comment: this
// screen's own dataRetention.ts is 100% localStorage, no apiClient call
// anywhere). The actual DELETION side of this feature (the daily sweep
// that acts on these settings) lives in src/jobs/dataRetentionJob.ts, not
// here — this file only owns the settings CRUD.
//
// Routes (both requireJwtAuth — accessToken-only, same single checkpoint
// every other authenticated route in this repo uses):
//   GET   /data-retention-settings — all 7 categories for the caller,
//     defaulted to keep forever (0) for any not yet explicitly set (see
//     dataRetentionSettingsService.ts's getRetentionSettings doc comment).
//   PATCH /data-retention-settings — {contentType, retentionDays}. Upsert.
// -----------------------------------------------------------------------------

import { Router } from "express";
import type { NextFunction, Request, Response } from "express";
import { config } from "./config.js";
import { requireJwtAuth } from "./middleware/requireJwtAuth.js";
import { TokenBucketRateLimiter } from "./ratelimit/tokenBucket.js";
import { logInfo, logWarn, logAudit } from "./logger.js";
import { sendValidationError } from "./utils/httpResponse.js";
import { updateRetentionSettingSchema } from "./validators/dataRetentionSchemas.js";
import { getRetentionSettings, updateRetentionSetting } from "./services/dataRetentionSettingsService.js";
import { dataRetentionRequestsTotal } from "./metrics/definitions.js";

const readLimiter = new TokenBucketRateLimiter("http-data-retention-read");
const writeLimiter = new TokenBucketRateLimiter("http-data-retention-write");
const READ_RATE_LIMIT = config.dataRetentionRateLimits.read;
const WRITE_RATE_LIMIT = config.dataRetentionRateLimits.write;

const dataRetentionRouter = Router();

function rateLimited(res: Response, action: "get_settings" | "update_setting"): void {
  dataRetentionRequestsTotal.inc({ action, outcome: "rate_limited" });
  res.status(429).json({ success: false, error: "Too many requests. Try again later." });
}

dataRetentionRouter.get("/data-retention-settings", requireJwtAuth, (req: Request, res: Response, next: NextFunction) => {
  const callerUserId = req.authUser!.userId;

  (async () => {
    const allowed = await readLimiter.consume(callerUserId, READ_RATE_LIMIT);
    if (!allowed) {
      logWarn("Data retention settings read rate limited", { callerUserId });
      rateLimited(res, "get_settings");
      return;
    }

    const settings = await getRetentionSettings(callerUserId);
    dataRetentionRequestsTotal.inc({ action: "get_settings", outcome: "success" });
    res.status(200).json({ success: true, settings });
  })().catch(next);
});

dataRetentionRouter.patch("/data-retention-settings", requireJwtAuth, (req: Request, res: Response, next: NextFunction) => {
  const bodyParsed = updateRetentionSettingSchema.safeParse(req.body);
  if (!bodyParsed.success) {
    dataRetentionRequestsTotal.inc({ action: "update_setting", outcome: "invalid" });
    sendValidationError(res, bodyParsed.error.issues[0]?.message ?? "Invalid request body");
    return;
  }
  const callerUserId = req.authUser!.userId;
  const { contentType, retentionDays } = bodyParsed.data;

  (async () => {
    const allowed = await writeLimiter.consume(callerUserId, WRITE_RATE_LIMIT);
    if (!allowed) {
      logWarn("Data retention settings update rate limited", { callerUserId, contentType });
      rateLimited(res, "update_setting");
      return;
    }

    await updateRetentionSetting(callerUserId, contentType, retentionDays);
    logInfo("Data retention setting updated", { callerUserId, contentType, retentionDays });
    logAudit("data_retention_setting_updated", { actorUserId: callerUserId, contentType, retentionDays }, true);
    dataRetentionRequestsTotal.inc({ action: "update_setting", outcome: "success" });
    res.status(200).json({ success: true, contentType, retentionDays });
  })().catch(next);
});

export { dataRetentionRouter };
