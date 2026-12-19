/* eslint-disable camelcase */
// Jyotish Mitra round 3: birth profiles (you, family, friends).
// Birth details are personal data: each row belongs to one account, is only
// ever read by its owner, and is removed for good when the owner deletes it.
// For anyone other than the owner, the owner confirms they have that person's
// permission (or are their parent or guardian) — consent_confirmed_at.
exports.shorthands = undefined;

exports.up = (pgm) => {
  pgm.createTable("jyotish_profiles", {
    id: { type: "uuid", primaryKey: true, default: pgm.func("gen_random_uuid()") },
    owner_user_id: { type: "text", notNull: true },
    name: { type: "text", notNull: true },
    relation: { type: "text", notNull: true },
    birth_date: { type: "date", notNull: true },
    birth_time: { type: "text" },
    time_accuracy: { type: "text", notNull: true },
    time_window_minutes: { type: "integer" },
    latitude: { type: "double precision", notNull: true },
    longitude: { type: "double precision", notNull: true },
    place_label: { type: "text" },
    time_zone: { type: "text" },
    utc_offset_minutes: { type: "integer" },
    consent_confirmed_at: { type: "timestamptz" },
    created_at: { type: "timestamptz", notNull: true, default: pgm.func("now()") },
    updated_at: { type: "timestamptz", notNull: true, default: pgm.func("now()") },
  });
  pgm.createIndex("jyotish_profiles", ["owner_user_id", "created_at"]);
  pgm.addConstraint("jyotish_profiles", "jyotish_profiles_relation_check", "CHECK (relation IN ('self','family','friend','child','other'))");
  pgm.addConstraint("jyotish_profiles", "jyotish_profiles_accuracy_check", "CHECK (time_accuracy IN ('exact','approximate','unknown'))");
  pgm.addConstraint("jyotish_profiles", "jyotish_profiles_consent_check", "CHECK (relation = 'self' OR consent_confirmed_at IS NOT NULL)");
  // One "self" profile per account.
  pgm.createIndex("jyotish_profiles", ["owner_user_id"], { unique: true, where: "relation = 'self'", name: "jyotish_profiles_one_self" });
};

exports.down = (pgm) => {
  pgm.dropTable("jyotish_profiles");
};
