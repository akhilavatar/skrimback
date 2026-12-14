/* eslint-disable camelcase */

/**
 * Fix: Private Account approval-gating (follow requests).
 *
 * Phase 10A's Real Privacy & Safety backend (migration
 * 1735000000000_privacy-blocks-mutes-restrictions.cjs) shipped Private
 * Account as the simpler "hides content from non-followers, no approval
 * step" model — confirmed by reading userProfileRegistry.ts's POST
 * /follows/:userId before writing this migration: it called createFollow
 * directly regardless of the target's `is_private`, so following a private
 * account was, and still is until this fix lands, instantly effective, not
 * gated on approval.
 *
 * This migration adds the missing approval step, bringing Private Account
 * in line with this app's OWN established patterns for "first contact
 * needs the other side's consent" elsewhere in this same schema —
 * `world_join_requests` (Worlds' private-world join flow,
 * 1732500000000_worlds-membership.cjs) and `message_requests`
 * (Conversations' first-contact gate, 1734100000000_conversations-message-
 * requests.cjs). `follow_requests` mirrors both of those almost exactly:
 * same pending/approved-or-declined status enum shape, same ORDERED-pair
 * unique constraint (A requesting to follow B and B requesting to follow A
 * are two independent rows — this table is always queried direction-
 * sensitively, "requests where I am the TARGET"), same upsert-back-to-
 * pending-on-re-request-after-denial convention (see
 * userProfileService.ts's followOrRequestFollow).
 *
 * No FK to `users` on either `requester_id`/`target_id` — same convention
 * as `follows`/`message_requests`/every other user-keyed column in this
 * repo (no guarantee a `users` row exists yet; see userProfileService.ts's
 * module doc comment for why `follows` itself has no FK).
 *
 * Status is 'pending'/'approved'/'denied' (not 'accepted'/'declined' like
 * `message_requests`) — deliberate wording choice matching this app's own
 * "Follow Requests" UI language (Instagram-style: a request is
 * approved/denied, a message request is accepted/declined) rather than
 * blindly copying message_requests' exact enum values.
 *
 * @param {import('node-pg-migrate').MigrationBuilder} pgm
 */
exports.up = (pgm) => {
  pgm.createTable("follow_requests", {
    id: { type: "uuid", primaryKey: true, default: pgm.func("gen_random_uuid()") },
    requester_id: { type: "text", notNull: true },
    target_id: { type: "text", notNull: true },
    status: { type: "text", notNull: true, default: "pending" },
    created_at: { type: "timestamptz", notNull: true, default: pgm.func("now()") },
    responded_at: { type: "timestamptz" },
  });

  pgm.addConstraint("follow_requests", "follow_requests_status_check", {
    check: "status IN ('pending', 'approved', 'denied')",
  });
  pgm.addConstraint("follow_requests", "follow_requests_no_self_request_check", {
    check: "requester_id <> target_id",
  });
  // Ordered-pair unique constraint — prevents a duplicate PENDING request
  // building up between the same (requester, target) direction; combined
  // with the upsert-back-to-pending-on-denial logic in
  // userProfileService.ts, this is what makes request creation idempotent
  // rather than accumulating a new row per attempt.
  pgm.addConstraint("follow_requests", "follow_requests_pair_unique", {
    unique: ["requester_id", "target_id"],
  });

  // Hot path: "pending requests where I am the target" (GET
  // /follow-requests/pending) — same (recipient/target, status) index
  // shape as message_requests'.
  pgm.createIndex("follow_requests", ["target_id", "status"]);
};

exports.down = (pgm) => {
  pgm.dropTable("follow_requests");
};
