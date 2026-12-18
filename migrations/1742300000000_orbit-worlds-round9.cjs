/**
 * Improvements round 9 (Orbit + Worlds).
 *
 * ORB-I10: a Love match shows only the Love first name until both people
 * choose to show their account. Each side's choice is a timestamp.
 *
 * WLD-I08: a World post can be reported (content_type 'world_post').
 */
exports.shorthands = undefined;

exports.up = (pgm) => {
  pgm.addColumns("love_matches", {
    a_revealed_at: { type: "timestamptz" },
    b_revealed_at: { type: "timestamptz" },
  });
  // Matches made before this release already showed the account, so they stay shown.
  pgm.sql("UPDATE love_matches SET a_revealed_at = created_at, b_revealed_at = created_at");
  pgm.dropConstraint("content_reports", "content_reports_content_type_check");
  pgm.addConstraint("content_reports", "content_reports_content_type_check", {
    check: "content_type IN ('pulse_post', 'spark', 'vibe', 'user', 'chat_message', 'world_post')",
  });
};

exports.down = (pgm) => {
  pgm.sql("DELETE FROM content_reports WHERE content_type = 'world_post'");
  pgm.dropConstraint("content_reports", "content_reports_content_type_check");
  pgm.addConstraint("content_reports", "content_reports_content_type_check", {
    check: "content_type IN ('pulse_post', 'spark', 'vibe', 'user', 'chat_message')",
  });
  pgm.dropColumns("love_matches", ["a_revealed_at", "b_revealed_at"]);
};
