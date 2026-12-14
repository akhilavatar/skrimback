/* eslint-disable camelcase */
/**
 * Quiz Battle party rooms: 2–8 friends play a quiz night online, joined by
 * a 6-letter code / invite link. The server runs the game (question picks,
 * timer, reveals): `state` holds the game, the recent event log and the
 * seat order. One row per room + one per player.
 */
exports.up = (pgm) => {
  pgm.createTable("quiz_party_rooms", {
    id: { type: "text", primaryKey: true },
    code: { type: "text", notNull: true, unique: true },
    host_id: { type: "text", notNull: true },
    status: { type: "text", notNull: true, default: "lobby" },
    state: { type: "jsonb" },
    version: { type: "integer", notNull: true, default: 0 },
    created_at: { type: "timestamptz", notNull: true, default: pgm.func("now()") },
    updated_at: { type: "timestamptz", notNull: true, default: pgm.func("now()") },
  });
  pgm.addConstraint("quiz_party_rooms", "quiz_party_rooms_status_check", { check: "status IN ('lobby','playing','ended')" });
  pgm.createTable("quiz_party_players", {
    room_id: { type: "text", notNull: true, references: "quiz_party_rooms", onDelete: "CASCADE" },
    user_id: { type: "text", notNull: true },
    seat: { type: "integer", notNull: true },
    name: { type: "text", notNull: true },
    left_at: { type: "timestamptz" },
    joined_at: { type: "timestamptz", notNull: true, default: pgm.func("now()") },
  });
  pgm.addConstraint("quiz_party_players", "quiz_party_players_pkey", { primaryKey: ["room_id", "user_id"] });
  pgm.addConstraint("quiz_party_players", "quiz_party_players_seat_unique", { unique: ["room_id", "seat"] });
  pgm.createIndex("quiz_party_players", "user_id");
};

exports.down = (pgm) => {
  pgm.dropTable("quiz_party_players");
  pgm.dropTable("quiz_party_rooms");
};
