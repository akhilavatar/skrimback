// -----------------------------------------------------------------------------
// Input validation for the Social Calendar REST routes
// (src/calendarRegistry.ts). Same conventions as
// src/validators/notificationSchemas.ts: plain zod object schemas,
// `safeParse`, bounded values, a local UUID regex (not a shared import —
// matches every other validator file in this repo).
// -----------------------------------------------------------------------------

import { z } from "zod";
import { isValidMonthDay, isValidTimeZone } from "../services/calendarService.js";

const UUID_RE = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;

export const calendarEventIdParamSchema = z.object({
  id: z.string().regex(UUID_RE, "id must be a valid uuid"),
});

const EVENT_TYPES = ["birthday", "anniversary", "custom"] as const;

const personNameSchema = z.string().trim().min(1, "personName is required").max(200);
const noteSchema = z.string().max(2000);
/** 365 upper bound is a sanity cap, not a UI preset list — see the migration's doc comment for why this stays generous rather than a tight arbitrary range. */
const remindDaysBeforeSchema = z.number().int().min(0).max(365);
/** No FK/existence check at this layer — see calendarService.ts's module doc comment for why linkedUserId deliberately has no hard requirement that the linked account already have a users row. */
const linkedUserIdSchema = z.string().trim().min(1).max(128);
/** Improvements round 10 (CAL-I05): extra reminders, a time and the owner's zone. */
const remindOffsetsSchema = z.array(z.number().int().min(1).max(365)).max(5);
const remindTimeSchema = z.string().regex(/^([01]\d|2[0-3]):[0-5]\d$/, "remindTime must be HH:MM");
const timeZoneSchema = z.string().trim().min(1).max(64).refine((tz) => isValidTimeZone(tz), "Unknown time zone");

export const createCalendarEventSchema = z
  .object({
    eventType: z.enum(EVENT_TYPES),
    personName: personNameSchema,
    linkedUserId: linkedUserIdSchema.optional(),
    eventMonth: z.number().int().min(1).max(12),
    eventDay: z.number().int().min(1).max(31),
    note: noteSchema.optional(),
    remindDaysBefore: remindDaysBeforeSchema.default(3),
    remindOffsets: remindOffsetsSchema.optional(),
    remindTime: remindTimeSchema.nullable().optional(),
    timeZone: timeZoneSchema.nullable().optional(),
    pushEnabled: z.boolean().default(true),
  })
  .refine((data) => isValidMonthDay(data.eventMonth, data.eventDay), {
    message: "eventDay is not valid for the given eventMonth",
    path: ["eventDay"],
  });

export type CreateCalendarEventBody = z.infer<typeof createCalendarEventSchema>;

/**
 * Every field optional (a partial update — only fields actually sent are
 * changed, see calendarService.ts's updateEvent), but at least one must be
 * present — same "don't accept a no-op body" posture as
 * notificationSchemas.ts's updateNotificationPreferencesSchema.
 *
 * No eventMonth/eventDay cross-field `.refine` here, deliberately — unlike
 * create (where both are always present together), a partial update may
 * send only one of the two. The combined validity check happens in
 * calendarService.ts's updateEvent AFTER merging with the existing row,
 * where the real, complete month+day pair is finally known.
 *
 * `reminderMuted` lives on this same schema rather than a separate PATCH
 * .../mute route — see calendarRegistry.ts's module doc comment for why a
 * dedicated mute route wasn't built: it would just be a narrower version
 * of the same update this route already does.
 */
export const updateCalendarEventSchema = z
  .object({
    eventType: z.enum(EVENT_TYPES).optional(),
    personName: personNameSchema.optional(),
    linkedUserId: linkedUserIdSchema.nullable().optional(),
    eventMonth: z.number().int().min(1).max(12).optional(),
    eventDay: z.number().int().min(1).max(31).optional(),
    note: noteSchema.nullable().optional(),
    remindDaysBefore: remindDaysBeforeSchema.optional(),
    remindOffsets: remindOffsetsSchema.optional(),
    remindTime: remindTimeSchema.nullable().optional(),
    timeZone: timeZoneSchema.nullable().optional(),
    reminderMuted: z.boolean().optional(),
    pushEnabled: z.boolean().optional(),
  })
  .refine((data) => Object.values(data).some((v) => v !== undefined), {
    message: "At least one field must be provided",
  });

export type UpdateCalendarEventBody = z.infer<typeof updateCalendarEventSchema>;

export const birthdaySharingSchema = z.object({ showBirthday: z.boolean() });
