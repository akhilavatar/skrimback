/**
 * Jyotish Mitra palmistry round P1 (Jan 2027). Saved palm answers for the
 * user's own ("self") profile: hand measurements as numbers (ratios worked out
 * on the phone) and the line shapes the user picked in the picture quiz.
 * No photo is ever stored; the photo never leaves the phone. Deleting the
 * profile deletes its answers.
 */
exports.up = (pgm) => {
  pgm.createTable("jyotish_palm_answers", {
    profile_id: { type: "uuid", primaryKey: true, references: "jyotish_profiles", onDelete: "CASCADE" },
    owner_user_id: { type: "text", notNull: true },
    answers: { type: "jsonb", notNull: true },
    updated_at: { type: "timestamptz", notNull: true, default: pgm.func("now()") },
  });
  pgm.createIndex("jyotish_palm_answers", ["owner_user_id"]);
};

exports.down = (pgm) => {
  pgm.dropTable("jyotish_palm_answers");
};
