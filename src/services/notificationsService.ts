// -----------------------------------------------------------------------------
// src/services/notificationsService.ts
//
// Phase 0a — Notifications backend. Real data logic behind
// src/notificationsRegistry.ts's REST routes (migration
// 1733200000000_notifications.cjs: notifications). See that migration's
// doc comment for the schema design rationale.
//
// `createNotification` is the ONLY write path — exported for other
// backend modules to call directly (reaction/comment/reshare/send-to-chat
// handlers, worldsService.ts's approveJoinRequest, userProfileRegistry.ts's
// follow route, worldPostsService.ts's event/announcement fan-out,
// server.ts's new-message handler, and src/jobs/calendarReminderJob.ts's
// daily reminder scan, which fires type "calendar_reminder" — see each
// call site). There is deliberately no public "create notification" HTTP
// endpoint — a client can never write into this table, only read its own
// notifications, so there's no spoofing surface.
//
// Notifications completeness pass — two additions to createNotification
// itself, both described in full below their respective sections:
//   1. Preference gating (see TYPE_TO_PREFERENCE_FIELD) — a recipient who
//      has turned off a gate-able notification type never gets a row
//      created for it at all, not just a suppressed client-side display.
//   2. Live WS push (see the pushToUser call at the end of
//      createNotification) — an ADDITION to, not a replacement for, the
//      row always being created for the next poll/GET /notifications call.
//      This was, at the time, intentionally NOT true background push
//      (FCM/APNs/Web Push) — see point 3 below for the closure of that gap.
//   3. Feature: real Web Push (src/pushSubscriptionsRegistry.ts,
//      src/services/pushSubscriptionsService.ts) — when the recipient has
//      NO currently-open WebSocket connection anywhere (the presence check
//      this file's own maybeSendWebPush uses, same status !== "offline"
//      convention src/server.ts's maybeNotifyNewMessage already
//      established), this fires a real browser Web Push message instead,
//      reaching the recipient's OS notification tray even with the app
//      fully closed — the gap point 2's own doc comment used to describe
//      as "a separate, later phase." Still not a REPLACEMENT for the row
//      write above: the row is always created regardless of push
//      delivery outcome, same "the durable record always exists" contract
//      point 2 already established. This is still not true FCM/APNs
//      native-app push — see pushSubscriptionsRegistry.ts's module doc
//      comment for how that would plug into this same call site later.
// -----------------------------------------------------------------------------

import { pool } from "../db/pool.js";
import { pushToUser } from "../redis/userNotify.js";
import { getPresence } from "../redis/presence.js";
import { deliverWebPush } from "./pushSubscriptionsService.js";
import { deliverNativePush } from "./nativePushService.js";
import { logError } from "../logger.js";
import { areBlockedEitherDirection } from "./privacyService.js";

export interface Notification {
  id: string;
  recipientUserId: string;
  actorUserId: string | null;
  type: string;
  contentType: string | null;
  contentId: string | null;
  metadata: Record<string, unknown>;
  readAt: string | null;
  createdAt: string;
}

interface NotificationDbRow {
  id: string;
  recipient_user_id: string;
  actor_user_id: string | null;
  type: string;
  content_type: string | null;
  content_id: string | null;
  metadata: Record<string, unknown>;
  read_at: string | null;
  created_at: string;
}

function mapNotification(row: NotificationDbRow): Notification {
  return {
    id: row.id,
    recipientUserId: row.recipient_user_id,
    actorUserId: row.actor_user_id,
    type: row.type,
    contentType: row.content_type,
    contentId: row.content_id,
    metadata: row.metadata,
    readAt: row.read_at,
    createdAt: row.created_at,
  };
}

// -----------------------------------------------------------------------------
// Preferences — GET/PATCH /notifications/preferences
// -----------------------------------------------------------------------------

export interface NotificationPreferences {
  reactionsEnabled: boolean;
  commentsEnabled: boolean;
  repliesEnabled: boolean;
  worldEventsEnabled: boolean;
  newFollowersEnabled: boolean;
  newMessagesEnabled: boolean;
  blazeRemindersEnabled: boolean;
  soundEnabled: boolean;
  /** New Vibes from people you follow. */
  newVibesEnabled: boolean;
  /** Likes only at milestones (1st, 10th, 50th, 100th, …). */
  reactionMilestonesOnly: boolean;
  /** "HH:MM" (India time) for the Blaze Run reminder. */
  blazeReminderTime: string;
  updatedAt: string;
}

interface NotificationPreferencesDbRow {
  user_id: string;
  reactions_enabled: boolean;
  comments_enabled: boolean;
  replies_enabled: boolean;
  world_events_enabled: boolean;
  new_followers_enabled: boolean;
  new_messages_enabled: boolean;
  blaze_reminders_enabled: boolean;
  sound_enabled: boolean;
  updated_at: string;
  new_vibes_enabled?: boolean;
  reaction_milestones_only?: boolean;
  blaze_reminder_time?: string;
}

/** Matches migration 1734300000000_notification-preferences.cjs's column defaults exactly — a user who never touched this screen (no row yet) gets every notification, same as before this pass existed. */
const DEFAULT_PREFERENCES: Omit<NotificationPreferences, "updatedAt"> = {
  reactionsEnabled: true,
  commentsEnabled: true,
  repliesEnabled: true,
  worldEventsEnabled: true,
  newFollowersEnabled: true,
  newMessagesEnabled: true,
  blazeRemindersEnabled: true,
  soundEnabled: true,
  newVibesEnabled: true,
  reactionMilestonesOnly: false,
  blazeReminderTime: "21:00",
};

function mapPreferences(row: NotificationPreferencesDbRow): NotificationPreferences {
  return {
    reactionsEnabled: row.reactions_enabled,
    commentsEnabled: row.comments_enabled,
    repliesEnabled: row.replies_enabled,
    worldEventsEnabled: row.world_events_enabled,
    newFollowersEnabled: row.new_followers_enabled,
    newMessagesEnabled: row.new_messages_enabled,
    blazeRemindersEnabled: row.blaze_reminders_enabled,
    soundEnabled: row.sound_enabled,
    newVibesEnabled: row.new_vibes_enabled ?? true,
    reactionMilestonesOnly: row.reaction_milestones_only ?? false,
    blazeReminderTime: row.blaze_reminder_time ?? "21:00",
    updatedAt: row.updated_at,
  };
}

/** Returns the caller's real row, or all-defaults-true (updatedAt: epoch) if none exists yet — same "no row == nothing configured yet, not opted out" fallback GET /notifications/preferences documents on the wire. */
export async function getPreferences(userId: string): Promise<NotificationPreferences> {
  const result = await pool.query<NotificationPreferencesDbRow>(`SELECT * FROM notification_preferences WHERE user_id = $1`, [userId]);
  const row = result.rows[0];
  if (!row) return { ...DEFAULT_PREFERENCES, updatedAt: new Date(0).toISOString() };
  return mapPreferences(row);
}

export interface UpdatePreferencesInput {
  reactionsEnabled?: boolean;
  commentsEnabled?: boolean;
  repliesEnabled?: boolean;
  worldEventsEnabled?: boolean;
  newFollowersEnabled?: boolean;
  newMessagesEnabled?: boolean;
  blazeRemindersEnabled?: boolean;
  soundEnabled?: boolean;
  newVibesEnabled?: boolean;
  reactionMilestonesOnly?: boolean;
  blazeReminderTime?: string;
}

/**
 * Upserts — `INSERT ... ON CONFLICT (user_id) DO UPDATE`, so a first-ever
 * PATCH from a user with no row yet correctly starts from the same
 * all-true defaults `getPreferences` reports, not from NULL/undefined
 * columns. Only the fields actually present in `input` are overridden on
 * conflict (via Postgres's `COALESCE(EXCLUDED.x, notification_preferences.x)`
 * would be wrong here since EXCLUDED always carries a real boolean from
 * the INSERT's own column list — instead, the INSERT's column values fall
 * back to each DEFAULT_PREFERENCES value for any field the caller omitted,
 * so a partial PATCH on a brand-new row still gets sensible defaults for
 * the untouched fields, and on an EXISTING row the ON CONFLICT clause only
 * overwrites the fields the caller actually sent).
 */
export async function updatePreferences(userId: string, input: UpdatePreferencesInput): Promise<NotificationPreferences> {
  const existing = await getPreferences(userId);
  const merged = { ...existing, ...input };

  const result = await pool.query<NotificationPreferencesDbRow>(
    `INSERT INTO notification_preferences
       (user_id, reactions_enabled, comments_enabled, replies_enabled, world_events_enabled,
        new_followers_enabled, new_messages_enabled, blaze_reminders_enabled, sound_enabled,
        new_vibes_enabled, reaction_milestones_only, blaze_reminder_time, updated_at)
     VALUES ($1, $2, $3, $4, $5, $6, $7, $8, $9, $10, $11, $12, now())
     ON CONFLICT (user_id) DO UPDATE SET
       reactions_enabled = $2, comments_enabled = $3, replies_enabled = $4, world_events_enabled = $5,
       new_followers_enabled = $6, new_messages_enabled = $7, blaze_reminders_enabled = $8, sound_enabled = $9,
       new_vibes_enabled = $10, reaction_milestones_only = $11, blaze_reminder_time = $12,
       updated_at = now()
     RETURNING *`,
    [
      userId,
      merged.reactionsEnabled,
      merged.commentsEnabled,
      merged.repliesEnabled,
      merged.worldEventsEnabled,
      merged.newFollowersEnabled,
      merged.newMessagesEnabled,
      merged.blazeRemindersEnabled,
      merged.soundEnabled,
      merged.newVibesEnabled,
      merged.reactionMilestonesOnly,
      merged.blazeReminderTime,
    ],
  );
  return mapPreferences(result.rows[0]);
}

/**
 * Maps a notification `type` to the preference field that gates it —
 * deliberately a PARTIAL map, not a total one. Honest breakdown, per this
 * pass's own instruction to state which types are gate-able:
 *
 *   - "reaction" -> reactionsEnabled
 *   - "comment" -> commentsEnabled (covers BOTH a top-level comment and a
 *     reply — this repo's comment notifications only ever fire type
 *     "comment" to the CONTENT item's author, whether the triggering
 *     comment was top-level or a reply; see commentsRegistry.ts's own
 *     DECISION 2 doc comment. There is no separate "someone replied to
 *     YOUR comment" notification anywhere in this repo, so
 *     `repliesEnabled` has nothing real to gate yet — included in the
 *     schema per this pass's own requested shape, ready for a future
 *     phase that adds that distinct notification type.)
 *   - "new_follower" -> newFollowersEnabled
 *   - "new_message" -> newMessagesEnabled
 *   - "world_event" / "world_announcement" -> worldEventsEnabled
 *
 * Every OTHER existing type — "repost", "quote_repost", "spark_reshare",
 * "vibe_reshare", "spark_collab_accepted", "world_join_approved",
 * "calendar_reminder" (src/jobs/calendarReminderJob.ts) — has NO entry
 * here and therefore ALWAYS fires regardless of preferences. This isn't a
 * security-relevance judgment call (none of these are security-sensitive)
 * — it's simply that this pass's own requested preferences schema didn't
 * include a column for any of them, so there is no real toggle to check.
 * "calendar_reminder" specifically has its OWN, separate per-event
 * opt-out instead (calendar_events.reminder_muted/push_enabled, checked
 * BEFORE createNotification is ever called — see
 * calendarReminderJob.ts's runDailyReminderCheck) rather than a global
 * per-user preference column, since muting is naturally scoped to one
 * specific reminder, not every reminder a user has. Extending gating to
 * any of these types with a real global preference is a straightforward
 * future addition (a new boolean column + an entry here) if/when product
 * wants it, not a structural limitation.
 */
const TYPE_TO_PREFERENCE_FIELD: Partial<Record<string, keyof Omit<NotificationPreferences, "updatedAt">>> = {
  reaction: "reactionsEnabled",
  comment: "commentsEnabled",
  new_follower: "newFollowersEnabled",
  follow_request_accepted: "newFollowersEnabled",
  new_message: "newMessagesEnabled",
  world_event: "worldEventsEnabled",
  world_announcement: "worldEventsEnabled",
  new_vibe: "newVibesEnabled",
  comment_reply: "repliesEnabled",
  blaze_reminder: "blazeRemindersEnabled",
};

// -----------------------------------------------------------------------------
// Write — internal only, no HTTP route
// -----------------------------------------------------------------------------

export interface CreateNotificationInput {
  recipientUserId: string;
  actorUserId?: string | null;
  type: string;
  contentType?: string | null;
  contentId?: string | null;
  metadata?: Record<string, unknown>;
  /** In-app only: no phone (Web Push) alert. */
  skipWebPush?: boolean;
}

/**
 * Plain insert, returns the created row. Skips writing (returns `null`)
 * when `recipientUserId === actorUserId` — nobody needs to be notified
 * about their own action — so every caller (reactions, comments, reshare,
 * follows, world post fan-out, new-message, etc.) gets this for free
 * instead of needing an `if (actorId !== recipientId)` guard at each call
 * site.
 *
 * Preference gating (notifications completeness pass): before inserting,
 * checks TYPE_TO_PREFERENCE_FIELD for `input.type` — if it maps to a real
 * preference field AND the recipient has that field turned off, this
 * returns `null` WITHOUT ever writing a row, not just filtering it out of
 * a later read. A type with no entry in that map always proceeds (see the
 * map's own doc comment for exactly which types that covers today).
 */
export async function createNotification(input: CreateNotificationInput): Promise<Notification | null> {
  if (input.actorUserId != null && input.actorUserId === input.recipientUserId) {
    return null;
  }
  // Medium round 4 (PUL-B20): nobody hears from someone they blocked, or
  // who blocked them.
  if (input.actorUserId != null && (await areBlockedEitherDirection(input.actorUserId, input.recipientUserId))) {
    return null;
  }

  const preferenceField = TYPE_TO_PREFERENCE_FIELD[input.type];
  if (preferenceField) {
    const preferences = await getPreferences(input.recipientUserId);
    if (!preferences[preferenceField]) {
      return null;
    }
  }

  // Medium round 6 (SIG-B02): following and unfollowing over and over
  // doesn't stack up "new follower" notices. One a day per person, and an
  // older one is replaced rather than kept alongside.
  if (input.type === "new_follower" && input.actorUserId != null) {
    const recent = await pool.query(
      `SELECT 1 FROM notifications
        WHERE recipient_user_id = $1 AND actor_user_id = $2 AND type = 'new_follower'
          AND created_at > now() - interval '24 hours'
        LIMIT 1`,
      [input.recipientUserId, input.actorUserId],
    );
    if ((recent.rowCount ?? 0) > 0) return null;
    await pool.query(
      `DELETE FROM notifications WHERE recipient_user_id = $1 AND actor_user_id = $2 AND type = 'new_follower'`,
      [input.recipientUserId, input.actorUserId],
    );
  }

  const result = await pool.query<NotificationDbRow>(
    `INSERT INTO notifications (recipient_user_id, actor_user_id, type, content_type, content_id, metadata)
     VALUES ($1, $2, $3, $4, $5, $6)
     RETURNING *`,
    [
      input.recipientUserId,
      input.actorUserId ?? null,
      input.type,
      input.contentType ?? null,
      input.contentId ?? null,
      JSON.stringify(input.metadata ?? {}),
    ],
  );
  const notification = mapNotification(result.rows[0]);

  // Notifications completeness pass, Part 4: an ADDITION to the row above,
  // not a replacement for it — see this file's module doc comment. A
  // silent no-op (via pushToUser, see src/redis/userNotify.ts) if the
  // recipient has no live WebSocket connection anywhere right now; the row
  // just written is still there for their next GET /notifications poll
  // regardless. Failure here must never fail notification CREATION itself
  // (the row is already durably committed) — caught and logged, not
  // rethrown.
  void pushToUser(input.recipientUserId, { type: "notification:new", notification }).catch((err: unknown) => {
    logError("Failed to push live notification over WebSocket", {
      recipientUserId: input.recipientUserId,
      notificationType: input.type,
      message: err instanceof Error ? err.message : String(err),
    });
  });

  // Feature: real Web Push — see this file's module doc comment, point 3.
  // Fire-and-forget, same posture as the WS push above: must never fail
  // notification creation itself (the row is already durably committed).
  if (!input.skipWebPush) void maybeSendWebPush(notification).catch((err: unknown) => {
    logError("Failed to send Web Push notification", {
      recipientUserId: input.recipientUserId,
      notificationType: input.type,
      message: err instanceof Error ? err.message : String(err),
    });
  });

  return notification;
}

/**
 * Sends a real Web Push message ONLY when the recipient has NO currently
 * active WebSocket connection anywhere — the same `status !== "offline"`
 * presence check (`src/redis/presence.ts`'s getPresence — busy/away/
 * in_call all still mean a live connection exists) src/server.ts's
 * maybeNotifyNewMessage already established for the identical "don't
 * bother with a fallback delivery channel, real-time already covered this"
 * reasoning. This is deliberately checked here, not inside
 * pushSubscriptionsService.ts's deliverWebPush — that function's own job
 * is purely "deliver to every registered subscription," so the decision of
 * WHEN to invoke it at all belongs at this call site, matching how
 * maybeNotifyNewMessage itself is structured in server.ts.
 */
async function maybeSendWebPush(notification: Notification): Promise<void> {
  const presence = await getPresence(notification.recipientUserId);
  if (presence.status !== "offline") return;

  await deliverWebPush(notification);
  // Skrim Rail round 16: the phone apps too (off unless FCM_* are set)
  await deliverNativePush(notification);
}

// -----------------------------------------------------------------------------
// Read — GET /notifications
// -----------------------------------------------------------------------------

const DEFAULT_LIST_LIMIT = 20;
const MAX_LIST_LIMIT = 50;

/**
 * Newest-first. `limit`/`offset` are lenient-clamped, not strictly
 * rejected (out-of-range input is simply pulled back into range) —
 * matches this repo's own clamp convention elsewhere (e.g.
 * geohash.ts's clampLat, orbitService.ts's match-score clamp) rather than
 * erroring on a client that passes e.g. `limit=500`.
 */
export async function listNotifications(
  recipientUserId: string,
  options: { limit?: number; offset?: number } = {},
): Promise<Notification[]> {
  const limit = Math.min(Math.max(options.limit ?? DEFAULT_LIST_LIMIT, 1), MAX_LIST_LIMIT);
  const offset = Math.max(options.offset ?? 0, 0);

  const result = await pool.query<NotificationDbRow>(
    `SELECT * FROM notifications WHERE recipient_user_id = $1 ORDER BY created_at DESC LIMIT $2 OFFSET $3`,
    [recipientUserId, limit, offset],
  );
  return result.rows.map(mapNotification);
}

/** Deletes one of your notifications. */
export async function deleteNotification(recipientUserId: string, id: string): Promise<boolean> {
  const r = await pool.query(`DELETE FROM notifications WHERE id = $1 AND recipient_user_id = $2`, [id, recipientUserId]);
  return (r.rowCount ?? 0) > 0;
}

/** Clears all your notifications. */
export async function clearNotifications(recipientUserId: string): Promise<number> {
  const r = await pool.query(`DELETE FROM notifications WHERE recipient_user_id = $1`, [recipientUserId]);
  return r.rowCount ?? 0;
}

/** Likes "milestones": 1st, 10th, 50th, 100th, 500th, 1000th, then every 1000. */
export function isReactionMilestone(total: number): boolean {
  if ([1, 10, 50, 100, 500].includes(total)) return true;
  return total >= 1000 && total % 1000 === 0;
}

// -----------------------------------------------------------------------------
// Read — GET /notifications/unread-count
// -----------------------------------------------------------------------------

export async function getUnreadCount(recipientUserId: string): Promise<number> {
  const result = await pool.query<{ count: string }>(
    `SELECT COUNT(*) AS count FROM notifications WHERE recipient_user_id = $1 AND read_at IS NULL`,
    [recipientUserId],
  );
  return Number(result.rows[0]?.count ?? 0);
}

// -----------------------------------------------------------------------------
// Write — PATCH /notifications/:notificationId/read
// -----------------------------------------------------------------------------

export type MarkReadOutcome = { outcome: "updated" } | { outcome: "not_found" };

/**
 * Only flips read_at when the row's recipient_user_id matches the caller
 * — a mismatch (or missing row) is reported the same "not_found" way, not
 * distinguished, so this can't be used to probe which notification ids
 * exist for another user. No `read_at IS NULL` guard in the WHERE clause
 * — repeating this on an already-read notification just re-stamps
 * `read_at`, an idempotent no-op from the caller's perspective (still
 * "updated"), rather than needing a second query to detect that case.
 */
export async function markRead(recipientUserId: string, notificationId: string): Promise<MarkReadOutcome> {
  const result = await pool.query(`UPDATE notifications SET read_at = now() WHERE id = $1 AND recipient_user_id = $2`, [
    notificationId,
    recipientUserId,
  ]);
  return (result.rowCount ?? 0) > 0 ? { outcome: "updated" } : { outcome: "not_found" };
}

// -----------------------------------------------------------------------------
// Write — POST /notifications/read-all
// -----------------------------------------------------------------------------

export async function markAllRead(recipientUserId: string): Promise<number> {
  const result = await pool.query(
    `UPDATE notifications SET read_at = now() WHERE recipient_user_id = $1 AND read_at IS NULL`,
    [recipientUserId],
  );
  return result.rowCount ?? 0;
}
