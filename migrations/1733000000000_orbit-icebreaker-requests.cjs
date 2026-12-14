/* eslint-disable camelcase */

/**
 * Orbit v1, Phase 2 — real per-pair icebreaker records, replacing
 * main-app's `useOrbit.ts` `sendRequest()` mock (a localStorage
 * `PendingRequest` flipped to "accepted" by a `setTimeout` +
 * `Math.random() > 0.25` coin flip — no transport, no sender identity, no
 * second device could ever see it). This table is the first place a
 * sender's identity is actually recorded, since the mock never needed one.
 *
 * CONFIRMED against main-app source (srkskrimv15-main-merged) before
 * writing this migration: `src/lib/mock/mockOrbit.ts`'s
 * `IcebreakerType = 'coffee' | 'gaming' | 'movie' | 'sayhi'` is used
 * verbatim as this table's `type` CHECK constraint — the exact preset set
 * `IcebreakerSheet.tsx` renders buttons for, not guessed.
 *
 * `status`: 'sent' (default, on create) -> 'accepted' | 'declined' via
 * src/services/orbitService.ts's `respondToRequest`. No further states —
 * this phase is presets-only (see this task's own explicit "no chat
 * transport" scope boundary); an accepted request has nothing further to
 * transition to here.
 *
 * No unique constraint on (from_user_id, to_user_id): a sender may send
 * more than one icebreaker to the same target over time (e.g. a different
 * preset after an earlier one was declined) — the harassment-by-repeated-
 * request concern this task flags is handled by a dedicated per-pair rate
 * limit bucket (src/orbitRegistry.ts's requestCreateLimiter, keyed by
 * `${fromUserId}:${toUserId}`), not by a DB-level dedup constraint.
 *
 * `id` is app-generated (node:crypto randomUUID()), same convention as
 * orbit_reports.id in the prior Orbit Phase 1 migration.
 *
 * Indexes: `(to_user_id, status)` is the hot path for both the incoming-
 * requests list and the nobody_first "has this target already messaged
 * this sender first" check in createRequest (see that function's doc
 * comment in orbitService.ts) — WHERE from_user_id = target AND
 * to_user_id = sender is covered by from_user_id below plus a filter, so a
 * plain index on from_user_id is enough there (small per-pair row counts
 * make a composite index unnecessary). `from_user_id` alone covers the
 * outgoing-requests list.
 *
 * @param {import('node-pg-migrate').MigrationBuilder} pgm
 */
exports.up = (pgm) => {
  pgm.createTable("orbit_requests", {
    id: { type: "text", primaryKey: true },
    from_user_id: { type: "text", notNull: true },
    to_user_id: { type: "text", notNull: true },
    type: { type: "text", notNull: true },
    status: { type: "text", notNull: true, default: "sent" },
    created_at: { type: "timestamptz", notNull: true, default: pgm.func("now()") },
  });
  pgm.addConstraint("orbit_requests", "orbit_requests_type_check", {
    check: "type IN ('coffee', 'gaming', 'movie', 'sayhi')",
  });
  pgm.addConstraint("orbit_requests", "orbit_requests_status_check", {
    check: "status IN ('sent', 'accepted', 'declined')",
  });
  pgm.addConstraint("orbit_requests", "orbit_requests_no_self_request_check", {
    check: "from_user_id != to_user_id",
  });
  pgm.createIndex("orbit_requests", ["to_user_id", "status"]);
  pgm.createIndex("orbit_requests", "from_user_id");
};

exports.down = (pgm) => {
  pgm.dropTable("orbit_requests");
};
