/* eslint-disable camelcase */

/**
 * Conversation list + message-request backend.
 *
 * Root cause: main-app's Connect screen fakes its entire chat list with
 * hardcoded MOCK_CHATS — nothing server-side tracks WHICH conversations a
 * user is actually part of, or when one was last active, so the client has
 * no real list to render. Real 1:1/group chat CONTENT already rides the
 * existing WS relay (live-chat-message, message-recall, etc., src/server.ts)
 * — this migration adds the missing INDEX of who's in which conversation,
 * not a second messaging transport.
 *
 * E2E TRUST BOUNDARY (read before touching this table): this server never
 * sees 1:1 chat plaintext — every 1:1 message is an opaque Double Ratchet
 * `envelope` relayed byte-for-byte (see messageSchemas.ts's
 * liveChatMessageSchema doc comment). `conversations.last_message_preview`
 * MUST stay NULL for every 1:1 (is_group = false) row, permanently — the
 * client already renders its own local last-message preview for 1:1 chats
 * (it has the plaintext; this server never does) the same way it already
 * renders the messages themselves. Populating this column for a 1:1
 * conversation from anything server-side would mean this server had
 * decrypted something it structurally cannot decrypt, which would be a bug,
 * not a feature. Group chat's plaintext boundary is different (group
 * Sender Keys aren't wired into main-app's chat screen yet — see
 * liveChatMessageSchema's own doc comment) — a short preview for a GROUP
 * conversation is therefore permitted, but is not populated by this
 * migration or by conversationsRegistry.ts; wiring the existing WS
 * chat-message handlers (handleLiveChatMessage et al., src/server.ts) to
 * actually write `last_message_at`/`last_message_preview` on send is
 * explicitly OUT OF SCOPE for this task (REST layer only — see
 * src/conversationsRegistry.ts's module doc comment for the exact,
 * flagged consequence: `last_message_at` only reflects
 * conversation-creation time until a follow-up task wires that in).
 *
 * SCOPE NOTE, flagged rather than silently resolved: this repo already has
 * a real, admin/member-role-governed group backend (`group_chats`/
 * `group_chat_members`, migration 1732400000000) whose `chat_id` doubles as
 * the WS room id a group call/chat connects through (confirmed in
 * groupChatService.ts's module doc comment: "chat_id === roomId ===
 * groupId with no transformation anywhere in the chain"). This migration's
 * `conversations`/`conversation_members` is a DELIBERATELY SEPARATE,
 * lighter-weight concept — a flat participant list with no admin/member
 * role distinction, existing purely to power an inbox list (who's in this
 * conversation, when was it last active, have I read it) — not a
 * replacement for group_chats' role-governed membership, and its group-id
 * scheme (`gconv-...`, see conversationsService.ts) is deliberately
 * DIFFERENT from group_chats' `group-...` scheme so the two are never
 * confused with each other or with a call roomId. This mirrors this
 * repo's own existing precedent of two intentionally-adjacent-but-distinct
 * tables for related concepts (`group_members`, E3 Sender Key
 * distribution, vs. `group_chat_members`, admin-governed chat membership —
 * see group_chats' own migration doc comment). If main-app's real "New
 * Chat -> group" flow should instead create a role-governed group_chats
 * entry, that is a follow-up product decision, not assumed here.
 *
 * `conversation_id` for a 1:1 conversation is DETERMINISTIC — a sorted
 * pair of the two participants' Cognito subs (`dm-{sorted[0]}:{sorted[1]}`,
 * computed in conversationsService.ts, not this migration) — so "does a
 * 1:1 conversation between these two users already exist" is a single
 * primary-key lookup, and idempotent creation is a plain `INSERT ... ON
 * CONFLICT (conversation_id) DO NOTHING`, no separate uniqueness query
 * needed. (This task's own instructions referenced a `chatRoomId.ts`
 * pair-room scheme as the precedent to match; no such file exists
 * anywhere in this repo, confirmed by search — this is an independently
 * designed but equivalent deterministic-pair-id scheme, not a port of a
 * real file.) A GROUP conversation's id is server-generated instead (no
 * natural deterministic key for an arbitrary N-person group).
 *
 * `conversation_members` has NO foreign key on `user_id` — same reasoning
 * userProfileService.ts's `follows` table already established: requiring a
 * `users` profile row to exist first would incorrectly block starting a
 * conversation with someone who hasn't saved a profile yet (a `users` row
 * is only ever created lazily on that user's own first `PATCH /users/me`).
 * `conversation_id` DOES have a real FK to `conversations` (internal
 * referential integrity within this feature's own two tables), with
 * `ON DELETE CASCADE` — deleting a conversation (no delete route exists
 * yet, but the constraint is correct in case one is added later) cleans up
 * its membership rows.
 *
 * `message_requests` mirrors worldsService.ts's `world_join_requests`
 * pending/approve/deny shape (status enum, upsert-back-to-pending on
 * re-request). Unique on `(requester_id, recipient_id)` as an ORDERED
 * pair, not a symmetric pair — A requesting B and B requesting A are two
 * independent rows (e.g. B may simply reply with their own request rather
 * than accepting A's), matching how this table is actually queried
 * (`GET /message-requests` looks up rows where the CALLER is the
 * recipient, direction-sensitive). No FK to `conversations` — a request
 * doesn't durably reference the conversation it eventually produces
 * (recomputed deterministically from the same two ids on accept).
 *
 * @param {import('node-pg-migrate').MigrationBuilder} pgm
 */
exports.up = (pgm) => {
  pgm.createTable("conversations", {
    conversation_id: { type: "text", primaryKey: true },
    is_group: { type: "boolean", notNull: true, default: false },
    name: { type: "text" },
    created_at: { type: "timestamptz", notNull: true, default: pgm.func("now()") },
    last_message_at: { type: "timestamptz", notNull: true, default: pgm.func("now()") },
    last_message_preview: { type: "text" },
  });

  pgm.createTable("conversation_members", {
    conversation_id: {
      type: "text",
      notNull: true,
      references: "conversations",
      referencesConstraintName: "conversation_members_conversation_fk",
      onDelete: "CASCADE",
    },
    user_id: { type: "text", notNull: true },
    joined_at: { type: "timestamptz", notNull: true, default: pgm.func("now()") },
    last_read_at: { type: "timestamptz" },
  });
  pgm.addConstraint("conversation_members", "conversation_members_pkey", {
    primaryKey: ["conversation_id", "user_id"],
  });
  pgm.createIndex("conversation_members", "user_id");

  pgm.createTable("message_requests", {
    id: { type: "uuid", primaryKey: true, default: pgm.func("gen_random_uuid()") },
    requester_id: { type: "text", notNull: true },
    recipient_id: { type: "text", notNull: true },
    status: { type: "text", notNull: true, default: "pending" },
    created_at: { type: "timestamptz", notNull: true, default: pgm.func("now()") },
    responded_at: { type: "timestamptz" },
  });
  pgm.addConstraint("message_requests", "message_requests_status_check", {
    check: "status IN ('pending', 'accepted', 'declined')",
  });
  pgm.addConstraint("message_requests", "message_requests_no_self_request_check", {
    check: "requester_id <> recipient_id",
  });
  pgm.addConstraint("message_requests", "message_requests_pair_unique", {
    unique: ["requester_id", "recipient_id"],
  });
  pgm.createIndex("message_requests", ["recipient_id", "status"]);
};

exports.down = (pgm) => {
  pgm.dropTable("message_requests");
  pgm.dropTable("conversation_members");
  pgm.dropTable("conversations");
};
