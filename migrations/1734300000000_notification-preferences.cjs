/* eslint-disable camelcase */

/**
 * Notifications completeness pass — real, per-user notification
 * preferences, replacing the "every notification always fires" behavior
 * every existing notification-creating call site has had since Phase 0a.
 *
 * `user_id` is the PRIMARY KEY (one row per user, not a separate `id` +
 * unique constraint) — this table has no independent identity of its own,
 * it's a strict 1:1 settings extension of "a user," same convention as
 * `world_wiki_pages.world_id` being the PK of that 1:1-with-a-world table.
 * No FK (plain `text`, same no-local-`users`-table-guarantee convention as
 * `notifications.recipient_user_id`/every other user-keyed column in this
 * repo) — a row is created lazily (upsert) the first time a user either
 * reads or writes their preferences, or the first time
 * `notificationsService.ts`'s gating check needs to distinguish "opted out"
 * from "never touched this" (see that file's doc comment — a MISSING row
 * means all-defaults-true, not "block everything").
 *
 * All eight booleans default `true` — matches `GET
 * /notifications/preferences`'s documented "no row yet == all enabled"
 * fallback exactly, so a freshly-inserted row (via the PATCH route's
 * upsert) never silently changes what a user who never touched this screen
 * already gets.
 *
 * Not every column is wired to an actual gating check yet (see
 * notificationsService.ts's TYPE_TO_PREFERENCE_FIELD doc comment for the
 * exact, honest breakdown): `replies_enabled` has no corresponding
 * notification `type` in this repo to gate (a comment reply notifies the
 * CONTENT author, same `type: "comment"` as a top-level comment — see
 * commentsRegistry.ts's own DECISION 2 doc comment — there is no separate
 * "someone replied to YOUR comment" notification to turn off), and
 * `blaze_reminders_enabled` has no corresponding feature/notification type
 * anywhere in this repo at all. Both columns are still created now
 * (matching this task's own requested schema) so the preferences UI has a
 * stable, complete shape to read/write against, ready to become real gates
 * the moment a future phase introduces the notification type each is meant
 * for. `sound_enabled` is a pure client-side rendering preference (whether
 * to play a sound), never consulted by createNotification's gating check —
 * this server has no sound to control, it only stores/returns the value.
 *
 * @param {import('node-pg-migrate').MigrationBuilder} pgm
 */
exports.up = (pgm) => {
  pgm.createTable("notification_preferences", {
    user_id: { type: "text", primaryKey: true },
    reactions_enabled: { type: "boolean", notNull: true, default: true },
    comments_enabled: { type: "boolean", notNull: true, default: true },
    replies_enabled: { type: "boolean", notNull: true, default: true },
    world_events_enabled: { type: "boolean", notNull: true, default: true },
    new_followers_enabled: { type: "boolean", notNull: true, default: true },
    new_messages_enabled: { type: "boolean", notNull: true, default: true },
    blaze_reminders_enabled: { type: "boolean", notNull: true, default: true },
    sound_enabled: { type: "boolean", notNull: true, default: true },
    updated_at: { type: "timestamptz", notNull: true, default: pgm.func("now()") },
  });
};

exports.down = (pgm) => {
  pgm.dropTable("notification_preferences");
};
