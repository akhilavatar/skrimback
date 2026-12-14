/* eslint-disable camelcase */

/**
 * Role-assignment gap fix: ad hoc (non-stream) call rooms had no mechanism
 * for ANY participant to ever land in `room_members` with role = 'host',
 * since `ensureRoomMembership` (src/services/authorizationService.ts)
 * always hardcoded 'member' on first join. `POST /streams` rooms are
 * unaffected — src/streamRegistry.ts's `createStream` already inserts the
 * creator's `room_members` row with role = 'host' directly, in the same
 * transaction as the room's creation, before any WebSocket join is even
 * possible for that room.
 *
 * The fix (see authorizationService.ts's updated `ensureRoomMembership`)
 * lets a joining client request 'host' via the join message's new
 * `asHost` field, but that request is NOT trusted blindly — it only takes
 * effect if this INSERT is the one that wins this partial unique index,
 * i.e. "first successful host-claim for this room, at the database level,
 * wins" (first-committer-wins, not first-message-received-wins, so it's
 * race-safe under near-simultaneous joins). Every later claim — whether
 * from a genuine race loser or a client maliciously asserting `asHost`
 * for a room that already has one — falls back to 'member' instead of
 * erroring, via a unique-violation catch in application code.
 *
 * This is additive: it does not touch or weaken `room_members_role_check`
 * (3b) or any existing authorization query. It only guarantees, at the
 * data layer, that a room can never end up with two DISTINCT users both
 * holding role = 'host' — a property `ensureRoomMembership`'s application
 * code depends on for its race-safety, and worth enforcing in the schema
 * itself rather than trusting every future call site to get the race
 * right.
 *
 * @param {import('node-pg-migrate').MigrationBuilder} pgm
 */
exports.up = (pgm) => {
  pgm.createIndex("room_members", "room_id", {
    name: "room_members_one_host_per_room_idx",
    unique: true,
    where: "role = 'host'",
  });
};

exports.down = (pgm) => {
  pgm.dropIndex("room_members", "room_id", { name: "room_members_one_host_per_room_idx" });
};
