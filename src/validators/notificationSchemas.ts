// -----------------------------------------------------------------------------
// Input validation for Phase 0a's notifications REST routes
// (src/notificationsRegistry.ts). Same conventions as
// src/validators/worldWikiSchemas.ts: plain zod object schemas,
// `safeParse`, bounded/coerced values.
// -----------------------------------------------------------------------------

import { z } from "zod";

const UUID_RE = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;

export const notificationIdParamSchema = z.object({
  notificationId: z.string().regex(UUID_RE, "notificationId must be a valid uuid"),
});

/**
 * `limit`/`offset` are lenient-clamped by notificationsService.ts's
 * listNotifications, not strictly rejected here — this schema only
 * confirms the query values are non-negative numbers when present, it
 * doesn't enforce the [1, 50] range itself.
 */
export const listNotificationsQuerySchema = z.object({
  limit: z.coerce.number().int().nonnegative().optional(),
  offset: z.coerce.number().int().nonnegative().optional(),
});

export type NotificationIdParam = z.infer<typeof notificationIdParamSchema>;
export type ListNotificationsQuery = z.infer<typeof listNotificationsQuerySchema>;

/**
 * Notifications completeness pass — PATCH /notifications/preferences body.
 * Every field optional (a partial update — only the fields actually sent
 * are changed, see notificationsService.ts's updatePreferences), but at
 * least one must be present, same "don't accept a no-op body" posture as
 * worldWikiSchemas.ts's updateWikiSchema/worldsSchemas.ts's branding schema.
 */
export const updateNotificationPreferencesSchema = z
  .object({
    reactionsEnabled: z.boolean().optional(),
    commentsEnabled: z.boolean().optional(),
    repliesEnabled: z.boolean().optional(),
    worldEventsEnabled: z.boolean().optional(),
    newFollowersEnabled: z.boolean().optional(),
    newMessagesEnabled: z.boolean().optional(),
    blazeRemindersEnabled: z.boolean().optional(),
    soundEnabled: z.boolean().optional(),
    newVibesEnabled: z.boolean().optional(),
    reactionMilestonesOnly: z.boolean().optional(),
    blazeReminderTime: z.string().regex(/^([01]\d|2[0-3]):[0-5]\d$/, "Time must be HH:MM").optional(),
  })
  .refine((data) => Object.values(data).some((v) => v !== undefined), {
    message: "At least one preference field must be provided",
  });

export type UpdateNotificationPreferencesInput = z.infer<typeof updateNotificationPreferencesSchema>;
