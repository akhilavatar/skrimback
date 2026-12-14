/* eslint-disable camelcase */
/**
 * Level progress for level-based games (first: Bubble Shooter, 10,000 levels).
 * One row per (user, game): the highest level finished and the stars earned
 * on every level, packed as a string of digits ('0'-'3', index = level-1),
 * so 10,000 levels fit in one small row.
 */
exports.up = (pgm) => {
  pgm.createTable("game_level_progress", {
    user_id: { type: "text", notNull: true },
    game_type: { type: "text", notNull: true },
    highest_level: { type: "integer", notNull: true, default: 0 },
    stars: { type: "text", notNull: true, default: "" },
    total_stars: { type: "integer", notNull: true, default: 0 },
    best_score: { type: "integer", notNull: true, default: 0 },
    updated_at: { type: "timestamptz", notNull: true, default: pgm.func("now()") },
  });
  pgm.addConstraint("game_level_progress", "game_level_progress_pkey", { primaryKey: ["user_id", "game_type"] });
  pgm.createIndex("game_level_progress", ["game_type", "highest_level"]);
};

exports.down = (pgm) => {
  pgm.dropTable("game_level_progress");
};
