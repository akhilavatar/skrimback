// -----------------------------------------------------------------------------
// src/services/creatorRatingsService.ts
//
// Real data layer behind src/creatorRatingsRegistry.ts's POST/GET/DELETE
// /creator-ratings/:userId (migration
// 1734800000000_profile-views-and-creator-ratings.cjs: creator_ratings).
// See that migration's doc comment for the schema design rationale.
//
// This is the real "rate a creator" trigger the engagement-stats
// migration's vibe_rating_sum/vibe_rating_count columns were left waiting
// for — every write here calls straight through to
// userStatsService.ts's recomputeVibeRating, which is the single place
// user_stats' cached aggregate (and, downstream of that, the 'loved'
// badge check) gets kept in sync with this table, the real source of
// truth. This module never duplicates that aggregation logic itself.
// -----------------------------------------------------------------------------

import { pool } from "../db/pool.js";
import { recomputeVibeRating } from "./userStatsService.js";

export interface RatingSummary {
  averageRating: number | null;
  totalRatings: number;
  /** Whatever the CALLER has rated this person, or null if they never have — lets the client show "you rated this creator 4 stars" vs. a blank rating widget. */
  myRating: number | null;
}

// -----------------------------------------------------------------------------
// Write — POST /creator-ratings/:userId
// -----------------------------------------------------------------------------

/**
 * Upsert semantics — rating again just updates the existing (rater, ratee)
 * row (the migration's own composite PK is what makes this a single
 * atomic statement rather than a separate exists-check). After the write
 * commits, `recomputeVibeRating` re-derives user_stats' cached sum/count
 * from a fresh aggregate over every real row for this ratee — never an
 * incremental patch, since a rating can CHANGE value on update, not just
 * be freshly added (see that function's own doc comment).
 */
export async function upsertRating(raterUserId: string, rateeUserId: string, rating: number): Promise<RatingSummary> {
  await pool.query(
    `INSERT INTO creator_ratings (rater_user_id, ratee_user_id, rating, created_at, updated_at)
     VALUES ($1, $2, $3, now(), now())
     ON CONFLICT (rater_user_id, ratee_user_id) DO UPDATE SET
       rating = EXCLUDED.rating,
       updated_at = now()`,
    [raterUserId, rateeUserId, rating],
  );
  const { sum, count } = await recomputeVibeRating(rateeUserId);
  return {
    averageRating: count > 0 ? sum / count : null,
    totalRatings: count,
    myRating: rating,
  };
}

// -----------------------------------------------------------------------------
// Write — DELETE /creator-ratings/:userId
// -----------------------------------------------------------------------------

/** Idempotent — removing a rating that doesn't exist is not an error, same convention as reactionsService.ts's removeReaction. Recomputes the aggregate afterward regardless (a no-op recompute when nothing was actually removed, harmless). */
export async function removeRating(raterUserId: string, rateeUserId: string): Promise<RatingSummary> {
  await pool.query(`DELETE FROM creator_ratings WHERE rater_user_id = $1 AND ratee_user_id = $2`, [raterUserId, rateeUserId]);
  const { sum, count } = await recomputeVibeRating(rateeUserId);
  return {
    averageRating: count > 0 ? sum / count : null,
    totalRatings: count,
    myRating: null,
  };
}

// -----------------------------------------------------------------------------
// Read — GET /creator-ratings/:userId
// -----------------------------------------------------------------------------

/**
 * `averageRating`/`totalRatings` are read from user_stats — the cached
 * aggregate `recomputeVibeRating` keeps in sync on every write/delete
 * above — rather than re-aggregating creator_ratings live on every read,
 * since that cache is already the same real number
 * GET /user-stats/me and checkAndUnlockBadges both rely on; a second,
 * independent aggregation here would just be duplicate logic computing
 * the identical value. `myRating` is a direct, cheap point lookup against
 * the real source-of-truth table (not cached anywhere) since there's
 * nothing to cache for a single (rater, ratee) pair.
 */
export async function getRatingSummary(targetUserId: string, callerUserId: string): Promise<RatingSummary> {
  const statsResult = await pool.query<{ vibe_rating_sum: string; vibe_rating_count: string }>(
    `SELECT vibe_rating_sum, vibe_rating_count FROM user_stats WHERE user_id = $1`,
    [targetUserId],
  );
  const statsRow = statsResult.rows[0];
  const totalRatings = statsRow ? Number(statsRow.vibe_rating_count) : 0;
  const averageRating = totalRatings > 0 ? Number(statsRow!.vibe_rating_sum) / totalRatings : null;

  const myRatingResult = await pool.query<{ rating: number }>(
    `SELECT rating FROM creator_ratings WHERE rater_user_id = $1 AND ratee_user_id = $2`,
    [callerUserId, targetUserId],
  );

  return {
    averageRating,
    totalRatings,
    myRating: myRatingResult.rows[0]?.rating ?? null,
  };
}
