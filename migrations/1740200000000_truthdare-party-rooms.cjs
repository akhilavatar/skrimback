/* eslint-disable camelcase */
/**
 * Truth or Dare party rooms: 2–8 friends spin the bottle online, joined by
 * a 6-letter code / invite link. The server runs the game (spins, prompts,
 * timers, votes): `state` holds the game, the recent event log and the
 * seat order. One row per room + one per player.
 */
exports.up = (pgm) => {
  pgm.createTable("truthdare_party_rooms", {
    id: { type: "text", primaryKey: true },
    code: { type: "text", notNull: true, unique: true },
    host_id: { type: "text", notNull: true },
    status: { type: "text", notNull: true, default: "lobby" },
    state: { type: "jsonb" },
    version: { type: "integer", notNull: true, default: 0 },
    created_at: { type: "timestamptz", notNull: true, default: pgm.func("now()") },
    updated_at: { type: "timestamptz", notNull: true, default: pgm.func("now()") },
  });
  pgm.addConstraint("truthdare_party_rooms", "truthdare_party_rooms_status_check", { check: "status IN ('lobby','playing','ended')" });
  pgm.createTable("truthdare_party_players", {
    room_id: { type: "text", notNull: true, references: "truthdare_party_rooms", onDelete: "CASCADE" },
    user_id: { type: "text", notNull: true },
    seat: { type: "integer", notNull: true },
    name: { type: "text", notNull: true },
    left_at: { type: "timestamptz" },
    joined_at: { type: "timestamptz", notNull: true, default: pgm.func("now()") },
  });
  pgm.addConstraint("truthdare_party_players", "truthdare_party_players_pkey", { primaryKey: ["room_id", "user_id"] });
  pgm.addConstraint("truthdare_party_players", "truthdare_party_players_seat_unique", { unique: ["room_id", "seat"] });
  pgm.createIndex("truthdare_party_players", "user_id");
};

exports.down = (pgm) => {
  pgm.dropTable("truthdare_party_players");
  pgm.dropTable("truthdare_party_rooms");
};
