/* eslint-disable camelcase */
// Jyotish Mitra round 40: optional gender on a birth profile (male, female
// or other). Older profiles stay NULL until edited. Used for the marriage
// reading, the personal horoscope and baby-name suggestions.
exports.shorthands = undefined;

exports.up = (pgm) => {
  pgm.addColumn("jyotish_profiles", { gender: { type: "text" } });
  pgm.addConstraint("jyotish_profiles", "jyotish_profiles_gender_check", "CHECK (gender IS NULL OR gender IN ('male', 'female', 'other'))");
};

exports.down = (pgm) => {
  pgm.dropConstraint("jyotish_profiles", "jyotish_profiles_gender_check");
  pgm.dropColumn("jyotish_profiles", "gender");
};
