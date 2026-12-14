/* eslint-disable camelcase */

/**
 * Real group-membership backend: `group_chats` + `group_chat_members`.
 *
 * This is a NEW, separate concept from the pre-existing `group_members`
 * table (Encryption Phase E3, `groupKeyRegistry.ts`) — that table tracks
 * per-DEVICE Sender Key distribution membership (`group_id, user_id,
 * device_id`, role always 'member', no promotion path) and is keyed by
 * whatever opaque `groupId` a client's `POST /groups/:groupId/sender-keys`
 * call happens to use (often a call's `roomId`, per Phase 10's
 * `encryptionGroupId` convention). `group_chats`/`group_chat_members`
 * below is the real, per-USER (not per-device) chat-room roster with
 * actual enforced admin/member roles — the source of truth for "who is
 * actually in this group and what's their role", used both to populate
 * ad hoc group-call `inviteIds` correctly and to resolve a message
 * sender's userId to their role for chat attribution. Confirmed by grep
 * before this migration: no other table in this repo serves this purpose.
 *
 * `group_chats.chat_id` is a caller-supplied or server-generated opaque
 * id (text, not a serial int) — matches `rooms.room_id`'s own convention
 * (initial-schema migration) so this stays consistent with every other
 * id in this codebase's Postgres schema.
 *
 * `group_chat_members.role` is a real, enforced value ('admin'/'member')
 * — unlike `group_members.role` above, this one actually gates
 * `POST .../members` / `DELETE .../members/:userId` in
 * `src/groupChatRegistry.ts`.
 *
 * @param {import('node-pg-migrate').MigrationBuilder} pgm
 */
exports.up = (pgm) => {
  pgm.createTable("group_chats", {
    chat_id: { type: "text", primaryKey: true },
    created_by: { type: "text", notNull: true },
    created_at: { type: "timestamptz", notNull: true, default: pgm.func("now()") },
  });

  pgm.createTable("group_chat_members", {
    chat_id: {
      type: "text",
      notNull: true,
      references: "group_chats",
      onDelete: "CASCADE",
    },
    user_id: { type: "text", notNull: true },
    role: { type: "text", notNull: true, default: "member" },
    joined_at: { type: "timestamptz", notNull: true, default: pgm.func("now()") },
  });
  pgm.addConstraint("group_chat_members", "group_chat_members_pkey", {
    primaryKey: ["chat_id", "user_id"],
  });
  pgm.addConstraint("group_chat_members", "group_chat_members_role_check", {
    check: "role IN ('admin', 'member')",
  });
  pgm.createIndex("group_chat_members", "user_id");
};

exports.down = (pgm) => {
  pgm.dropTable("group_chat_members");
  pgm.dropTable("group_chats");
};
