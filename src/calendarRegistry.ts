// -----------------------------------------------------------------------------
// src/calendarRegistry.ts
//
// Social Calendar backend — birthdays/anniversaries/custom reminders. Real
// REST routes replacing what was previously localStorage-only, one-device
// state (confirmed zero backend for this before this task — every event and
// every reminder setting lived only on whichever one device created it).
//
// Routes (all requireJwtAuth — accessToken-only, same single checkpoint
// every other authenticated route in this repo uses):
//   GET /calendar-events — the caller's own events, soonest-occurring
//     first, each annotated with server-computed daysUntilNext/isToday
//     (see calendarService.ts's listEvents doc comment for why this
//     returns everything rather than a ?filter=upcoming|today|all param —
//     matches this repo's own dominant "return everything, let the client
//     group" convention).
//   POST /calendar-events — creates an event owned by the caller.
//   PATCH /calendar-events/:id — owner-only partial update. Also the mute
//     toggle: `reminderMuted` is just another optional field on this same
//     body, not a separate PATCH /calendar-events/:id/mute route — a
//     dedicated mute-only route would just be a strictly narrower version
//     of the same "update one of my events" operation this route already
//     performs, with no different authorization/validation shape to
//     justify a second endpoint.
//   DELETE /calendar-events/:id — owner-only delete.
//
// PATCH/DELETE both fold the ownership check directly into their
// UPDATE/DELETE WHERE clause (owner_user_id = caller) and report a
// mismatched id identically to a genuinely nonexistent one — 404 either
// way, never a 403 — so this can't be used to probe which event ids exist
// for another user (same posture as notificationsRegistry.ts's
// PATCH /notifications/:notificationId/read).
//
// Reminder FIRING itself is a separate concern — see
// src/jobs/calendarReminderJob.ts, which reuses this file's
// calendarService.ts (specifically computeDaysUntilNext) and the existing
// Phase 6 createNotification pipeline; no second notification mechanism
// was built for this.
// -----------------------------------------------------------------------------

import { Router } from "express";
import type { NextFunction, Request, Response } from "express";
import { config } from "./config.js";
import { requireJwtAuth } from "./middleware/requireJwtAuth.js";
import { TokenBucketRateLimiter } from "./ratelimit/tokenBucket.js";
import { logInfo, logWarn, logAudit } from "./logger.js";
import { sendValidationError } from "./utils/httpResponse.js";
import { calendarEventIdParamSchema, createCalendarEventSchema, updateCalendarEventSchema, birthdaySharingSchema } from "./validators/calendarSchemas.js";
import { listEvents, createEvent, updateEvent, deleteEvent, isLinkableUser, getBirthdaySharing, setBirthdaySharing, birthdaySuggestions } from "./services/calendarService.js";
import { calendarRequestsTotal } from "./metrics/definitions.js";

const readLimiter = new TokenBucketRateLimiter("http-calendar-read");
const writeLimiter = new TokenBucketRateLimiter("http-calendar-write");
const READ_RATE_LIMIT = config.calendarRateLimits.read;
const WRITE_RATE_LIMIT = config.calendarRateLimits.write;

const calendarRouter = Router();

function rateLimited(res: Response, action: string): void {
  calendarRequestsTotal.inc({ action, outcome: "rate_limited" });
  res.status(429).json({ success: false, error: "Too many requests. Try again later." });
}

calendarRouter.get("/calendar-events", requireJwtAuth, (req: Request, res: Response, next: NextFunction) => {
  const callerUserId = req.authUser!.userId;

  (async () => {
    const allowed = await readLimiter.consume(callerUserId, READ_RATE_LIMIT);
    if (!allowed) {
      logWarn("Calendar events list rate limited", { callerUserId });
      rateLimited(res, "list");
      return;
    }

    const events = await listEvents(callerUserId);
    calendarRequestsTotal.inc({ action: "list", outcome: "success" });
    res.status(200).json({ success: true, events });
  })().catch(next);
});

calendarRouter.post("/calendar-events", requireJwtAuth, (req: Request, res: Response, next: NextFunction) => {
  const bodyParsed = createCalendarEventSchema.safeParse(req.body);
  if (!bodyParsed.success) {
    sendValidationError(res, bodyParsed.error.issues[0]?.message ?? "Invalid request body");
    return;
  }
  const callerUserId = req.authUser!.userId;

  (async () => {
    const allowed = await writeLimiter.consume(callerUserId, WRITE_RATE_LIMIT);
    if (!allowed) {
      logWarn("Calendar event create rate limited", { callerUserId });
      rateLimited(res, "create");
      return;
    }
    // Medium round 6 (CAL-B02): only a real person who isn't blocked can be linked.
    const linkTo = bodyParsed.data.linkedUserId;
    if (linkTo && !(await isLinkableUser(callerUserId, linkTo))) {
      calendarRequestsTotal.inc({ action: "create", outcome: "invalid" });
      res.status(400).json({ success: false, error: "We couldn't find that person." });
      return;
    }

    const event = await createEvent(callerUserId, {
      eventType: bodyParsed.data.eventType,
      personName: bodyParsed.data.personName,
      linkedUserId: bodyParsed.data.linkedUserId ?? null,
      eventMonth: bodyParsed.data.eventMonth,
      eventDay: bodyParsed.data.eventDay,
      note: bodyParsed.data.note ?? null,
      remindDaysBefore: bodyParsed.data.remindDaysBefore,
      remindOffsets: bodyParsed.data.remindOffsets,
      remindTime: bodyParsed.data.remindTime ?? null,
      timeZone: bodyParsed.data.timeZone ?? null,
      pushEnabled: bodyParsed.data.pushEnabled,
    });
    logInfo("Calendar event created", { callerUserId, eventId: event.id });
    logAudit("calendar_event_created", { eventId: event.id, actorUserId: callerUserId }, true);
    calendarRequestsTotal.inc({ action: "create", outcome: "success" });
    res.status(201).json({ success: true, event });
  })().catch(next);
});

calendarRouter.patch("/calendar-events/:id", requireJwtAuth, (req: Request, res: Response, next: NextFunction) => {
  const paramsParsed = calendarEventIdParamSchema.safeParse(req.params);
  if (!paramsParsed.success) {
    sendValidationError(res, "Invalid id");
    return;
  }
  const bodyParsed = updateCalendarEventSchema.safeParse(req.body);
  if (!bodyParsed.success) {
    sendValidationError(res, bodyParsed.error.issues[0]?.message ?? "Invalid request body");
    return;
  }
  const { id } = paramsParsed.data;
  const callerUserId = req.authUser!.userId;

  (async () => {
    const allowed = await writeLimiter.consume(callerUserId, WRITE_RATE_LIMIT);
    if (!allowed) {
      logWarn("Calendar event update rate limited", { id, callerUserId });
      rateLimited(res, "update");
      return;
    }
    // Medium round 6 (CAL-B02): only a real person who isn't blocked can be linked.
    const linkTo = bodyParsed.data.linkedUserId;
    if (linkTo && !(await isLinkableUser(callerUserId, linkTo))) {
      calendarRequestsTotal.inc({ action: "update", outcome: "invalid" });
      res.status(400).json({ success: false, error: "We couldn't find that person." });
      return;
    }

    const result = await updateEvent(callerUserId, id, bodyParsed.data);
    switch (result.outcome) {
      case "not_found":
        calendarRequestsTotal.inc({ action: "update", outcome: "not_found" });
        res.status(404).json({ success: false, error: `Calendar event '${id}' not found.` });
        return;
      case "invalid":
        calendarRequestsTotal.inc({ action: "update", outcome: "invalid" });
        sendValidationError(res, result.message);
        return;
      case "updated":
        logInfo("Calendar event updated", { id, callerUserId });
        logAudit("calendar_event_updated", { eventId: id, actorUserId: callerUserId }, true);
        calendarRequestsTotal.inc({ action: "update", outcome: "success" });
        res.status(200).json({ success: true, event: result.event });
        return;
    }
  })().catch(next);
});

calendarRouter.delete("/calendar-events/:id", requireJwtAuth, (req: Request, res: Response, next: NextFunction) => {
  const paramsParsed = calendarEventIdParamSchema.safeParse(req.params);
  if (!paramsParsed.success) {
    sendValidationError(res, "Invalid id");
    return;
  }
  const { id } = paramsParsed.data;
  const callerUserId = req.authUser!.userId;

  (async () => {
    const allowed = await writeLimiter.consume(callerUserId, WRITE_RATE_LIMIT);
    if (!allowed) {
      logWarn("Calendar event delete rate limited", { id, callerUserId });
      rateLimited(res, "delete");
      return;
    }

    const result = await deleteEvent(callerUserId, id);
    switch (result.outcome) {
      case "not_found":
        calendarRequestsTotal.inc({ action: "delete", outcome: "not_found" });
        res.status(404).json({ success: false, error: `Calendar event '${id}' not found.` });
        return;
      case "deleted":
        logInfo("Calendar event deleted", { id, callerUserId });
        logAudit("calendar_event_deleted", { eventId: id, actorUserId: callerUserId }, true);
        calendarRequestsTotal.inc({ action: "delete", outcome: "success" });
        res.status(200).json({ success: true });
        return;
    }
  })().catch(next);
});

// Improvements round 10 (CAL-I07): "Show my birthday" and the list of
// birthdays (day and month only) of people you chat with who turned it on.
calendarRouter.get("/calendar/birthday-sharing", requireJwtAuth, (req: Request, res: Response, next: NextFunction) => {
  const callerUserId = req.authUser!.userId;
  (async () => {
    if (!(await readLimiter.consume(callerUserId, READ_RATE_LIMIT))) { rateLimited(res, "birthday_sharing"); return; }
    res.status(200).json({ success: true, ...(await getBirthdaySharing(callerUserId)) });
  })().catch(next);
});

calendarRouter.put("/calendar/birthday-sharing", requireJwtAuth, (req: Request, res: Response, next: NextFunction) => {
  const parsed = birthdaySharingSchema.safeParse(req.body);
  if (!parsed.success) { sendValidationError(res, parsed.error.issues[0]?.message ?? "Invalid request body"); return; }
  const callerUserId = req.authUser!.userId;
  (async () => {
    if (!(await writeLimiter.consume(callerUserId, WRITE_RATE_LIMIT))) { rateLimited(res, "birthday_sharing"); return; }
    const out = await setBirthdaySharing(callerUserId, parsed.data.showBirthday);
    logAudit("birthday_sharing_changed", { actorUserId: callerUserId, on: parsed.data.showBirthday }, true);
    res.status(200).json({ success: true, ...out });
  })().catch(next);
});

calendarRouter.get("/calendar/birthday-suggestions", requireJwtAuth, (req: Request, res: Response, next: NextFunction) => {
  const callerUserId = req.authUser!.userId;
  (async () => {
    if (!(await readLimiter.consume(callerUserId, READ_RATE_LIMIT))) { rateLimited(res, "birthday_suggestions"); return; }
    const people = await birthdaySuggestions(callerUserId);
    calendarRequestsTotal.inc({ action: "birthday_suggestions", outcome: "success" });
    res.status(200).json({ success: true, people });
  })().catch(next);
});

export { calendarRouter };
