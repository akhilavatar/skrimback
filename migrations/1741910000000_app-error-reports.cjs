/* eslint-disable camelcase */
// Improvements round 2 (TRM-I12): "Report this" on the error screen sends
// what went wrong here. Kept for 90 days (old ones are removed when new
// ones arrive). No message text, contacts or photos are sent, only the
// screen name, the error and the app version.
exports.shorthands = undefined;

exports.up = (pgm) => {
  pgm.createTable("app_error_reports", {
    id: { type: "bigserial", primaryKey: true },
    user_id: { type: "text", notNull: true },
    screen: { type: "text", notNull: true },
    message: { type: "text", notNull: true },
    details: { type: "text", notNull: false },
    app_version: { type: "text", notNull: false },
    created_at: { type: "timestamptz", notNull: true, default: pgm.func("now()") },
  });
  pgm.createIndex("app_error_reports", "created_at");
};

exports.down = (pgm) => {
  pgm.dropTable("app_error_reports");
};
