/* eslint-disable camelcase */
/**
 * Vanik with friends: 2 to 4 people play one trading game, joined by a
 * 6-letter code or an invite card in a chat. The server runs the game:
 * `state` holds it (with its secret season seed), the seat order and the
 * turn timer. One row per room, one per player, and a friends rating per
 * person (no coins are paid for games with friends).
 */
exports.up = (pgm) => {
  pgm.createTable("vanik_party_rooms", {
    id: { type: "text", primaryKey: true },
    code: { type: "text", notNull: true, unique: true },
    host_id: { type: "text", notNull: true },
    status: { type: "text", notNull: true, default: "lobby" },
    region: { type: "integer", notNull: true, default: 1 },
    map_no: { type: "integer", notNull: true, default: 1 },
    state: { type: "jsonb" },
    version: { type: "integer", notNull: true, default: 0 },
    created_at: { type: "timestamptz", notNull: true, default: pgm.func("now()") },
    updated_at: { type: "timestamptz", notNull: true, default: pgm.func("now()") },
  });
  pgm.addConstraint("vanik_party_rooms", "vanik_party_rooms_status_check", { check: "status IN ('lobby','playing','ended')" });
  pgm.createTable("vanik_party_players", {
    room_id: { type: "text", notNull: true, references: "vanik_party_rooms", onDelete: "CASCADE" },
    user_id: { type: "text", notNull: true },
    seat: { type: "integer", notNull: true },
    name: { type: "text", notNull: true },
    left_at: { type: "timestamptz" },
    joined_at: { type: "timestamptz", notNull: true, default: pgm.func("now()") },
  });
  pgm.addConstraint("vanik_party_players", "vanik_party_players_pkey", { primaryKey: ["room_id", "user_id"] });
  pgm.addConstraint("vanik_party_players", "vanik_party_players_seat_unique", { unique: ["room_id", "seat"] });
  pgm.createIndex("vanik_party_players", "user_id");
  pgm.createTable("vanik_ratings", {
    user_id: { type: "text", primaryKey: true },
    rating: { type: "integer", notNull: true, default: 1200 },
    games: { type: "integer", notNull: true, default: 0 },
    wins: { type: "integer", notNull: true, default: 0 },
    updated_at: { type: "timestamptz", notNull: true, default: pgm.func("now()") },
  });
};

exports.down = (pgm) => {
  pgm.dropTable("vanik_ratings");
  pgm.dropTable("vanik_party_players");
  pgm.dropTable("vanik_party_rooms");
};
