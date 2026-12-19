/* eslint-disable camelcase */
// Jyotish Mitra round 9: per-account settings for the daily horoscope push.
// Off until the user turns it on. last_sent_date makes sure one day's push
// goes out once, even with several servers or a restart.
exports.shorthands = undefined;

exports.up = (pgm) => {
  pgm.createTable("jyotish_settings", {
    user_id: { type: "text", primaryKey: true },
    daily_push: { type: "boolean", notNull: true, default: false },
    profile_id: { type: "uuid", references: "jyotish_profiles", onDelete: "SET NULL" },
    push_hour: { type: "smallint", notNull: true, default: 7 },
    time_zone: { type: "text", notNull: true, default: "Asia/Kolkata" },
    last_sent_date: { type: "date" },
    updated_at: { type: "timestamptz", notNull: true, default: pgm.func("now()") },
  });
  pgm.addConstraint("jyotish_settings", "jyotish_settings_hour_check", "CHECK (push_hour BETWEEN 0 AND 23)");
  pgm.createIndex("jyotish_settings", ["daily_push"], { where: "daily_push = true", name: "jyotish_settings_push_on" });
};

exports.down = (pgm) => {
  pgm.dropTable("jyotish_settings");
};
