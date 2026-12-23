/* eslint-disable camelcase */
/**
 * Creator round 4: creator-made games. Any account can upload an HTML5 game
 * (a zip with index.html). Each upload is a version; a version goes public
 * only after review (round 6). Plays, likes, best scores and reports are
 * here too so rounds 5–8 need no further table changes.
 *
 * creator_games.status:
 *   draft      — made, no version sent for review yet
 *   in_review  — a version waits for review and nothing is public yet
 *   live       — public (live_version_id is the version people play)
 *   rejected   — the last review said no; the owner can upload again
 *   hidden     — taken down (reports or a reviewer); not public
 * creator_game_versions.status: in_review · approved · rejected · superseded
 */
exports.shorthands = undefined;

exports.up = (pgm) => {
  pgm.createTable("creator_games", {
    game_id: { type: "uuid", primaryKey: true, default: pgm.func("gen_random_uuid()") },
    owner_user_id: { type: "text", notNull: true },
    title: { type: "text", notNull: true },
    description: { type: "text", notNull: true, default: "" },
    category: { type: "text", notNull: true, default: "casual" },
    orientation: { type: "text", notNull: true, default: "any" },
    cover_url: { type: "text" },
    status: { type: "text", notNull: true, default: "draft" },
    live_version_id: { type: "uuid" },
    review_note: { type: "text" },
    plays_count: { type: "integer", notNull: true, default: 0 },
    likes_count: { type: "integer", notNull: true, default: 0 },
    reports_count: { type: "integer", notNull: true, default: 0 },
    published_at: { type: "timestamptz" },
    created_at: { type: "timestamptz", notNull: true, default: pgm.func("now()") },
    updated_at: { type: "timestamptz", notNull: true, default: pgm.func("now()") },
  });
  pgm.addConstraint("creator_games", "creator_games_status_check", { check: "status IN ('draft','in_review','live','rejected','hidden')" });
  pgm.addConstraint("creator_games", "creator_games_orientation_check", { check: "orientation IN ('any','portrait','landscape')" });
  pgm.createIndex("creator_games", "owner_user_id");
  pgm.createIndex("creator_games", ["status", "published_at"]);

  pgm.createTable("creator_game_versions", {
    version_id: { type: "uuid", primaryKey: true, default: pgm.func("gen_random_uuid()") },
    game_id: { type: "uuid", notNull: true, references: "creator_games", onDelete: "CASCADE" },
    version_number: { type: "integer", notNull: true },
    storage_prefix: { type: "text", notNull: true },
    entry_file: { type: "text", notNull: true, default: "index.html" },
    file_count: { type: "integer", notNull: true },
    total_bytes: { type: "bigint", notNull: true },
    status: { type: "text", notNull: true, default: "in_review" },
    review_note: { type: "text" },
    reviewed_by: { type: "text" },
    reviewed_at: { type: "timestamptz" },
    created_at: { type: "timestamptz", notNull: true, default: pgm.func("now()") },
  });
  pgm.addConstraint("creator_game_versions", "creator_game_versions_status_check", { check: "status IN ('in_review','approved','rejected','superseded')" });
  pgm.addConstraint("creator_game_versions", "creator_game_versions_number_unique", { unique: ["game_id", "version_number"] });
  pgm.createIndex("creator_game_versions", ["status", "created_at"]);
  pgm.addConstraint("creator_games", "creator_games_live_version_fk", {
    foreignKeys: { columns: "live_version_id", references: "creator_game_versions(version_id)", onDelete: "SET NULL" },
  });

  pgm.createTable("creator_game_plays", {
    play_id: { type: "uuid", primaryKey: true, default: pgm.func("gen_random_uuid()") },
    game_id: { type: "uuid", notNull: true, references: "creator_games", onDelete: "CASCADE" },
    user_id: { type: "text", notNull: true },
    started_at: { type: "timestamptz", notNull: true, default: pgm.func("now()") },
    ended_at: { type: "timestamptz" },
    score: { type: "integer" },
  });
  pgm.createIndex("creator_game_plays", ["game_id", "started_at"]);
  pgm.createIndex("creator_game_plays", ["user_id", "started_at"]);

  pgm.createTable("creator_game_likes", {
    game_id: { type: "uuid", notNull: true, references: "creator_games", onDelete: "CASCADE" },
    user_id: { type: "text", notNull: true },
    created_at: { type: "timestamptz", notNull: true, default: pgm.func("now()") },
  });
  pgm.addConstraint("creator_game_likes", "creator_game_likes_pkey", { primaryKey: ["game_id", "user_id"] });

  pgm.createTable("creator_game_scores", {
    game_id: { type: "uuid", notNull: true, references: "creator_games", onDelete: "CASCADE" },
    user_id: { type: "text", notNull: true },
    best_score: { type: "integer", notNull: true },
    updated_at: { type: "timestamptz", notNull: true, default: pgm.func("now()") },
  });
  pgm.addConstraint("creator_game_scores", "creator_game_scores_pkey", { primaryKey: ["game_id", "user_id"] });
  pgm.createIndex("creator_game_scores", ["game_id", "best_score"]);

  pgm.createTable("creator_game_reports", {
    report_id: { type: "uuid", primaryKey: true, default: pgm.func("gen_random_uuid()") },
    game_id: { type: "uuid", notNull: true, references: "creator_games", onDelete: "CASCADE" },
    reporter_user_id: { type: "text", notNull: true },
    reason: { type: "text", notNull: true },
    details: { type: "text" },
    created_at: { type: "timestamptz", notNull: true, default: pgm.func("now()") },
  });
  pgm.addConstraint("creator_game_reports", "creator_game_reports_once", { unique: ["game_id", "reporter_user_id"] });
};

exports.down = (pgm) => {
  pgm.dropTable("creator_game_reports");
  pgm.dropTable("creator_game_scores");
  pgm.dropTable("creator_game_likes");
  pgm.dropTable("creator_game_plays");
  pgm.dropConstraint("creator_games", "creator_games_live_version_fk");
  pgm.dropTable("creator_game_versions");
  pgm.dropTable("creator_games");
};
