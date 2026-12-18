/* eslint-disable camelcase */
// Improvements round 10 (calendar):
//  - CAL-I05: calendar_events.remind_offsets (extra "days before" reminders,
//    e.g. 7 and 1), remind_time ("HH:MM", null = the server's usual hour) and
//    time_zone (the owner's IANA zone, null = the server's calendar zone).
//  - CAL-I07: users.show_birthday. Off unless the person turns it on; only
//    then can people they chat with add their birthday (day and month only).
exports.shorthands = undefined;

exports.up = (pgm) => {
  pgm.addColumns("calendar_events", {
    remind_offsets: { type: "integer[]", notNull: true, default: pgm.func("'{}'::integer[]") },
    remind_time: { type: "text" },
    time_zone: { type: "text" },
  });
  pgm.addColumns("users", {
    show_birthday: { type: "boolean", notNull: true, default: false },
  });
};

exports.down = (pgm) => {
  pgm.dropColumns("users", ["show_birthday"]);
  pgm.dropColumns("calendar_events", ["remind_offsets", "remind_time", "time_zone"]);
};
