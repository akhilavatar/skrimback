// -----------------------------------------------------------------------------
// src/appErrorReportsRegistry.ts — Improvements round 2 (TRM-I12).
//
//   POST /app-error-reports { screen, message, details?, appVersion? }
//
// The app's error screen has a "Report this" button. Signed-in users only,
// 5 a minute. Only the screen name, the error and the app version are kept
// (never message text or files), for 90 days.
// -----------------------------------------------------------------------------
import { Router } from "express";
import { z } from "zod";
import { requireJwtAuth } from "./middleware/requireJwtAuth.js";
import { TokenBucketRateLimiter } from "./ratelimit/tokenBucket.js";
import { sendValidationError } from "./utils/httpResponse.js";
import { pool } from "./db/pool.js";
import { logAudit } from "./logger.js";

const limiter = new TokenBucketRateLimiter("http-app-error-reports");
const LIMIT = { max: 5, windowMs: 60_000 };
export const APP_ERROR_REPORT_KEEP_DAYS = 90;

export const appErrorReportSchema = z.object({
  screen: z.string().trim().min(1).max(200),
  message: z.string().trim().min(1).max(500),
  details: z.string().max(4000).optional(),
  appVersion: z.string().trim().max(40).optional(),
}).strict();

export const appErrorReportsRouter = Router();

appErrorReportsRouter.post("/app-error-reports", requireJwtAuth, (req, res, next) => {
  (async () => {
    const userId = req.authUser!.userId;
    if (!(await limiter.consume(userId, LIMIT))) {
      return res.status(429).json({ success: false, error: "Too many reports. Try again in a minute." });
    }
    const parsed = appErrorReportSchema.safeParse(req.body);
    if (!parsed.success) return sendValidationError(res, "Invalid report.");
    const { screen, message, details, appVersion } = parsed.data;
    const r = await pool.query<{ id: string }>(
      `INSERT INTO app_error_reports (user_id, screen, message, details, app_version)
       VALUES ($1, $2, $3, $4, $5) RETURNING id`,
      [userId, screen, message, details ?? null, appVersion ?? null],
    );
    await pool.query(`DELETE FROM app_error_reports WHERE created_at < now() - make_interval(days => $1)`, [APP_ERROR_REPORT_KEEP_DAYS]);
    logAudit("app_error_reported", { reportId: r.rows[0].id, screen, actorUserId: userId }, true);
    res.status(201).json({ success: true, id: r.rows[0].id });
  })().catch(next);
});
