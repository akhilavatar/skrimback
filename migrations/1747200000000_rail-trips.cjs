/* eslint-disable camelcase */
// Skrim Rail live-map round 6: the travel log. One row per trip a person adds
// for themselves. Names, distance and minutes are copied in when it's added,
// so a later timetable change doesn't rewrite old trips. Only its owner can
// read it, and "delete my Skrim Rail data" removes it.
exports.shorthands = undefined;

exports.up = (pgm) => {
  pgm.createTable("rail_trips", {
    id: { type: "uuid", primaryKey: true, default: pgm.func("gen_random_uuid()") },
    user_id: { type: "text", notNull: true },
    train_number: { type: "text", notNull: true },
    train_name: { type: "text", notNull: true },
    from_code: { type: "text", notNull: true },
    to_code: { type: "text", notNull: true },
    from_name: { type: "text", notNull: true },
    to_name: { type: "text", notNull: true },
    boarded_on: { type: "date", notNull: true },
    km: { type: "double precision" },
    minutes: { type: "integer" },
    demo: { type: "boolean", notNull: true, default: false },
    created_at: { type: "timestamptz", notNull: true, default: pgm.func("now()") },
  });
  pgm.addConstraint("rail_trips", "rail_trips_once", { unique: ["user_id", "boarded_on", "train_number", "from_code", "to_code"] });
};

exports.down = (pgm) => {
  pgm.dropTable("rail_trips");
};
