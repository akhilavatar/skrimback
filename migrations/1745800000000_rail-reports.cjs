/* eslint-disable camelcase */
// Skrim Rail round 11: what riders report at a station: the platform, when
// the train arrived or left, and how crowded it is. One row per account,
// train run, station and kind (a new report replaces the old one). Kept for
// RAIL_REPORT_RETENTION_DAYS (7) and deleted with the account's other Skrim
// Rail data.
exports.shorthands = undefined;

exports.up = (pgm) => {
  pgm.createTable("rail_reports", {
    id: { type: "uuid", primaryKey: true, default: pgm.func("gen_random_uuid()") },
    user_id: { type: "text", notNull: true },
    train_number: { type: "text", notNull: true, references: "rail_trains", onDelete: "CASCADE" },
    run_date: { type: "date", notNull: true },
    station_code: { type: "text", notNull: true },
    kind: { type: "text", notNull: true },
    value: { type: "text" },
    reported_at: { type: "timestamptz", notNull: true, default: pgm.func("now()") },
  });
  pgm.addConstraint("rail_reports", "rail_reports_kind_check", "CHECK (kind IN ('platform','arrived','departed','crowd'))");
  pgm.addConstraint("rail_reports", "rail_reports_one_each", { unique: ["user_id", "train_number", "run_date", "station_code", "kind"] });
  pgm.createIndex("rail_reports", ["train_number", "run_date"]);
  pgm.createIndex("rail_reports", ["station_code", "kind", "reported_at"]);
  pgm.createIndex("rail_reports", ["reported_at"]);
};

exports.down = (pgm) => {
  pgm.dropTable("rail_reports");
};
