/* eslint-disable camelcase */
// Improvements round 8 (Settings + profile):
//  - SET-I02: username_history remembers a person's old usernames for 90 days,
//    so an old profile link or QR code still finds them after a rename.
//  - IDN-I15: profile_view_daily counts profile views per day (same 24-hour
//    rule as the total), for the 7-day chart in Profile Views.
//  - IDN-I11: users.profile_accent and users.avatar_frame, picked in the Theme
//    sheet and shown to everyone.
exports.shorthands = undefined;

exports.up = (pgm) => {
  pgm.createTable("username_history", {
    old_username: { type: "text", primaryKey: true },
    user_id: { type: "text", notNull: true },
    changed_at: { type: "timestamptz", notNull: true, default: pgm.func("now()") },
  });
  pgm.createIndex("username_history", ["user_id"]);

  pgm.addColumns("users", {
    profile_accent: { type: "text" },
    avatar_frame: { type: "text" },
  });

  pgm.createTable("profile_view_daily", {
    user_id: { type: "text", notNull: true },
    day: { type: "date", notNull: true },
    views: { type: "integer", notNull: true, default: 0 },
  });
  pgm.addConstraint("profile_view_daily", "profile_view_daily_pkey", { primaryKey: ["user_id", "day"] });
};

exports.down = (pgm) => {
  pgm.dropColumns("users", ["profile_accent", "avatar_frame"]);
  pgm.dropTable("profile_view_daily");
  pgm.dropTable("username_history");
};
