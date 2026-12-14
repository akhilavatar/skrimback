/* eslint-disable camelcase */
/**
 * A half-played level saved on the server, so a player can stop and continue
 * the same level later on any phone (first: Snakes & Ladders). One row per
 * (user, game): the level and the game state as a small JSON string (the
 * phone's own format, max 8,000 characters). Cleared when the level ends.
 */
exports.up = (pgm) => {
  pgm.createTable("game_level_saves", {
    user_id: { type: "text", notNull: true },
    game_type: { type: "text", notNull: true },
    level: { type: "integer", notNull: true },
    state: { type: "text", notNull: true },
    updated_at: { type: "timestamptz", notNull: true, default: pgm.func("now()") },
  });
  pgm.addConstraint("game_level_saves", "game_level_saves_pkey", { primaryKey: ["user_id", "game_type"] });
};

exports.down = (pgm) => {
  pgm.dropTable("game_level_saves");
};
