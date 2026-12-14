/* eslint-disable camelcase */

/**
 * Signaling Phase 6 (performance pass): adds the indexes actually needed
 * by query patterns already established in prior phases, found by
 * reviewing WHERE/ORDER BY clauses in the repository/service code
 * against the existing migrations — not speculative indexing.
 *
 * `rooms` had NO index beyond its `room_id` primary key until now, despite
 * Signaling Phase 4's discovery queries (`src/streamRegistry.ts`'s
 * `listStreams`/`listTrendingStreams`) filtering on `status`, `created_by`,
 * and `category`, and sorting by `created_at` on every single call —
 * every `GET /streams` request was doing a full sequential scan of the
 * `rooms` table. Specifically:
 *   - `(status, created_at DESC)`: the highest-value index here — `status
 *     = 'live'` (or another single value) is an unconditional equality
 *     filter in every discovery call, and `created_at DESC` is the
 *     unconditional sort order, so this composite index serves the most
 *     common query shape directly regardless of the OR-across-columns
 *     visibility check also present (which no single composite B-tree
 *     index can fully resolve — Postgres still has to filter that part
 *     in the executor either way; that's a query-shape reality, not
 *     something addressed by adding an index, per this phase's own scope
 *     of "add missing indexes," not "rewrite queries").
 *   - `created_by`: used both in the visibility OR-check
 *     (`created_by = $1`) and would serve a future "my streams" listing.
 *   - `category`: used as an optional equality filter when the caller
 *     supplies one.
 *
 * Every other table's actually-queried WHERE/JOIN columns were reviewed
 * too (device_id/user_id lookups against public_keys/prekey_bundles/
 * devices/room_members/stream_hosts/group_members — all already covered
 * by an existing composite primary key or index from earlier phases) and
 * found already adequately indexed; see this repo's README "Signaling
 * Phase 6" section for the one remaining, deliberately-NOT-indexed
 * candidate (`call_invites`'s three-column lookup) and why.
 *
 * @param {import('node-pg-migrate').MigrationBuilder} pgm
 */
exports.up = (pgm) => {
  pgm.createIndex("rooms", ["status", "created_at"], { name: "rooms_status_created_at_idx" });
  pgm.createIndex("rooms", "created_by");
  pgm.createIndex("rooms", "category");
};

exports.down = (pgm) => {
  pgm.dropIndex("rooms", "category");
  pgm.dropIndex("rooms", "created_by");
  pgm.dropIndex("rooms", ["status", "created_at"], { name: "rooms_status_created_at_idx" });
};
