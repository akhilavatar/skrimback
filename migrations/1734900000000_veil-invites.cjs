/* eslint-disable camelcase */

/**
 * Feature: Veil invite protocol.
 *
 * Root cause: Veil's "Someone sent a Veil invitation" / Reveal / Decline /
 * Accept UI (main-app) is entirely theatrical today — there is no real
 * invite/accept protocol anywhere in this repo, and no WS message type for
 * it. Meanwhile "search @username -> Invite" was assumed by this task to
 * already instant-connect for real via a `veilChatConnection.ts`-style
 * file — no such file exists anywhere in this repo (confirmed by search
 * before writing any of this migration), the same "the file this task's
 * instructions referenced doesn't actually exist here" finding this repo
 * already hit once before for `chatRoomId.ts`/`veilChatConnection.ts` (see
 * migrations/1734100000000_conversations-message-requests.cjs's doc
 * comment). This migration is the real, from-scratch protocol: every new
 * Veil connection now goes through a real pending invite the recipient
 * must accept, whether initiated via "search @username -> Invite" or (in
 * the future) any other entry point — see src/veilInvitesRegistry.ts's and
 * src/services/veilInvitesService.ts's module doc comments for the full
 * design.
 *
 * PRIVACY BOUNDARY (why this is its own table, not folded into
 * message_requests): who is attempting to Veil-chat with whom is more
 * sensitive than an ordinary first-contact message request or a regular
 * follow/reaction — it must never be delivered through Phase 6's general
 * notification system (createNotification / GET /notifications / the
 * Signal feed), which a phone-borrower or shoulder-surfer could casually
 * see. Keeping this as a fully separate table AND a fully separate
 * delivery path (see veilInvitesService.ts's use of pushToUser directly,
 * bypassing createNotification entirely) means there is no shared code
 * path where a future change to the general notification system could
 * ever accidentally leak a Veil invite into it.
 *
 * `(sender_user_id, recipient_user_id)` is a real, ORDERED-pair unique
 * constraint — same convention as `message_requests`
 * (migration 1734100000000): re-inviting the SAME direction after a
 * decline is allowed at any time (no cooldown — a judgment call: a
 * declined Veil invite has no higher abuse potential than a declined
 * message request, which already has no cooldown either) and simply
 * resets the existing row back to 'pending' rather than erroring or
 * accumulating history (see veilInvitesService.ts's createVeilInvite).
 * Preventing a DUPLICATE PENDING invite in EITHER direction between the
 * same pair (the actual, literal requirement) is enforced at the
 * application layer (createVeilInvite checks both directions before ever
 * inserting), not by a second DB constraint — a cross-direction unique
 * index would need a normalized/sorted pair of columns to express in SQL,
 * which would fight this table's own ordered-pair design (sender/
 * recipient are meaningfully different roles here, unlike a symmetric
 * friendship/block pair); the application-layer check is simpler and
 * already how every other multi-directional pair-check in this repo works
 * (e.g. Orbit's arePairBlocked).
 *
 * No FK on either user-id column — same "no local users-table guarantee"
 * convention as every other user-keyed column in this repo
 * (conversation_members, follows, room_members, etc.).
 *
 * @param {import('node-pg-migrate').MigrationBuilder} pgm
 */
exports.up = (pgm) => {
  pgm.createTable("veil_invites", {
    id: { type: "uuid", primaryKey: true, default: pgm.func("gen_random_uuid()") },
    sender_user_id: { type: "text", notNull: true },
    recipient_user_id: { type: "text", notNull: true },
    status: { type: "text", notNull: true, default: "pending" },
    created_at: { type: "timestamptz", notNull: true, default: pgm.func("now()") },
    responded_at: { type: "timestamptz" },
  });
  pgm.addConstraint("veil_invites", "veil_invites_status_check", {
    check: "status IN ('pending', 'accepted', 'declined')",
  });
  pgm.addConstraint("veil_invites", "veil_invites_no_self_invite_check", {
    check: "sender_user_id <> recipient_user_id",
  });
  pgm.addConstraint("veil_invites", "veil_invites_pair_unique", {
    unique: ["sender_user_id", "recipient_user_id"],
  });
  pgm.createIndex("veil_invites", ["recipient_user_id", "status"]);
  pgm.createIndex("veil_invites", "sender_user_id");
};

exports.down = (pgm) => {
  pgm.dropTable("veil_invites");
};
