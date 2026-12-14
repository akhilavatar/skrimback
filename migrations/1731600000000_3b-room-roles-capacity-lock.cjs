/* eslint-disable camelcase */

/**
 * Signaling Phase 3b: host/moderator roles, room capacity, room lock.
 *
 * Extends the EXISTING `room_members` and `rooms` tables (from the
 * initial migration) rather than creating parallel ones:
 *
 *   - `room_members.role` had no CHECK constraint at all (plain free-form
 *     `text`) and nothing in this codebase currently writes to it (it's
 *     only ever read — see src/services/authorizationService.ts), so
 *     there's no existing data to reconcile. Adds a CHECK constraint
 *     limiting it to 'host' | 'moderator' | 'member' going forward. The
 *     defensive `UPDATE ... WHERE role NOT IN (...)` below is a no-op on
 *     a fresh/current database, but keeps this migration safe to run
 *     against a database that already accumulated other role strings
 *     before this constraint existed.
 *   - `rooms` gains `capacity` (nullable int — null means unlimited) and
 *     `locked` (boolean, default false).
 *
 * @param {import('node-pg-migrate').MigrationBuilder} pgm
 */
exports.up = (pgm) => {
  pgm.sql(`UPDATE room_members SET role = 'member' WHERE role NOT IN ('host', 'moderator', 'member');`);
  pgm.addConstraint("room_members", "room_members_role_check", {
    check: "role IN ('host', 'moderator', 'member')",
  });

  pgm.addColumn("rooms", {
    capacity: { type: "integer" }, // nullable = unlimited
    locked: { type: "boolean", notNull: true, default: false },
  });

  pgm.addConstraint("rooms", "rooms_capacity_positive_check", {
    check: "capacity IS NULL OR capacity > 0",
  });
};

exports.down = (pgm) => {
  pgm.dropConstraint("rooms", "rooms_capacity_positive_check");
  pgm.dropColumn("rooms", ["capacity", "locked"]);
  pgm.dropConstraint("room_members", "room_members_role_check");
};
