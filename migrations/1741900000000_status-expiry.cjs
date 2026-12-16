/* eslint-disable camelcase */
// Improvements round 2 (IDN-I05): a profile status can clear itself after
// an hour, at the end of today, or never. The time it clears is kept here;
// once it has passed, the status reads as empty everywhere.
exports.shorthands = undefined;

exports.up = (pgm) => {
  pgm.addColumns("users", {
    status_expires_at: { type: "timestamptz", notNull: false },
  });
};

exports.down = (pgm) => {
  pgm.dropColumns("users", ["status_expires_at"]);
};
