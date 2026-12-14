/* eslint-disable camelcase */

/**
 * Feature: real content Report action. Root cause: "Report" on Sparks (and,
 * by the same generic content_type/content_id mechanism, Pulse posts/
 * Vibes) has no backing table anywhere in this repo — a real no-op button.
 *
 * Deliberately content-agnostic/polymorphic, same posture as
 * `content_views`/`content_reactions`/`content_comments` — no FK to any of
 * the three content tables, `content_type` uses the same 3-literal CHECK
 * those tables already use. No uniqueness constraint on
 * (reporter_user_id, content_type, content_id) — a reporter reporting the
 * same content twice (e.g. once for spam, once for harassment after a
 * repeat offense) creates two real, independent rows; abuse is guarded by
 * rate limiting (config.contentReportsRateLimits.create — deliberately
 * this repo's tightest bucket, see that config's doc comment), not a DB
 * constraint, matching this repo's existing `orbit_reports` precedent.
 *
 * `reason` is a small, fixed, CHECK-constrained set — not free text — so
 * this data is actually actionable by a future moderation tool rather than
 * an unbounded string bag. `details` is free text, optional, for the
 * reporter's own context.
 *
 * `status` starts `'pending'` and has no automated transition anywhere in
 * this migration/task — this app has no admin/moderation dashboard yet to
 * move a report to `'reviewed'`/`'actioned'`/`'dismissed'` (see
 * src/contentReportsRegistry.ts's module doc comment). The real, honest
 * value of this table today is the audit trail it creates, not a
 * functioning review workflow.
 *
 * @param {import('node-pg-migrate').MigrationBuilder} pgm
 */
exports.up = (pgm) => {
  pgm.createTable("content_reports", {
    id: { type: "uuid", primaryKey: true, default: pgm.func("gen_random_uuid()") },
    reporter_user_id: { type: "text", notNull: true },
    content_type: { type: "text", notNull: true },
    content_id: { type: "text", notNull: true },
    reason: { type: "text", notNull: true },
    details: { type: "text" },
    status: { type: "text", notNull: true, default: "pending" },
    created_at: { type: "timestamptz", notNull: true, default: pgm.func("now()") },
  });

  pgm.addConstraint("content_reports", "content_reports_content_type_check", {
    check: "content_type IN ('pulse_post', 'spark', 'vibe')",
  });
  pgm.addConstraint("content_reports", "content_reports_reason_check", {
    check: "reason IN ('spam', 'harassment', 'inappropriate', 'other')",
  });
  pgm.addConstraint("content_reports", "content_reports_status_check", {
    check: "status IN ('pending', 'reviewed', 'actioned', 'dismissed')",
  });

  pgm.createIndex("content_reports", ["content_type", "content_id"]);
  pgm.createIndex("content_reports", "reporter_user_id");
  pgm.createIndex("content_reports", ["status", "created_at"]);
};

exports.down = (pgm) => {
  pgm.dropTable("content_reports");
};
