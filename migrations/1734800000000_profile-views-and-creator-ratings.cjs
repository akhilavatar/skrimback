/* eslint-disable camelcase */

/**
 * Phase 8B follow-up — closes two gaps the engagement-stats migration
 * (1734600000000_engagement-stats.cjs) left deliberately unwired: nothing
 * incremented `user_stats.profile_views`, and there was no real "rate a
 * creator" action anywhere to back `vibe_rating_sum`/`vibe_rating_count`
 * (that migration's own doc comment names both explicitly as "left at
 * their default 0 rather than guessed at" / "wired so it activates
 * automatically once a future phase adds a real rating trigger" — this is
 * that future phase).
 *
 * `profile_view_dedup` — same shape and same reasoning as
 * `content_view_dedup` (1734700000000_content-views.cjs), reused here for
 * consistency per this task's own explicit instruction rather than
 * inventing a second dedup mechanism. A small sidecar table tracking only
 * the LAST time a given viewer's view of a given target's profile was
 * actually COUNTED. `recordProfileView` (userStatsService.ts) does the
 * same single conditional UPSERT — `INSERT ... ON CONFLICT (viewer_user_id,
 * target_user_id) DO UPDATE SET last_viewed_at = now() WHERE
 * profile_view_dedup.last_viewed_at < now() - interval '24 hours'
 * RETURNING *` — which only "wins" (and only then increments
 * `user_stats.profile_views`) on a genuinely first-ever view OR one more
 * than 24h after the last counted view for that (viewer, target) pair. A
 * viewer refreshing the same profile 50 times in an hour therefore
 * inflates nothing. No separate raw view-event log is kept here (unlike
 * `content_views`) — this task only asked for a counter
 * (`user_stats.profile_views`), not a per-view audit trail, so there's
 * nothing analogous to `content_views` to build.
 *
 * `viewer_user_id`/`target_user_id` are both `text`, no FK — same
 * no-local-users-table-guarantee convention as every other user-keyed
 * column in this repo. Self-views (viewer === target) are never inserted
 * here at all — filtered at the call site (userProfileRegistry.ts's GET
 * /users/:username, before recordProfileView is ever called), same
 * "filter at the boundary, not in the schema" posture this repo already
 * uses for e.g. self-follow (blocked by a 400 in userProfileRegistry.ts,
 * with the DB's own `follows_no_self_follow_check` as defense-in-depth
 * underneath it) — a DB CHECK is added here too, for the same
 * defense-in-depth reason.
 *
 * `creator_ratings` — one row per (rater, ratee) pair, `rating` a real
 * 1-5 star value (smallint, CHECK-constrained — defense-in-depth on top
 * of the request-layer zod `.int().min(1).max(5)` in
 * creatorRatingsSchemas.ts, which is the primary validation boundary,
 * same "DB check backs the zod schema" convention as `content_reactions`'
 * `reaction_type` CHECK). PRIMARY KEY on `(rater_user_id, ratee_user_id)`
 * — the composite unique constraint this task's own schema asked for,
 * expressed as a real PK rather than a separate uuid id + a unique
 * constraint alongside it: nothing else in this repo ever needs to
 * reference one specific rating row by a synthetic id, so a plain
 * composite PK is the simpler, sufficient choice — same precedent as
 * `world_poll_votes`/`saved_items`/`room_members`, all PK'd on their own
 * natural key tuple rather than carrying a redundant surrogate id.
 * `updated_at` is real and distinct from `created_at` — a person can
 * change their rating of someone (upsert semantics, see
 * `creatorRatingsService.ts`'s `upsertRating`), and `updated_at` is what
 * actually moves on that second write; `created_at` stays pinned to the
 * FIRST time this pair ever rated.
 *
 * `creator_ratings_no_self_rating_check` blocks a self-rating at the DB
 * layer too — defense-in-depth underneath `creatorRatingsRegistry.ts`'s
 * own 400 rejection, same two-layer pattern as the self-view check above
 * and this repo's existing `follows_no_self_follow_check`.
 *
 * Index on `ratee_user_id` alone (not just the PK, which is
 * rater-then-ratee-ordered and therefore not useful for "every rating
 * FOR this person") — this is the hot path
 * `userStatsService.ts`'s `recomputeVibeRating` and
 * `creatorRatingsService.ts`'s `getRatingSummary` both query on: "every
 * rating where ratee_user_id = this person".
 *
 * @param {import('node-pg-migrate').MigrationBuilder} pgm
 */
exports.up = (pgm) => {
  pgm.createTable("profile_view_dedup", {
    viewer_user_id: { type: "text", notNull: true },
    target_user_id: { type: "text", notNull: true },
    last_viewed_at: { type: "timestamptz", notNull: true, default: pgm.func("now()") },
  });
  pgm.addConstraint("profile_view_dedup", "profile_view_dedup_pkey", {
    primaryKey: ["viewer_user_id", "target_user_id"],
  });
  pgm.addConstraint("profile_view_dedup", "profile_view_dedup_no_self_view_check", {
    check: "viewer_user_id <> target_user_id",
  });

  pgm.createTable("creator_ratings", {
    rater_user_id: { type: "text", notNull: true },
    ratee_user_id: { type: "text", notNull: true },
    rating: { type: "smallint", notNull: true },
    created_at: { type: "timestamptz", notNull: true, default: pgm.func("now()") },
    updated_at: { type: "timestamptz", notNull: true, default: pgm.func("now()") },
  });
  pgm.addConstraint("creator_ratings", "creator_ratings_pkey", {
    primaryKey: ["rater_user_id", "ratee_user_id"],
  });
  pgm.addConstraint("creator_ratings", "creator_ratings_rating_range_check", {
    check: "rating >= 1 AND rating <= 5",
  });
  pgm.addConstraint("creator_ratings", "creator_ratings_no_self_rating_check", {
    check: "rater_user_id <> ratee_user_id",
  });
  pgm.createIndex("creator_ratings", "ratee_user_id");
};

exports.down = (pgm) => {
  pgm.dropTable("creator_ratings");
  pgm.dropTable("profile_view_dedup");
};
