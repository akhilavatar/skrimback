// -----------------------------------------------------------------------------
// src/notificationsRegistry.ts
//
// Phase 0a — Notifications backend. Real REST routes behind main-app's
// Signal tab, which today renders bundled mock data only — confirmed by
// the interaction-layer scoping pass before this task started: the
// `Signal` type has no recipient field anywhere, and there was no
// server-side route for it at all. This is a new build, not a fix to an
// existing wire contract.
//
// Routes (all requireJwtAuth — accessToken-only, same single checkpoint
// every other authenticated route in this repo uses):
//   GET /notifications — the caller's own notifications, newest first,
//     paginated (limit/offset, lenient-clamped — see
//     notificationsService.ts's listNotifications).
//   GET /notifications/unread-count — the caller's own unread count.
//   PATCH /notifications/:notificationId/read — marks one of the
//     caller's own notifications read. 404 if it doesn't exist or
//     belongs to someone else (not distinguished, so this can't be used
//     to probe another user's notification ids).
//   POST /notifications/read-all — marks all of the caller's own unread
//     notifications read.
//   GET /notifications/preferences — the caller's own preferences, or
//     all-defaults-true if they've never touched this screen.
//   PATCH /notifications/preferences — partial upsert of the caller's own
//     preferences.
//
// No public "create notification" route exists here, deliberately —
// notifications are only ever created by internal service calls from
// other backend code (see notificationsService.ts's createNotification),
// never directly by a client, so there is no spoofing surface.
//
// Notifications completeness pass: real-time WS push now exists (see
// notificationsService.ts's createNotification, which pushes a
// `notification:new` WS message to the recipient in ADDITION to the row
// this file's GET route still polls for) — this file's own routes are
// unchanged by that addition; it's purely additive plumbing inside
// createNotification. The two new preferences routes below reuse this
// file's EXISTING readLimiter/writeLimiter rate-limit buckets rather than
// provisioning new config — same resource domain, same abuse profile
// (an infrequent, human-paced settings read/write), no reason for a
// separate bucket.
// -----------------------------------------------------------------------------

import { Router } from "express";
import type { NextFunction, Request, Response } from "express";
import { config } from "./config.js";
import { requireJwtAuth } from "./middleware/requireJwtAuth.js";
import { TokenBucketRateLimiter } from "./ratelimit/tokenBucket.js";
import { logInfo, logWarn, logAudit } from "./logger.js";
import { sendValidationError } from "./utils/httpResponse.js";
import {
  notificationIdParamSchema,
  listNotificationsQuerySchema,
  updateNotificationPreferencesSchema,
} from "./validators/notificationSchemas.js";
import {
  listNotifications,
  getUnreadCount,
  markRead,
  markAllRead,
  getPreferences,
  updatePreferences,
  deleteNotification,
  clearNotifications,
} from "./services/notificationsService.js";
import { notificationsRequestsTotal } from "./metrics/definitions.js";

const readLimiter = new TokenBucketRateLimiter("http-notifications-read");
const writeLimiter = new TokenBucketRateLimiter("http-notifications-write");
const READ_RATE_LIMIT = config.notificationRateLimits.read;
const WRITE_RATE_LIMIT = config.notificationRateLimits.write;

const notificationsRouter = Router();

function rateLimited(res: Response, action: string): void {
  notificationsRequestsTotal.inc({ action, outcome: "rate_limited" });
  res.status(429).json({ success: false, error: "Too many requests. Try again later." });
}

notificationsRouter.get("/notifications", requireJwtAuth, (req: Request, res: Response, next: NextFunction) => {
  const queryParsed = listNotificationsQuerySchema.safeParse(req.query);
  if (!queryParsed.success) {
    sendValidationError(res, "Invalid limit/offset");
    return;
  }
  const { limit, offset } = queryParsed.data;
  const callerUserId = req.authUser!.userId;

  (async () => {
    const allowed = await readLimiter.consume(callerUserId, READ_RATE_LIMIT);
    if (!allowed) {
      logWarn("Notifications list rate limited", { callerUserId });
      rateLimited(res, "list");
      return;
    }

    const notifications = await listNotifications(callerUserId, { limit, offset });
    notificationsRequestsTotal.inc({ action: "list", outcome: "success" });
    res.status(200).json({ success: true, notifications });
  })().catch(next);
});

notificationsRouter.get("/notifications/unread-count", requireJwtAuth, (req: Request, res: Response, next: NextFunction) => {
  const callerUserId = req.authUser!.userId;

  (async () => {
    const allowed = await readLimiter.consume(callerUserId, READ_RATE_LIMIT);
    if (!allowed) {
      logWarn("Notifications unread-count rate limited", { callerUserId });
      rateLimited(res, "unread_count");
      return;
    }

    const count = await getUnreadCount(callerUserId);
    notificationsRequestsTotal.inc({ action: "unread_count", outcome: "success" });
    res.status(200).json({ success: true, count });
  })().catch(next);
});

notificationsRouter.patch(
  "/notifications/:notificationId/read",
  requireJwtAuth,
  (req: Request, res: Response, next: NextFunction) => {
    const paramsParsed = notificationIdParamSchema.safeParse(req.params);
    if (!paramsParsed.success) {
      sendValidationError(res, "Invalid notificationId");
      return;
    }
    const { notificationId } = paramsParsed.data;
    const callerUserId = req.authUser!.userId;

    (async () => {
      const allowed = await writeLimiter.consume(callerUserId, WRITE_RATE_LIMIT);
      if (!allowed) {
        logWarn("Notification mark-read rate limited", { notificationId, callerUserId });
        rateLimited(res, "mark_read");
        return;
      }

      const result = await markRead(callerUserId, notificationId);
      switch (result.outcome) {
        case "not_found":
          notificationsRequestsTotal.inc({ action: "mark_read", outcome: "not_found" });
          res.status(404).json({ success: false, error: `Notification '${notificationId}' not found.` });
          return;
        case "updated":
          logInfo("Notification marked read", { notificationId, callerUserId });
          notificationsRequestsTotal.inc({ action: "mark_read", outcome: "success" });
          res.status(200).json({ success: true });
          return;
      }
    })().catch(next);
  },
);

notificationsRouter.post("/notifications/read-all", requireJwtAuth, (req: Request, res: Response, next: NextFunction) => {
  const callerUserId = req.authUser!.userId;

  (async () => {
    const allowed = await writeLimiter.consume(callerUserId, WRITE_RATE_LIMIT);
    if (!allowed) {
      logWarn("Notifications mark-all-read rate limited", { callerUserId });
      rateLimited(res, "mark_all_read");
      return;
    }

    const updated = await markAllRead(callerUserId);
    logInfo("Notifications marked all read", { callerUserId, updated });
    notificationsRequestsTotal.inc({ action: "mark_all_read", outcome: "success" });
    res.status(200).json({ success: true, updated });
  })().catch(next);
});

// Medium round 6 (SIG-B09): deletes use the write limit, a checked id and
// an audit record (clearing everything can't be undone).
notificationsRouter.delete("/notifications/:id", requireJwtAuth, (req: Request, res: Response, next: NextFunction) => {
  const paramsParsed = notificationIdParamSchema.safeParse({ notificationId: req.params.id });
  if (!paramsParsed.success) { sendValidationError(res, "Invalid notification id"); return; }
  const id = paramsParsed.data.notificationId;
  const callerUserId = req.authUser!.userId;
  (async () => {
    if (!(await writeLimiter.consume(callerUserId, WRITE_RATE_LIMIT))) { rateLimited(res, "delete"); return; }
    const ok = await deleteNotification(callerUserId, id);
    if (!ok) { res.status(404).json({ success: false, error: "Notification not found." }); return; }
    logAudit("notification_deleted", { actorUserId: callerUserId, notificationId: id }, true);
    res.status(200).json({ success: true });
  })().catch(next);
});

notificationsRouter.delete("/notifications", requireJwtAuth, (req: Request, res: Response, next: NextFunction) => {
  const callerUserId = req.authUser!.userId;
  (async () => {
    if (!(await writeLimiter.consume(callerUserId, WRITE_RATE_LIMIT))) { rateLimited(res, "clear"); return; }
    const deleted = await clearNotifications(callerUserId);
    logAudit("notifications_cleared", { actorUserId: callerUserId, deleted }, true);
    res.status(200).json({ success: true, deleted });
  })().catch(next);
});

notificationsRouter.get("/notifications/preferences", requireJwtAuth, (req: Request, res: Response, next: NextFunction) => {
  const callerUserId = req.authUser!.userId;

  (async () => {
    const allowed = await readLimiter.consume(callerUserId, READ_RATE_LIMIT);
    if (!allowed) {
      logWarn("Notification preferences read rate limited", { callerUserId });
      rateLimited(res, "get_preferences");
      return;
    }

    const preferences = await getPreferences(callerUserId);
    notificationsRequestsTotal.inc({ action: "get_preferences", outcome: "success" });
    res.status(200).json({ success: true, preferences });
  })().catch(next);
});

notificationsRouter.patch("/notifications/preferences", requireJwtAuth, (req: Request, res: Response, next: NextFunction) => {
  const bodyParsed = updateNotificationPreferencesSchema.safeParse(req.body);
  if (!bodyParsed.success) {
    sendValidationError(res, bodyParsed.error.issues[0]?.message ?? "Invalid preferences payload");
    return;
  }
  const callerUserId = req.authUser!.userId;

  (async () => {
    const allowed = await writeLimiter.consume(callerUserId, WRITE_RATE_LIMIT);
    if (!allowed) {
      logWarn("Notification preferences update rate limited", { callerUserId });
      rateLimited(res, "update_preferences");
      return;
    }

    const preferences = await updatePreferences(callerUserId, bodyParsed.data);
    logInfo("Notification preferences updated", { callerUserId });
    notificationsRequestsTotal.inc({ action: "update_preferences", outcome: "success" });
    res.status(200).json({ success: true, preferences });
  })().catch(next);
});

export { notificationsRouter };
