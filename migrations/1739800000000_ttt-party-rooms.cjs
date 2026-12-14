/* eslint-disable camelcase */
/**
 * Tic Tac Toe party rooms (2 friends): 2–4 friends play online together, joined by
 * a 6-letter code / invite link. The server runs the game (dice included):
 * `state` holds the game (with its secret dice seed), the recent event log
 * and the seat order. One row per room + one per player.
 */
exports.up = (pgm) => {
  pgm.createTable("ttt_party_rooms", {
    id: { type: "text", primaryKey: true },
    code: { type: "text", notNull: true, unique: true },
    host_id: { type: "text", notNull: true },
    status: { type: "text", notNull: true, default: "lobby" },
    state: { type: "jsonb" },
    version: { type: "integer", notNull: true, default: 0 },
    created_at: { type: "timestamptz", notNull: true, default: pgm.func("now()") },
    updated_at: { type: "timestamptz", notNull: true, default: pgm.func("now()") },
  });
  pgm.addConstraint("ttt_party_rooms", "ttt_party_rooms_status_check", { check: "status IN ('lobby','playing','ended')" });
  pgm.createTable("ttt_party_players", {
    room_id: { type: "text", notNull: true, references: "ttt_party_rooms", onDelete: "CASCADE" },
    user_id: { type: "text", notNull: true },
    seat: { type: "integer", notNull: true },
    name: { type: "text", notNull: true },
    left_at: { type: "timestamptz" },
    joined_at: { type: "timestamptz", notNull: true, default: pgm.func("now()") },
  });
  pgm.addConstraint("ttt_party_players", "ttt_party_players_pkey", { primaryKey: ["room_id", "user_id"] });
  pgm.addConstraint("ttt_party_players", "ttt_party_players_seat_unique", { unique: ["room_id", "seat"] });
  pgm.createIndex("ttt_party_players", "user_id");
};

exports.down = (pgm) => {
  pgm.dropTable("ttt_party_players");
  pgm.dropTable("ttt_party_rooms");
};
