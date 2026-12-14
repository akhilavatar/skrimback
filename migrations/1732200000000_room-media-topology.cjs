/* eslint-disable camelcase */

/**
 * Fix: SFU/mesh topology drift (P2.4b, room-authorization/SFU verification
 * pass 2, 2026-07-15). `src/media/mediaServerAdapter.ts`'s
 * `selectMediaServerAdapter` used to decide mesh-vs-SFU purely from the
 * room's CURRENT live participant count on every join, with no persisted
 * record of a room having already crossed to SFU — so a room that crossed
 * over and later shrank back under the threshold could hand a NEW joiner a
 * 'mesh' plan while existing members were still SFU-committed (a genuine,
 * live-reproducible topology split within one room).
 *
 * `rooms.media_topology` persists that decision: written exactly once, the
 * moment a room first crosses to SFU (`src/services/authorizationService.ts`'s
 * `setRoomMediaTopology`, called from `server.ts`'s `handleJoin`), and never
 * overwritten after — a room that's ever been 'sfu' stays 'sfu' for its
 * lifetime, matching the module doc comment's existing "never downgrades"
 * claim, now actually backed by persisted state instead of relying solely on
 * "handleJoin doesn't re-evaluate on leave." `NULL` (the default for every
 * existing/new room) means "no decision persisted yet" — `selectMediaServerAdapter`
 * falls back to its original participant-count logic in that case, so mesh
 * rooms are entirely unaffected by this migration.
 *
 * @param {import('node-pg-migrate').MigrationBuilder} pgm
 */
exports.up = (pgm) => {
  pgm.addColumn("rooms", {
    media_topology: { type: "text" }, // nullable = no persisted decision yet
  });

  pgm.addConstraint("rooms", "rooms_media_topology_check", {
    check: "media_topology IS NULL OR media_topology IN ('mesh', 'sfu')",
  });
};

exports.down = (pgm) => {
  pgm.dropConstraint("rooms", "rooms_media_topology_check");
  pgm.dropColumn("rooms", ["media_topology"]);
};
