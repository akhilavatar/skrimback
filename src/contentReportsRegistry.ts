// -----------------------------------------------------------------------------
// src/contentReportsRegistry.ts
//
// Feature: real content Report action. Root cause: "Report" on Sparks (and,
// by the same generic content_type/content_id mechanism, Pulse posts/
// Vibes) had no backing table anywhere in this repo — a real no-op button.
// See src/services/contentReportsService.ts's module doc comment for the
// data layer and migration 1735700000000_content-reports.cjs for the
// schema.
//
// A dedicated router, not folded into contentRegistry.ts — same "cross-
// cutting resource, not a route on the caller's-own-content resource"
// reasoning reactionsRegistry.ts/commentsRegistry.ts already established
// for their own separation from contentRegistry.ts.
//
// This app has no admin/moderation dashboard yet to actually review these
// reports — that's a separate, future need (an internal moderation tool).
// The real reporting mechanism and data capture built here is genuinely
// useful now regardless of that: it creates a real audit trail (logAudit
// below) and stops the feature from being pure theater, even before a
// review UI exists.
//
// Route (requireJwtAuth):
//   POST /content-reports — {contentType, contentId, reason, details?}.
//     Rate-limited generously LOW (config.contentReportsRateLimits.create
//     — deliberately this repo's tightest bucket, see that config's doc
//     comment) — reports shouldn't be spammable.
// -----------------------------------------------------------------------------

import { Router } from "express";
import type { NextFunction, Request, Response } from "express";
import { config } from "./config.js";
import { requireJwtAuth } from "./middleware/requireJwtAuth.js";
import { TokenBucketRateLimiter } from "./ratelimit/tokenBucket.js";
import { logInfo, logWarn, logAudit } from "./logger.js";
import { sendValidationError } from "./utils/httpResponse.js";
import { createContentReportSchema } from "./validators/contentReportSchemas.js";
import { createContentReport, checkPersonOrMessageReport, checkContentItemReport, ReportTargetNotFoundError, CannotReportSelfError } from "./services/contentReportsService.js";
import { contentReportsRequestsTotal } from "./metrics/definitions.js";

const createLimiter = new TokenBucketRateLimiter("http-content-reports-create");
const CREATE_RATE_LIMIT = config.contentReportsRateLimits.create;

const contentReportsRouter = Router();

contentReportsRouter.post("/content-reports", requireJwtAuth, (req: Request, res: Response, next: NextFunction) => {
  const bodyParsed = createContentReportSchema.safeParse(req.body);
  if (!bodyParsed.success) {
    contentReportsRequestsTotal.inc({ outcome: "invalid" });
    sendValidationError(res, bodyParsed.error.issues[0]?.message ?? "Invalid request body");
    return;
  }
  const reporterUserId = req.authUser!.userId;
  const body = bodyParsed.data;
  const { contentType, contentId, reason, details } = body;
  const reportedUserId = body.contentType === "user" ? body.contentId : body.contentType === "chat_message" ? body.reportedUserId : undefined;
  const conversationId = body.contentType === "chat_message" ? body.conversationId : undefined;

  (async () => {
    const allowed = await createLimiter.consume(reporterUserId, CREATE_RATE_LIMIT);
    if (!allowed) {
      logWarn("Content report creation rate limited", { reporterUserId });
      contentReportsRequestsTotal.inc({ outcome: "rate_limited" });
      res.status(429).json({ success: false, error: "Too many requests. Try again later." });
      return;
    }

    let authorUserId: string | undefined;
    try {
      if (reportedUserId) await checkPersonOrMessageReport(reporterUserId, reportedUserId, conversationId);
      else authorUserId = await checkContentItemReport(reporterUserId, contentType, contentId);
    } catch (err) {
      if (err instanceof CannotReportSelfError) {
        contentReportsRequestsTotal.inc({ outcome: "invalid" });
        sendValidationError(res, err.message);
        return;
      }
      if (err instanceof ReportTargetNotFoundError) {
        contentReportsRequestsTotal.inc({ outcome: "not_found" });
        res.status(404).json({ success: false, error: "Not found" });
        return;
      }
      throw err;
    }

    const report = await createContentReport(reporterUserId, contentType, contentId, reason, details, { reportedUserId: reportedUserId ?? authorUserId, conversationId });
    const { created, ...reportView } = report;
    if (!created) {
      contentReportsRequestsTotal.inc({ outcome: "duplicate" });
      res.status(200).json({ success: true, report: reportView, alreadyReported: true });
      return;
    }
    logInfo("Content report created", { reportId: report.id, contentType, contentId, reporterUserId });
    logAudit("content_reported", { reportId: report.id, contentType, contentId, reason, actorUserId: reporterUserId, ...(reportedUserId ?? authorUserId ? { reportedUserId: reportedUserId ?? authorUserId } : {}) }, true);
    contentReportsRequestsTotal.inc({ outcome: "success" });
    res.status(201).json({ success: true, report: reportView });
  })().catch(next);
});

export { contentReportsRouter };
