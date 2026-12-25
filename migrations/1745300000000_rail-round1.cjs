/* eslint-disable camelcase */
// Skrim Rail round 1: the timetable tables.
// Stations, trains, each train's stops (times are minutes after 00:00 India
// time on the day the train leaves its first station), and a register of
// where each piece of data came from and under what licence. Nothing here is
// about users; rider data comes in round 6.
exports.shorthands = undefined;

exports.up = (pgm) => {
  pgm.createTable("rail_data_sources", {
    id: { type: "text", primaryKey: true },
    name: { type: "text", notNull: true },
    licence: { type: "text", notNull: true },
    attribution: { type: "text", notNull: true },
    url: { type: "text" },
    version: { type: "text", notNull: true },
    notes: { type: "text" },
    imported_at: { type: "timestamptz", notNull: true, default: pgm.func("now()") },
  });

  pgm.createTable("rail_stations", {
    code: { type: "text", primaryKey: true },
    name: { type: "text", notNull: true },
    alt_names: { type: "text[]", notNull: true, default: "{}" },
    state: { type: "text" },
    zone: { type: "text" },
    lat: { type: "double precision" },
    lon: { type: "double precision" },
    source_id: { type: "text", references: "rail_data_sources", onDelete: "SET NULL" },
    updated_at: { type: "timestamptz", notNull: true, default: pgm.func("now()") },
  });
  pgm.sql("CREATE INDEX rail_stations_name_idx ON rail_stations (lower(name) text_pattern_ops)");

  pgm.createTable("rail_trains", {
    number: { type: "text", primaryKey: true },
    name: { type: "text", notNull: true },
    train_type: { type: "text" },
    run_days: { type: "smallint", notNull: true, default: 127 },
    run_days_checked: { type: "boolean", notNull: true, default: false },
    from_code: { type: "text", notNull: true },
    to_code: { type: "text", notNull: true },
    active: { type: "boolean", notNull: true, default: true },
    source_id: { type: "text", references: "rail_data_sources", onDelete: "SET NULL" },
    updated_at: { type: "timestamptz", notNull: true, default: pgm.func("now()") },
  });
  pgm.addConstraint("rail_trains", "rail_trains_run_days_check", "CHECK (run_days BETWEEN 1 AND 127)");
  pgm.sql("CREATE INDEX rail_trains_name_idx ON rail_trains (lower(name) text_pattern_ops)");

  pgm.createTable("rail_train_stops", {
    train_number: { type: "text", notNull: true, references: "rail_trains", onDelete: "CASCADE" },
    seq: { type: "integer", notNull: true },
    station_code: { type: "text", notNull: true, references: "rail_stations" },
    arr_min: { type: "integer" },
    dep_min: { type: "integer" },
    km: { type: "double precision" },
  });
  pgm.addConstraint("rail_train_stops", "rail_train_stops_pkey", { primaryKey: ["train_number", "seq"] });
  pgm.createIndex("rail_train_stops", ["station_code"]);
};

exports.down = (pgm) => {
  pgm.dropTable("rail_train_stops");
  pgm.dropTable("rail_trains");
  pgm.dropTable("rail_stations");
  pgm.dropTable("rail_data_sources");
};
