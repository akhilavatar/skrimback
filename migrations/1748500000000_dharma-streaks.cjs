/**
 * Sanatana Dharma world, round 5 (Jan 2027): a gentle daily streak.
 * A day counts when you finish any chapter, quiz or verse. Missed days use up
 * free rest days (DHARMA_REST_DAYS_PER_WEEK, default 2, refilled each Monday)
 * before the streak starts again. Days are counted in DHARMA_DAY_TIME_ZONE.
 */
exports.up = (pgm) => {
  pgm.createTable("dharma_streaks", {
    user_id: { type: "text", primaryKey: true },
    current_days: { type: "integer", notNull: true, default: 0 },
    best_days: { type: "integer", notNull: true, default: 0 },
    last_day: { type: "date" },
    rest_left: { type: "integer", notNull: true, default: 0 },
    rest_week: { type: "date" },
    updated_at: { type: "timestamptz", notNull: true, default: pgm.func("now()") },
  });
};

exports.down = (pgm) => {
  pgm.dropTable("dharma_streaks");
};
