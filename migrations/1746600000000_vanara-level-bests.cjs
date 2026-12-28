/* eslint-disable camelcase */

/**
 * Vanara Veer round 10: each player's best score on each level they have
 * cleared, so a level can show how the people you follow did on it
 * ("beat your friend"). One row per player and level; only the best stays.
 */
exports.up = (pgm) => {
  pgm.createTable("vanara_level_bests", {
    user_id: { type: "text", notNull: true },
    level: { type: "integer", notNull: true },
    score: { type: "integer", notNull: true },
    updated_at: { type: "timestamptz", notNull: true, default: pgm.func("now()") },
  });
  pgm.addConstraint("vanara_level_bests", "vanara_level_bests_pkey", { primaryKey: ["user_id", "level"] });
  pgm.addConstraint("vanara_level_bests", "vanara_level_bests_level_check", { check: "level BETWEEN 1 AND 10000" });
  pgm.addConstraint("vanara_level_bests", "vanara_level_bests_score_check", { check: "score >= 0" });
  pgm.createIndex("vanara_level_bests", ["level", { name: "score", sort: "DESC" }]);
};

exports.down = (pgm) => {
  pgm.dropTable("vanara_level_bests");
};
