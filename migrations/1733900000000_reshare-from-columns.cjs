/* eslint-disable camelcase */

/**
 * Phase 3 — Reshare, mechanism #2: RESHARE-INTO-SPARK / RESHARE-INTO-VIBE
 * (real content duplication).
 *
 * Per the prior scoping session (ground truth for this phase, not
 * re-derived here): resharing a Pulse post or Vibe AS a new Spark, or a
 * Vibe as a new Vibe, genuinely creates a new, independent content row
 * with its own reactions/comments/expiry — this is NOT the pure-pointer
 * `reposts` table (migration 1733800000000_reposts.cjs), which is
 * mechanism #1 (repost-within-feed) only.
 *
 * `reshared_from_content_type`/`reshared_from_content_id` are added to
 * BOTH `sparks` and `vibes` — nullable (most sparks/vibes are original,
 * not reshares), same CHECK-constrained 3-literal convention as every
 * other polymorphic content_type column in this repo
 * (content_reactions/content_comments/reposts), plain `text`/no FK for
 * `_content_id` (same polymorphic-target trade-off those tables already
 * document). Deliberately NOT applied to `pulse_posts` — confirmed by
 * the scoping session: no "reshared-into-a-new-Pulse-post" path exists
 * anywhere in main-app, so adding these columns there would be dead
 * schema.
 *
 * This is metadata only — it records WHERE a spark/vibe's content came
 * from, nothing more. It does not drive discovery/algorithmic-feed
 * exclusion server-side (a main-app read-side concern, per the scoping
 * session: main-app filters reshared content out of discovery by
 * checking whether `reshared_from_content_id` is non-null, no separate
 * `discoverable` flag needed here) and does not trigger any automatic
 * content copy — sparksService.ts's createSpark/vibesService.ts's
 * createVibe accept these as plain optional input fields, alongside the
 * caption/media_url/etc. the client has already assembled itself.
 *
 * One multi-table migration rather than two — both columns are added in
 * lockstep, for the same reason, on the same day; splitting them into two
 * migration files would only be extra bookkeeping for no benefit.
 *
 * @param {import('node-pg-migrate').MigrationBuilder} pgm
 */
exports.up = (pgm) => {
  pgm.addColumns("sparks", {
    reshared_from_content_type: { type: "text" },
    reshared_from_content_id: { type: "text" },
  });
  pgm.addConstraint("sparks", "sparks_reshared_from_content_type_check", {
    check: "reshared_from_content_type IS NULL OR reshared_from_content_type IN ('pulse_post', 'spark', 'vibe')",
  });

  pgm.addColumns("vibes", {
    reshared_from_content_type: { type: "text" },
    reshared_from_content_id: { type: "text" },
  });
  pgm.addConstraint("vibes", "vibes_reshared_from_content_type_check", {
    check: "reshared_from_content_type IS NULL OR reshared_from_content_type IN ('pulse_post', 'spark', 'vibe')",
  });
};

exports.down = (pgm) => {
  pgm.dropConstraint("vibes", "vibes_reshared_from_content_type_check");
  pgm.dropColumns("vibes", ["reshared_from_content_type", "reshared_from_content_id"]);

  pgm.dropConstraint("sparks", "sparks_reshared_from_content_type_check");
  pgm.dropColumns("sparks", ["reshared_from_content_type", "reshared_from_content_id"]);
};
