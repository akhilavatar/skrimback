/* eslint-disable camelcase */
// Skrim Rail round 6: "I'm on this train".
// A journey is one rider sharing their phone's place for one run of a train,
// after agreeing to the consent sheet (consent_version, consent_at). Places
// are personal data: rail_points rows are deleted after RAIL_POINT_RETENTION_HOURS
// (24 by default) by src/jobs/railRetentionJob.ts, and only train-level results
// (round 7) are ever shown to others. One sharing journey per account at a time.
exports.shorthands = undefined;

exports.up = (pgm) => {
  pgm.createTable("rail_journeys", {
    id: { type: "uuid", primaryKey: true, default: pgm.func("gen_random_uuid()") },
    user_id: { type: "text", notNull: true },
    train_number: { type: "text", notNull: true, references: "rail_trains", onDelete: "CASCADE" },
    run_date: { type: "date", notNull: true },
    from_code: { type: "text" },
    to_code: { type: "text" },
    source: { type: "text", notNull: true, default: "web" },
    consent_version: { type: "integer", notNull: true },
    consent_at: { type: "timestamptz", notNull: true },
    started_at: { type: "timestamptz", notNull: true, default: pgm.func("now()") },
    last_point_at: { type: "timestamptz" },
    ended_at: { type: "timestamptz" },
    end_reason: { type: "text" },
  });
  pgm.addConstraint("rail_journeys", "rail_journeys_source_check", "CHECK (source IN ('web','android','ios'))");
  pgm.addConstraint("rail_journeys", "rail_journeys_end_reason_check", "CHECK (end_reason IS NULL OR end_reason IN ('user','arrived','stale','replaced','deleted','admin'))");
  pgm.createIndex("rail_journeys", ["user_id", "started_at"]);
  pgm.createIndex("rail_journeys", ["user_id"], { unique: true, where: "ended_at IS NULL", name: "rail_journeys_one_active" });
  pgm.createIndex("rail_journeys", ["train_number", "run_date"], { where: "ended_at IS NULL", name: "rail_journeys_active_train" });

  pgm.createTable("rail_points", {
    id: { type: "bigserial", primaryKey: true },
    journey_id: { type: "uuid", notNull: true, references: "rail_journeys", onDelete: "CASCADE" },
    user_id: { type: "text", notNull: true },
    train_number: { type: "text", notNull: true },
    run_date: { type: "date", notNull: true },
    kind: { type: "text", notNull: true, default: "gps" },
    lat: { type: "double precision", notNull: true },
    lon: { type: "double precision", notNull: true },
    accuracy_m: { type: "real" },
    speed_mps: { type: "real" },
    heading: { type: "real" },
    recorded_at: { type: "timestamptz", notNull: true },
    received_at: { type: "timestamptz", notNull: true, default: pgm.func("now()") },
    km: { type: "double precision" },
    off_m: { type: "real" },
    accepted: { type: "boolean" },
    reject_reason: { type: "text" },
  });
  pgm.addConstraint("rail_points", "rail_points_kind_check", "CHECK (kind IN ('gps','cell'))");
  pgm.createIndex("rail_points", ["train_number", "run_date", "recorded_at"]);
  pgm.createIndex("rail_points", ["journey_id", "recorded_at"]);
  pgm.createIndex("rail_points", ["received_at"]);
  pgm.createIndex("rail_points", ["user_id"]);
};

exports.down = (pgm) => {
  pgm.dropTable("rail_points");
  pgm.dropTable("rail_journeys");
};
