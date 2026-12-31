/* eslint-disable camelcase */
// Skrim Rail live-map round 7: how late a train was at each station on each
// run, for its delay history. Worked out from riders sharing on board ("riders")
// or made up for the demo network ("demo"). It names a train and a station,
// never a person.
exports.shorthands = undefined;

exports.up = (pgm) => {
  pgm.createTable("rail_delay_log", {
    train_number: { type: "text", notNull: true, references: "rail_trains", onDelete: "CASCADE" },
    run_date: { type: "date", notNull: true },
    station_code: { type: "text", notNull: true },
    delay_min: { type: "integer", notNull: true },
    source: { type: "text", notNull: true },
    recorded_at: { type: "timestamptz", notNull: true, default: pgm.func("now()") },
  });
  pgm.addConstraint("rail_delay_log", "rail_delay_log_pkey", { primaryKey: ["train_number", "run_date", "station_code"] });
  pgm.addConstraint("rail_delay_log", "rail_delay_log_source_check", "CHECK (source IN ('riders','demo'))");
  pgm.createIndex("rail_delay_log", ["run_date"]);
};

exports.down = (pgm) => {
  pgm.dropTable("rail_delay_log");
};
