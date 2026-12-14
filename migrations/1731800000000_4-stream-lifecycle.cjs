/* eslint-disable camelcase */

/**
 * Signaling Phase 4: stream lifecycle, discovery, permissions, chat/reactions.
 *
 * Extends the EXISTING `rooms` table rather than creating a parallel
 * "streams" table — a live stream IS a room, with `room_type` set to one
 * of 'public_stream' / 'private_stream' / 'community_stream' (following
 * the same convention `room_type` already uses for call rooms; like the
 * initial migration's `room_type` column, no CHECK constraint is added
 * for these values — that column has never been constrained, and adding
 * one now would risk rejecting call-room types this migration has no
 * visibility into).
 *
 * Two new tables, both room-scoped (FK -> rooms, CASCADE):
 *   - `stream_hosts`: multi-host management with invite/accept semantics
 *     ('primary_host' | 'co_host', `invited_at`/`accepted_at`) — kept
 *     SEPARATE from `room_members.role` ('host'|'moderator'|'member',
 *     Phase 3b), because that role model has no invite/accept flow and is
 *     about call-moderation permissions, not "who is a broadcaster on
 *     this specific stream." A stream's primary_host/co_hosts are
 *     expected to ALSO be host/moderator room_members rows (so Phase 3b's
 *     existing lock/mute/remove authorization still works for them) —
 *     this migration doesn't enforce that overlap at the DB level, it's
 *     an application-level convention (see streamRegistry.ts).
 *   - `stream_chat_settings`: one row per stream room, `slow_mode_seconds`
 *     and `pinned_message_id` (a client-generated chat message id — see
 *     server.ts's "pin-message" handler; NOT a FK to anything, since chat
 *     messages themselves aren't persisted anywhere in this schema, only
 *     relayed).
 *
 * @param {import('node-pg-migrate').MigrationBuilder} pgm
 */
exports.up = (pgm) => {
  pgm.addColumn("rooms", {
    status: { type: "text", notNull: true, default: "scheduled" },
    scheduled_at: { type: "timestamptz" },
    started_at: { type: "timestamptz" },
    ended_at: { type: "timestamptz" },
    category: { type: "text" },
    visibility: { type: "text", notNull: true, default: "public" },
    min_age: { type: "integer" },
  });

  pgm.addConstraint("rooms", "rooms_status_check", {
    check: "status IN ('scheduled', 'live', 'paused', 'ended')",
  });
  pgm.addConstraint("rooms", "rooms_visibility_check", {
    check: "visibility IN ('public', 'followers_only', 'subscribers', 'private_invite', 'community')",
  });
  pgm.addConstraint("rooms", "rooms_min_age_positive_check", {
    check: "min_age IS NULL OR min_age >= 0",
  });

  pgm.createTable("stream_hosts", {
    room_id: {
      type: "text",
      notNull: true,
      references: "rooms",
      onDelete: "CASCADE",
    },
    user_id: { type: "text", notNull: true },
    role: { type: "text", notNull: true, check: "role IN ('primary_host', 'co_host')" },
    invited_at: { type: "timestamptz", notNull: true, default: pgm.func("now()") },
    accepted_at: { type: "timestamptz" },
  });
  pgm.addConstraint("stream_hosts", "stream_hosts_pkey", {
    primaryKey: ["room_id", "user_id"],
  });
  pgm.createIndex("stream_hosts", "user_id");

  pgm.createTable("stream_chat_settings", {
    room_id: {
      type: "text",
      primaryKey: true,
      references: "rooms",
      onDelete: "CASCADE",
    },
    slow_mode_seconds: { type: "integer", notNull: true, default: 0 },
    pinned_message_id: { type: "text" },
  });
  pgm.addConstraint("stream_chat_settings", "stream_chat_settings_slow_mode_check", {
    check: "slow_mode_seconds >= 0",
  });
};

exports.down = (pgm) => {
  pgm.dropTable("stream_chat_settings");
  pgm.dropTable("stream_hosts");

  pgm.dropConstraint("rooms", "rooms_min_age_positive_check");
  pgm.dropConstraint("rooms", "rooms_visibility_check");
  pgm.dropConstraint("rooms", "rooms_status_check");
  pgm.dropColumn("rooms", ["status", "scheduled_at", "started_at", "ended_at", "category", "visibility", "min_age"]);
};
