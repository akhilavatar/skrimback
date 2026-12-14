/* eslint-disable camelcase */

/**
 * Phase 14 — Worlds v1 membership & roles backend.
 *
 * Three new tables, all new concepts — confirmed by grep before writing
 * this migration that nothing in this repo's existing schema (`rooms`/
 * `room_members`/`group_chats`/`group_chat_members`) already covers
 * "worlds" (main-app's community/world feature, `CommunityCreateFlow.tsx`/
 * `useWorldMembership.ts`) — this is a standalone concept, not an
 * extension of the call/stream `rooms` table the way streamRegistry.ts
 * extends it for live streams.
 *
 * `worlds.world_id` is a caller-supplied or server-generated opaque id
 * (text, not serial), matching `rooms.room_id`/`group_chats.chat_id`'s
 * existing convention.
 *
 * `world_members.role` is a REAL, enforced 4-value role
 * ('owner'/'admin'/'moderator'/'member') — confirmed against main-app
 * source before choosing this: only two roles are actually reachable in
 * the current UI (creator/admin, and everyone else/member) — 'moderator'
 * and the explorer/pioneer/legend membership-tier concept
 * (`useWorldMembership.ts`'s `level` state) are dead code, never assigned
 * anywhere server-side. This migration still creates the fuller
 * owner/admin/moderator/member enum (this task's own explicit
 * requirement, "a reasonable default per the scoping report") so
 * promote/demote has real headroom, even though only owner/member are
 * populated by today's endpoints.
 *
 * `world_join_requests` has NO synthetic id column, deliberately —
 * confirmed against main-app's real `approveJoinRequest`/
 * `denyJoinRequest` calls (`useWorldMembership.ts`), which pass
 * `(worldId, requesterId)`, never a separate request id. Composite PK
 * `(world_id, requester_user_id)` matches that wire contract exactly and
 * doubles as natural request de-duplication: re-requesting after a denial
 * upserts the same row back to 'pending' rather than accumulating
 * history.
 *
 * @param {import('node-pg-migrate').MigrationBuilder} pgm
 */
exports.up = (pgm) => {
  pgm.createTable("worlds", {
    world_id: { type: "text", primaryKey: true },
    name: { type: "text", notNull: true },
    description: { type: "text" },
    category: { type: "text" },
    atmosphere_id: { type: "text" },
    cover_url: { type: "text" },
    is_private: { type: "boolean", notNull: true, default: false },
    is_paid: { type: "boolean", notNull: true, default: false },
    price_paise: { type: "integer" },
    owner_user_id: { type: "text", notNull: true },
    member_rules: { type: "text[]", notNull: true, default: pgm.func("'{}'::text[]") },
    admin_rules: { type: "text[]", notNull: true, default: pgm.func("'{}'::text[]") },
    channel_mode: { type: "text", notNull: true, default: "open" },
    created_at: { type: "timestamptz", notNull: true, default: pgm.func("now()") },
  });
  pgm.addConstraint("worlds", "worlds_channel_mode_check", {
    check: "channel_mode IN ('open', 'announcement')",
  });
  pgm.addConstraint("worlds", "worlds_price_paise_check", {
    check: "price_paise IS NULL OR price_paise >= 0",
  });

  pgm.createTable("world_members", {
    world_id: {
      type: "text",
      notNull: true,
      references: "worlds",
      onDelete: "CASCADE",
    },
    user_id: { type: "text", notNull: true },
    role: { type: "text", notNull: true, default: "member" },
    joined_at: { type: "timestamptz", notNull: true, default: pgm.func("now()") },
  });
  pgm.addConstraint("world_members", "world_members_pkey", {
    primaryKey: ["world_id", "user_id"],
  });
  pgm.addConstraint("world_members", "world_members_role_check", {
    check: "role IN ('owner', 'admin', 'moderator', 'member')",
  });
  pgm.createIndex("world_members", "user_id");

  pgm.createTable("world_join_requests", {
    world_id: {
      type: "text",
      notNull: true,
      references: "worlds",
      onDelete: "CASCADE",
    },
    requester_user_id: { type: "text", notNull: true },
    requested_at: { type: "timestamptz", notNull: true, default: pgm.func("now()") },
    status: { type: "text", notNull: true, default: "pending" },
  });
  pgm.addConstraint("world_join_requests", "world_join_requests_pkey", {
    primaryKey: ["world_id", "requester_user_id"],
  });
  pgm.addConstraint("world_join_requests", "world_join_requests_status_check", {
    check: "status IN ('pending', 'approved', 'denied')",
  });
};

exports.down = (pgm) => {
  pgm.dropTable("world_join_requests");
  pgm.dropTable("world_members");
  pgm.dropTable("worlds");
};
