/* eslint-disable camelcase */
// Skrim Rail: riders' "This time is wrong" notes, for an admin to check.
// One open note per account, train and station; no link to the timetable
// tables, so a note survives the timetable being loaded again.
exports.shorthands = undefined;

exports.up = (pgm) => {
  pgm.createTable("rail_time_issues", {
    id: { type: "uuid", primaryKey: true, default: pgm.func("gen_random_uuid()") },
    user_id: { type: "text", notNull: true },
    train_number: { type: "text", notNull: true },
    station_code: { type: "text", notNull: true },
    note: { type: "text" },
    created_at: { type: "timestamptz", notNull: true, default: pgm.func("now()") },
  });
  pgm.addConstraint("rail_time_issues", "rail_time_issues_once", { unique: ["user_id", "train_number", "station_code"] });
};

exports.down = (pgm) => {
  pgm.dropTable("rail_time_issues");
};
