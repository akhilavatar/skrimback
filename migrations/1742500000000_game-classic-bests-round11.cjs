/* eslint-disable camelcase */
// Improvements round 11 (games):
//  - GAM-I09: game_classic_bests keeps each person's best score in the
//    classic (non-level) games, so it follows them to a new phone. A save only
//    ever raises the number (merged by max).
exports.shorthands = undefined;

exports.up = (pgm) => {
  pgm.createTable("game_classic_bests", {
    user_id: { type: "text", notNull: true },
    game_type: { type: "text", notNull: true },
    best_score: { type: "integer", notNull: true, default: 0 },
    updated_at: { type: "timestamptz", notNull: true, default: pgm.func("now()") },
  });
  pgm.addConstraint("game_classic_bests", "game_classic_bests_pkey", { primaryKey: ["user_id", "game_type"] });
};

exports.down = (pgm) => {
  pgm.dropTable("game_classic_bests");
};
