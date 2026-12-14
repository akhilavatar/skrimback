/* eslint-disable camelcase */

/**
 * "Show activity status" — when off, nobody sees you as online / your last
 * active time, and (like Instagram) you don't see other people's either.
 */
exports.up = (pgm) => {
  pgm.addColumns("users", {
    show_activity_status: { type: "boolean", notNull: true, default: true },
  });
};

exports.down = (pgm) => {
  pgm.dropColumns("users", ["show_activity_status"]);
};
