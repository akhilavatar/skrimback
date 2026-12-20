/* eslint-disable camelcase */
// Jyotish Mitra round 22: the baby names list. Starts empty; the astrologer
// (or an editor) adds names, each with the sound it starts with and its
// meaning. Only approved names are shown to users.
exports.shorthands = undefined;

exports.up = (pgm) => {
  pgm.createTable("jyotish_baby_names", {
    id: { type: "uuid", primaryKey: true, default: pgm.func("gen_random_uuid()") },
    name: { type: "text", notNull: true },
    /** The first sound, as in the Nakshatra pada table (for example "Chu"). */
    syllable: { type: "text", notNull: true },
    gender: { type: "text", notNull: true, default: "any" },
    meaning: { type: "text", notNull: true, default: "" },
    origin: { type: "text", notNull: true, default: "" },
    approved: { type: "boolean", notNull: true, default: false },
    created_by: { type: "text", notNull: true },
    created_at: { type: "timestamptz", notNull: true, default: pgm.func("now()") },
    updated_at: { type: "timestamptz", notNull: true, default: pgm.func("now()") },
  });
  pgm.addConstraint("jyotish_baby_names", "jyotish_baby_names_gender_check", "CHECK (gender IN ('boy', 'girl', 'any'))");
  pgm.addConstraint("jyotish_baby_names", "jyotish_baby_names_name_len", "CHECK (char_length(name) BETWEEN 1 AND 60)");
  pgm.sql("CREATE UNIQUE INDEX jyotish_baby_names_unique ON jyotish_baby_names (lower(name), gender)");
  pgm.sql("CREATE INDEX jyotish_baby_names_syllable ON jyotish_baby_names (lower(syllable)) WHERE approved = true");
};

exports.down = (pgm) => {
  pgm.dropTable("jyotish_baby_names");
};
