/* eslint-disable camelcase */
/**
 * Orbit → Love mode (Compatibility vs Chemistry dating).
 *
 *   love_profiles     — your dating profile (opt-in, 18+, separate from your main
 *                       profile). Shown to others only by `public_id`; your real
 *                       account is revealed only after a mutual match.
 *   love_answers      — your private Compatibility answers (never shown raw).
 *   love_likes        — "I'm interested" (optionally on a photo / prompt / video,
 *                       with a short comment). Two likes = a match.
 *   love_passes       — "not for me" (hides them from your feed).
 *   love_matches      — mutual matches (user_a < user_b). Unmatch keeps the row.
 *   love_reports      — reports from Love mode (reviewed by the team).
 *   love_experiments  — The Experiment: an opt-in game for two matched people.
 */
exports.up = (pgm) => {
  pgm.createTable("love_profiles", {
    user_id: { type: "text", primaryKey: true },
    public_id: { type: "text", notNull: true, unique: true, default: pgm.func("gen_random_uuid()::text") },
    enabled: { type: "boolean", notNull: true, default: false },
    consented_at: { type: "timestamptz" },
    paused: { type: "boolean", notNull: true, default: false },
    first_name: { type: "text", notNull: true, default: "" },
    gender: { type: "text" },
    interested_in: { type: "text[]", notNull: true, default: pgm.func("'{}'::text[]") },
    intent: { type: "text" },
    bio: { type: "text", notNull: true, default: "" },
    interests: { type: "text[]", notNull: true, default: pgm.func("'{}'::text[]") },
    prompts: { type: "jsonb", notNull: true, default: pgm.func("'[]'::jsonb") },
    photos: { type: "jsonb", notNull: true, default: pgm.func("'[]'::jsonb") },
    video: { type: "jsonb" },
    vibe_picks: { type: "jsonb", notNull: true, default: pgm.func("'{}'::jsonb") },
    age_min: { type: "integer", notNull: true, default: 18 },
    age_max: { type: "integer", notNull: true, default: 60 },
    distance: { type: "text", notNull: true, default: "city" },
    discovery_mode: { type: "text", notNull: true, default: "both" },
    safety_mode: { type: "text", notNull: true, default: "off" },
    created_at: { type: "timestamptz", notNull: true, default: pgm.func("now()") },
    updated_at: { type: "timestamptz", notNull: true, default: pgm.func("now()") },
  });
  pgm.addConstraint("love_profiles", "love_profiles_gender_check", { check: "gender IS NULL OR gender IN ('man', 'woman', 'nonbinary')" });
  pgm.addConstraint("love_profiles", "love_profiles_distance_check", { check: "distance IN ('nearby', 'city', 'india')" });
  pgm.addConstraint("love_profiles", "love_profiles_mode_check", { check: "discovery_mode IN ('compatibility', 'vibe', 'both')" });
  pgm.addConstraint("love_profiles", "love_profiles_safety_check", { check: "safety_mode IN ('off', 'women_only', 'verified_only', 'liked_only')" });
  pgm.addConstraint("love_profiles", "love_profiles_age_check", { check: "age_min >= 18 AND age_max <= 99 AND age_min <= age_max" });

  pgm.createTable("love_answers", {
    user_id: { type: "text", notNull: true },
    question_id: { type: "text", notNull: true },
    answer: { type: "text", notNull: true },
    importance: { type: "smallint", notNull: true, default: 2 },
    updated_at: { type: "timestamptz", notNull: true, default: pgm.func("now()") },
  });
  pgm.addConstraint("love_answers", "love_answers_pkey", { primaryKey: ["user_id", "question_id"] });
  pgm.addConstraint("love_answers", "love_answers_importance_check", { check: "importance BETWEEN 1 AND 3" });

  pgm.createTable("love_likes", {
    from_user_id: { type: "text", notNull: true },
    to_user_id: { type: "text", notNull: true },
    target_kind: { type: "text", notNull: true, default: "profile" },
    target_ref: { type: "text" },
    comment: { type: "text" },
    created_at: { type: "timestamptz", notNull: true, default: pgm.func("now()") },
  });
  pgm.addConstraint("love_likes", "love_likes_pkey", { primaryKey: ["from_user_id", "to_user_id"] });
  pgm.addConstraint("love_likes", "love_likes_kind_check", { check: "target_kind IN ('profile', 'photo', 'prompt', 'video')" });
  pgm.createIndex("love_likes", ["to_user_id", "created_at"]);

  pgm.createTable("love_passes", {
    from_user_id: { type: "text", notNull: true },
    to_user_id: { type: "text", notNull: true },
    created_at: { type: "timestamptz", notNull: true, default: pgm.func("now()") },
  });
  pgm.addConstraint("love_passes", "love_passes_pkey", { primaryKey: ["from_user_id", "to_user_id"] });

  pgm.createTable("love_matches", {
    id: { type: "uuid", primaryKey: true, default: pgm.func("gen_random_uuid()") },
    user_a: { type: "text", notNull: true },
    user_b: { type: "text", notNull: true },
    created_at: { type: "timestamptz", notNull: true, default: pgm.func("now()") },
    unmatched_at: { type: "timestamptz" },
    unmatched_by: { type: "text" },
  });
  pgm.addConstraint("love_matches", "love_matches_order_check", { check: "user_a < user_b" });
  pgm.addConstraint("love_matches", "love_matches_pair_unique", { unique: ["user_a", "user_b"] });
  pgm.createIndex("love_matches", "user_b");

  pgm.createTable("love_reports", {
    id: { type: "uuid", primaryKey: true, default: pgm.func("gen_random_uuid()") },
    reporter_user_id: { type: "text", notNull: true },
    reported_user_id: { type: "text", notNull: true },
    reason: { type: "text", notNull: true },
    details: { type: "text" },
    status: { type: "text", notNull: true, default: "open" },
    created_at: { type: "timestamptz", notNull: true, default: pgm.func("now()") },
  });

  pgm.createTable("love_experiments", {
    id: { type: "uuid", primaryKey: true, default: pgm.func("gen_random_uuid()") },
    match_id: { type: "uuid", notNull: true, references: "love_matches(id)", onDelete: "CASCADE" },
    invited_by: { type: "text", notNull: true },
    status: { type: "text", notNull: true, default: "invited" },
    mind: { type: "jsonb", notNull: true, default: pgm.func("'{}'::jsonb") },
    spark: { type: "jsonb", notNull: true, default: pgm.func("'{}'::jsonb") },
    game: { type: "jsonb", notNull: true, default: pgm.func("'{}'::jsonb") },
    choices: { type: "jsonb", notNull: true, default: pgm.func("'{}'::jsonb") },
    created_at: { type: "timestamptz", notNull: true, default: pgm.func("now()") },
    updated_at: { type: "timestamptz", notNull: true, default: pgm.func("now()") },
  });
  pgm.addConstraint("love_experiments", "love_experiments_status_check", { check: "status IN ('invited', 'active', 'revealed', 'done', 'declined', 'ended')" });
  pgm.createIndex("love_experiments", "match_id");
};

exports.down = (pgm) => {
  pgm.dropTable("love_experiments");
  pgm.dropTable("love_reports");
  pgm.dropTable("love_matches");
  pgm.dropTable("love_passes");
  pgm.dropTable("love_likes");
  pgm.dropTable("love_answers");
  pgm.dropTable("love_profiles");
};
