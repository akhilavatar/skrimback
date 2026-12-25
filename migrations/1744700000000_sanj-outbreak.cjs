/* eslint-disable camelcase */

/**
 * Sanjeevani round 6, the daily outbreak (checked on the server):
 * sanj_outbreak_daily keeps each player's best checked run for each
 * outbreak day (the day changes at 6 AM India time). The sanj_daily score
 * type already exists (round 1); from now on only the server writes it.
 */
exports.up = (pgm) => {
  pgm.createTable("sanj_outbreak_daily", {
    user_id: { type: "text", notNull: true },
    day: { type: "date", notNull: true },
    score: { type: "integer", notNull: true },
    stars: { type: "smallint", notNull: true },
    rescued: { type: "smallint", notNull: true, default: 0 },
    tries: { type: "integer", notNull: true, default: 1 },
    first_at: { type: "timestamptz", notNull: true, default: pgm.func("now()") },
    best_at: { type: "timestamptz", notNull: true, default: pgm.func("now()") },
  });
  pgm.addConstraint("sanj_outbreak_daily", "sanj_outbreak_daily_pkey", { primaryKey: ["user_id", "day"] });
  pgm.addConstraint("sanj_outbreak_daily", "sanj_outbreak_daily_score_check", { check: "score BETWEEN 0 AND 3000 AND stars BETWEEN 0 AND 3" });
  pgm.createIndex("sanj_outbreak_daily", ["day", "score"]);
};

exports.down = (pgm) => {
  pgm.dropTable("sanj_outbreak_daily");
};
