/* eslint-disable camelcase */
// Skrim Rail round 9: trains you follow, and alerts.
// One row per account, train and run date. late_alert_min: tell me when it's
// this many minutes late (0 = off); near_stops: tell me when it's this many
// stops from my station (0 = off). last_late_sent and near_sent stop the same
// alert going twice (the job claims each alert with a conditional UPDATE).
// Rows go away by themselves after the run (expires_at).
exports.shorthands = undefined;

exports.up = (pgm) => {
  pgm.createTable("rail_watches", {
    id: { type: "uuid", primaryKey: true, default: pgm.func("gen_random_uuid()") },
    user_id: { type: "text", notNull: true },
    train_number: { type: "text", notNull: true, references: "rail_trains", onDelete: "CASCADE" },
    run_date: { type: "date", notNull: true },
    board_code: { type: "text" },
    dest_code: { type: "text" },
    late_alert_min: { type: "integer", notNull: true, default: 15 },
    near_stops: { type: "integer", notNull: true, default: 2 },
    last_late_sent: { type: "integer" },
    near_sent: { type: "boolean", notNull: true, default: false },
    created_at: { type: "timestamptz", notNull: true, default: pgm.func("now()") },
    expires_at: { type: "timestamptz", notNull: true },
  });
  pgm.addConstraint("rail_watches", "rail_watches_one_per_run", { unique: ["user_id", "train_number", "run_date"] });
  pgm.addConstraint("rail_watches", "rail_watches_late_check", "CHECK (late_alert_min BETWEEN 0 AND 600)");
  pgm.addConstraint("rail_watches", "rail_watches_near_check", "CHECK (near_stops BETWEEN 0 AND 10)");
  pgm.createIndex("rail_watches", ["user_id", "created_at"]);
  pgm.createIndex("rail_watches", ["expires_at"]);
};

exports.down = (pgm) => {
  pgm.dropTable("rail_watches");
};
