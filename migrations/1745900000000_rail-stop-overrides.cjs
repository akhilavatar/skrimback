/* eslint-disable camelcase */
// Skrim Rail round 12: corrections to the timetable made by a Skrim Rail
// admin (RAIL_ADMIN_USER_IDS). A correction names a train, a stop number and
// the station at that stop; it is only used while the imported timetable
// still has that station at that stop, so a re-import that moves stops
// doesn't put a correction on the wrong station. Applied when the timetable
// is read; the imported rows are never changed.
exports.shorthands = undefined;

exports.up = (pgm) => {
  pgm.createTable("rail_stop_overrides", {
    train_number: { type: "text", notNull: true, references: "rail_trains", onDelete: "CASCADE" },
    seq: { type: "integer", notNull: true },
    station_code: { type: "text", notNull: true },
    arr_min: { type: "integer" },
    dep_min: { type: "integer" },
    note: { type: "text" },
    updated_by: { type: "text", notNull: true },
    updated_at: { type: "timestamptz", notNull: true, default: pgm.func("now()") },
  });
  pgm.addConstraint("rail_stop_overrides", "rail_stop_overrides_pk", { primaryKey: ["train_number", "seq"] });
  pgm.addConstraint("rail_stop_overrides", "rail_stop_overrides_times_check", "CHECK ((arr_min IS NULL OR arr_min BETWEEN 0 AND 10080) AND (dep_min IS NULL OR dep_min BETWEEN 0 AND 10080) AND (arr_min IS NULL OR dep_min IS NULL OR dep_min >= arr_min))");
};

exports.down = (pgm) => {
  pgm.dropTable("rail_stop_overrides");
};
