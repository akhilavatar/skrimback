/* eslint-disable camelcase */

/**
 * Phase 0a — Notifications backend.
 *
 * Confirmed during the interaction-layer scoping pass (not re-verified
 * here): main-app's `Signal` type (the notification item shown in the
 * Signal tab) has no recipient field anywhere, and there is no
 * server-side route for it at all today — every "notification" currently
 * on screen is bundled mock data. This blocks the later reaction/comment/
 * reshare/send-to-chat phases, none of which have anywhere real to write
 * a notification when they fire. This is a genuinely new, self-contained
 * build, not a fix to an existing wire contract.
 *
 * `id` is a real `uuid` primary key, DB-generated via Postgres's native
 * `gen_random_uuid()` (built in since PG13, this repo runs postgres:16,
 * no pgcrypto/uuid-ossp extension needed — same function already used by
 * migration 1733100000000_orbit-public-id.cjs's backfill). Unlike this
 * repo's app-generated-id tables (orbit_requests, orbit_reports —
 * `node:crypto` `randomUUID()` in application code), there is no reason
 * here for the ID to be known before the INSERT executes, so a DB default
 * is the simpler choice.
 *
 * `recipient_user_id` (who the notification is FOR) and `actor_user_id`
 * (who caused it, nullable — a system-generated notification, e.g. a
 * payment or moderation action, has no human actor) are both plain `text`
 * with no foreign key — this repo has no local `users` table, identity is
 * Cognito `sub` only, matching the plain-text-no-FK convention
 * `world_wiki_pages.last_edited_by` (and every other user-keyed column in
 * this repo) already uses.
 *
 * `type` is a deliberately open `text` column, NOT a CHECK-constrained
 * enum — later phases (reactions, comments, reshare, content-share, plus
 * already-existing flows like world-join-approval) will each introduce
 * their own `type` values over time, and an open column means none of
 * them need a migration of their own just to add a new value. `content_type`/
 * `content_id` are a generic discriminator + id pair for whatever the
 * notification points at (e.g. `pulse_post`/`spark`/`vibe`/`world`), both
 * nullable since not every notification necessarily points at a specific
 * piece of content. `metadata` is a small free-form jsonb payload (e.g. a
 * preview snippet of the comment that triggered it) so the list endpoint
 * never needs to join back to content tables that may not exist yet, or
 * may have since been deleted.
 *
 * `read_at` is nullable — null means unread; this is the entire read-state
 * model, no separate boolean.
 *
 * No real-time WS push in this phase (explicitly deferred, a separate,
 * later scoping item — same posture as Orbit's free-text chat being
 * deferred rather than casually bolted on) — this table is read via
 * poll-based GET only.
 *
 * @param {import('node-pg-migrate').MigrationBuilder} pgm
 */
exports.up = (pgm) => {
  pgm.createTable("notifications", {
    id: { type: "uuid", primaryKey: true, default: pgm.func("gen_random_uuid()") },
    recipient_user_id: { type: "text", notNull: true },
    actor_user_id: { type: "text" },
    type: { type: "text", notNull: true },
    content_type: { type: "text" },
    content_id: { type: "text" },
    metadata: { type: "jsonb", notNull: true, default: "{}" },
    read_at: { type: "timestamptz" },
    created_at: { type: "timestamptz", notNull: true, default: pgm.func("now()") },
  });

  pgm.createIndex("notifications", ["recipient_user_id", "created_at"], {
    name: "notifications_recipient_created_at_idx",
  });
  pgm.createIndex("notifications", "recipient_user_id", {
    where: "read_at IS NULL",
    name: "notifications_recipient_unread_idx",
  });
};

exports.down = (pgm) => {
  pgm.dropTable("notifications");
};
