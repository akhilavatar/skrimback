/* eslint-disable camelcase */

/**
 * India Unbound round 19, the daily case and the weekly city challenge
 * (checked on the server): unbound_special keeps, for each player, when
 * they opened the day's (or week's) case and their best checked result.
 * The unbound_daily and unbound_weekly score types already exist (round 1);
 * from now on only the server writes them.
 */
exports.up = (pgm) => {
  pgm.createTable("unbound_special", {
    user_id: { type: "text", notNull: true },
    kind: { type: "text", notNull: true },
    period: { type: "date", notNull: true },
    started_at: { type: "timestamptz", notNull: true, default: pgm.func("now()") },
    score: { type: "integer", notNull: true, default: 0 },
    stars: { type: "smallint", notNull: true, default: 0 },
    seconds: { type: "integer" },
    tries: { type: "integer", notNull: true, default: 0 },
    best_at: { type: "timestamptz" },
  });
  pgm.addConstraint("unbound_special", "unbound_special_pkey", { primaryKey: ["user_id", "kind", "period"] });
  pgm.addConstraint("unbound_special", "unbound_special_check", { check: "kind IN ('daily', 'weekly') AND score BETWEEN 0 AND 3000 AND stars BETWEEN 0 AND 3" });
  pgm.createIndex("unbound_special", ["kind", "period", "score"]);
};

exports.down = (pgm) => {
  pgm.dropTable("unbound_special");
};
