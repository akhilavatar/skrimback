/* eslint-disable camelcase */
/**
 * Bluff Quiz party rooms: 2–8 friends write fake answers and spot the truth online, joined by
 * a 6-letter code / invite link. The server runs the game (puzzle picks,
 * timer, checking words): `state` holds the game, the recent event log and the
 * seat order. One row per room + one per player.
 */
exports.up = (pgm) => {
  pgm.createTable("bluff_party_rooms", {
    id: { type: "text", primaryKey: true },
    code: { type: "text", notNull: true, unique: true },
    host_id: { type: "text", notNull: true },
    status: { type: "text", notNull: true, default: "lobby" },
    state: { type: "jsonb" },
    version: { type: "integer", notNull: true, default: 0 },
    created_at: { type: "timestamptz", notNull: true, default: pgm.func("now()") },
    updated_at: { type: "timestamptz", notNull: true, default: pgm.func("now()") },
  });
  pgm.addConstraint("bluff_party_rooms", "bluff_party_rooms_status_check", { check: "status IN ('lobby','playing','ended')" });
  pgm.createTable("bluff_party_players", {
    room_id: { type: "text", notNull: true, references: "bluff_party_rooms", onDelete: "CASCADE" },
    user_id: { type: "text", notNull: true },
    seat: { type: "integer", notNull: true },
    name: { type: "text", notNull: true },
    left_at: { type: "timestamptz" },
    joined_at: { type: "timestamptz", notNull: true, default: pgm.func("now()") },
  });
  pgm.addConstraint("bluff_party_players", "bluff_party_players_pkey", { primaryKey: ["room_id", "user_id"] });
  pgm.addConstraint("bluff_party_players", "bluff_party_players_seat_unique", { unique: ["room_id", "seat"] });
  pgm.createIndex("bluff_party_players", "user_id");
};

exports.down = (pgm) => {
  pgm.dropTable("bluff_party_players");
  pgm.dropTable("bluff_party_rooms");
};
