/* eslint-disable camelcase */
/**
 * Creator round 9: automatic checks and automatic removal.
 *
 * creator_game_versions.check_result / check_note — what the automatic check
 *   found when the version was uploaded: clean (went live at once), unsure
 *   (waits for a reviewer; check_note says why). Blocked uploads are never
 *   stored, so they have no row.
 * creator_game_reports.counted — whether the report counts toward removal:
 *   the reporter played the game and their account is old enough.
 * creator_game_removals — a short record of every game removed after player
 *   reports (the game and its files are deleted), for reviewers and for the
 *   creator's upload pause after several removals.
 */
exports.shorthands = undefined;

exports.up = (pgm) => {
  pgm.addColumns("creator_game_versions", {
    check_result: { type: "text" },
    check_note: { type: "text" },
  });
  pgm.addColumns("creator_game_reports", {
    counted: { type: "boolean", notNull: true, default: false },
  });

  pgm.createTable("creator_game_removals", {
    removal_id: { type: "uuid", primaryKey: true, default: pgm.func("gen_random_uuid()") },
    game_id: { type: "uuid", notNull: true },
    owner_user_id: { type: "text", notNull: true },
    title: { type: "text", notNull: true },
    reason: { type: "text", notNull: true },
    report_counts: { type: "jsonb", notNull: true, default: pgm.func("'{}'::jsonb") },
    counted_reports: { type: "integer", notNull: true, default: 0 },
    players: { type: "integer", notNull: true, default: 0 },
    removed_at: { type: "timestamptz", notNull: true, default: pgm.func("now()") },
  });
  pgm.createIndex("creator_game_removals", ["owner_user_id", "removed_at"]);
  pgm.createIndex("creator_game_removals", "removed_at");
};

exports.down = (pgm) => {
  pgm.dropTable("creator_game_removals");
  pgm.dropColumns("creator_game_reports", ["counted"]);
  pgm.dropColumns("creator_game_versions", ["check_result", "check_note"]);
};
