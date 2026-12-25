/* eslint-disable camelcase */

/**
 * Shaadi Plate Stack round 3 (and Local Train Rush round 3 later): the daily
 * plate and the daily rush, checked on the server. replay_daily keeps each
 * player's best checked run for each game and day (the day changes at 6 AM
 * India time). plate_daily and train_daily already exist as score types;
 * from now on only the server writes them.
 */
exports.up = (pgm) => {
  pgm.createTable("replay_daily", {
    game: { type: "text", notNull: true },
    user_id: { type: "text", notNull: true },
    day: { type: "date", notNull: true },
    score: { type: "integer", notNull: true },
    stars: { type: "smallint", notNull: true },
    tries: { type: "integer", notNull: true, default: 1 },
    first_at: { type: "timestamptz", notNull: true, default: pgm.func("now()") },
    best_at: { type: "timestamptz", notNull: true, default: pgm.func("now()") },
  });
  pgm.addConstraint("replay_daily", "replay_daily_pkey", { primaryKey: ["game", "user_id", "day"] });
  pgm.addConstraint("replay_daily", "replay_daily_check", { check: "game IN ('plate', 'train') AND score BETWEEN 0 AND 3000 AND stars BETWEEN 0 AND 3" });
  pgm.createIndex("replay_daily", ["game", "day", "score"]);
};

exports.down = (pgm) => {
  pgm.dropTable("replay_daily");
};
