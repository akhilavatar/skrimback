/* eslint-disable camelcase */
// Skrim Rail live-map round 8: Station Khoj, the daily station puzzle. One
// station a day for everyone, and each account's guesses for the day.
exports.shorthands = undefined;

exports.up = (pgm) => {
  pgm.createTable("rail_station_puzzles", {
    day: { type: "date", primaryKey: true },
    station_code: { type: "text", notNull: true, references: "rail_stations", onDelete: "CASCADE" },
  });
  pgm.createTable("rail_station_plays", {
    user_id: { type: "text", notNull: true },
    day: { type: "date", notNull: true },
    guesses: { type: "text[]", notNull: true, default: "{}" },
    solved: { type: "boolean", notNull: true, default: false },
    updated_at: { type: "timestamptz", notNull: true, default: pgm.func("now()") },
  });
  pgm.addConstraint("rail_station_plays", "rail_station_plays_pkey", { primaryKey: ["user_id", "day"] });
};

exports.down = (pgm) => {
  pgm.dropTable("rail_station_plays");
  pgm.dropTable("rail_station_puzzles");
};
