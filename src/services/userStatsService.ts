// -----------------------------------------------------------------------------
// src/services/userStatsService.ts
//
// Engagement stats backend — Pulse Score, Blaze Run streak, badges, Daily
// Missions. Root cause (confirmed before this task, by reading main-app's
// src/lib/mock/achievementEngine.ts/mockBadges.ts in full): all of this was
// 100% fake — a `Math.random() > 0.6` progress simulator ticking every 10s,
// entirely disconnected from any real user activity. This file owns the
// real, atomic ledger src/userStatsRegistry.ts and the three existing
// content/reaction/comment registries (contentRegistry.ts,
// reactionsRegistry.ts, commentsRegistry.ts) all read/write.
//
// Every counter mutation goes through a single atomic SQL statement (an
// UPSERT, same "atomic, not read-then-write" discipline this repo already
// applies to poll-vote counting — server.ts's CAST_VOTE_SCRIPT — and Coin
// Wallet's creditCoins/debitCoins), never a read-then-write from a caller.
//
// `blaze_run_last_active_date`/`daily_mission_progress.mission_date` are
// plain Postgres `date` columns. Every query in this file that reads one
// back does so via `TO_CHAR(col, 'YYYY-MM-DD')`, and every query that writes
// one passes an explicit India-date 'YYYY-MM-DD' string (`utcDateString`
// below) — never relying on `pg`'s default DATE->JS-Date parsing (which
// constructs the Date in the Node process's LOCAL timezone). This is the
// exact class of bug worldPostsService.ts's combineEventDateTime hit once
// already (see that file's doc comment) and calendarService.ts's
// startOfUtcDay/safeUtcDateForYear were built specifically to avoid — same
// discipline, applied here from day one rather than needing a later fix.
//
// Confirmed against main-app source before choosing point values/badge
// thresholds/mission targets (achievementEngine.ts, mockBadges.ts,
// IdentityScreen.tsx's DailyMissionsCard) rather than guessed — see
// MISSION_DEFINITIONS and BADGE_THRESHOLDS below for exactly which real
// numbers were matched and why.
// -----------------------------------------------------------------------------

import { pool } from "../db/pool.js";
import type { PoolClient } from "pg";
import { logAudit } from "../logger.js";
import { userBadgesUnlockedTotal } from "../metrics/definitions.js";

// -----------------------------------------------------------------------------
// Shared date helpers — see this file's own module doc comment for why
// every date read/write goes through these, never pg's default DATE parser.
// -----------------------------------------------------------------------------

/** India date ('YYYY-MM-DD'): streaks and daily missions roll over at midnight India time, not 5:30 AM. */
function utcDateString(date: Date): string {
  return new Intl.DateTimeFormat("en-CA", { timeZone: "Asia/Kolkata", year: "numeric", month: "2-digit", day: "2-digit" }).format(date);
}

// -----------------------------------------------------------------------------
// Daily Missions — fixed, small set. Targets/reward amounts confirmed
// against main-app's real, already-displayed UI (achievementEngine.ts's
// getDailyMissions default seed + IdentityScreen.tsx's DailyMissionsCard,
// which renders `+{m.points} ⚡` per mission): m1 "Post content" (target 1,
// +50), m2 "Get 10 Pulses" (target 10, +30), m3 "Comment 5 times" (target 5,
// +20), m4 "Share a Vibe" (target 1, +40). This phase reuses those EXACT
// real numbers as the real payout — per this task's own instruction, so
// main-app's UI doesn't need to change its displayed numbers, just make
// them real — rather than picking new ones.
//
// `get_10_reactions` (this task's own literal mission-key name) is the real
// backing for the app's "Get 10 Pulses" mission: main-app's own version
// tracks `targetType: 'pulseScore'`, but reactions received are the one
// concrete, attributable real event that already grants pulse score to a
// content author (see PULSE_SCORE_POINTS below) — so counting reactions
// received (not raw pulse score earned from every source) is the real,
// non-gameable signal this mission actually measures.
// -----------------------------------------------------------------------------

export const MISSION_KEYS = ["post_content", "get_10_reactions", "comment_5_times", "share_a_vibe"] as const;
export type MissionKey = (typeof MISSION_KEYS)[number];

interface MissionDefinition {
  target: number;
  /** Coin reward paid out by POST /daily-missions/:missionKey/claim — matches the exact +N ⚡ value already shown in IdentityScreen.tsx's DailyMissionsCard. */
  rewardCoins: number;
}

export const MISSION_DEFINITIONS: Record<MissionKey, MissionDefinition> = {
  post_content: { target: 1, rewardCoins: 50 },
  get_10_reactions: { target: 10, rewardCoins: 30 },
  comment_5_times: { target: 5, rewardCoins: 20 },
  share_a_vibe: { target: 1, rewardCoins: 40 },
};

// -----------------------------------------------------------------------------
// Pulse Score — awarded per genuine real action. Point values are the
// small, clearly-commented ones this task's own instructions suggested
// (+10 post, +2 reaction received, +5 comment) — exact numbers matter less
// than having a real, auditable, non-arbitrary system; easy to tune later
// since every award flows through this one table.
// -----------------------------------------------------------------------------

export type PulseScoreReason = "post_content" | "share_a_vibe" | "reaction_received" | "comment_created" | "game_played";

/**
 * share_a_vibe uses the same value as post_content — creating a Vibe IS a
 * content-creation action, just one that also happens to count toward
 * the "Share a Vibe" mission instead of "Post content" (see
 * contentRegistry.ts's POST /vibes call site).
 *
 * `game_played` (real solo-game score persistence,
 * src/services/gamesService.ts's `submitScore`) is the one entry in this
 * table that ISN'T actually read by awardPulseScore for that reason —
 * gamesService.ts always passes an explicit `points` override
 * (config.gamesReward.pulseScorePoints, env-tunable via
 * GAMES_PULSE_SCORE_POINTS) instead, since that reward amount is a
 * documented, zero-hardcoded-values config value for that feature, not a
 * fixed constant like every other reason here. The `3` below only exists
 * so this Record's type (`Record<PulseScoreReason, number>`, not
 * `Partial`) stays satisfied, and matches config.ts's own default so the
 * two don't visibly disagree if ever read directly.
 */
export const PULSE_SCORE_POINTS: Record<PulseScoreReason, number> = {
  post_content: 10,
  share_a_vibe: 10,
  reaction_received: 2,
  comment_created: 5,
  game_played: 3,
};

/** Which daily mission (if any) a given award reason bumps progress on — see this file's module doc comment for why `reaction_received`/`comment_created` don't map 1:1 by name onto their mission_key. */
const MISSION_KEY_BY_REASON: Partial<Record<PulseScoreReason, MissionKey>> = {
  post_content: "post_content",
  share_a_vibe: "share_a_vibe",
  reaction_received: "get_10_reactions",
  comment_created: "comment_5_times",
};

// -----------------------------------------------------------------------------
// Badges — DELIBERATELY a small, fixed 5-value set (not main-app's full
// ~20-badge roster) — this task's own explicit "keep the badge rule set
// intentionally small" instruction. Thresholds matched from mockBadges.ts's
// REAL calculateBadges thresholds, not invented, EXCEPT `loved` — see the
// correction below.
//   flame_creator: pulse_score >= 2,000
//   blaze_creator: pulse_score >= 5,000
//   week_warrior:  blaze_run_days >= 7
//   10k_squad:     REAL follower count (`follows` table, migration
//                  1734000000000) >= 10,000 — NOT mockBadges.ts's fake
//                  per-account hash. CONFIRMED real, unchanged by this
//                  pass — checkAndUnlockBadges below already joins against
//                  a live `COUNT(*) FROM follows WHERE followee_id = $1`,
//                  never a placeholder.
//   loved:         CORRECTED by this pass (Phase 8B follow-up — real Vibe
//                  Rating feature). The engagement-stats migration's
//                  original 9.0 threshold assumed main-app's OLD static,
//                  never-rated "vibe_rating: 9.1" display value, which was
//                  on a 0-10 scale. The real "rate a creator" feature this
//                  pass adds (creatorRatingsRegistry.ts,
//                  migration 1734800000000) is a genuine 1-5 star rating —
//                  a 9.0-out-of-10 threshold would be UNREACHABLE on a 1-5
//                  scale (max possible average is 5.0). Corrected to
//                  4.5/5 — a real, meaningfully-high bar (90% of the old
//                  9.0-out-of-10 threshold's own strictness, scaled to the
//                  real 1-5 range) — AND a new minimum sample-size gate
//                  (LOVED_MIN_RATING_COUNT, see below) that did not exist
//                  before this pass: a single 5-star rating from one
//                  friend average-of-1 would previously have qualified
//                  (average >= 9.0 was checked with no count floor beyond
//                  `> 0`), which is not a meaningful "the community loves
//                  this creator" signal. Both numbers are deliberately
//                  small, named constants (not inlined) so they're easy to
//                  audit/tune later, same discipline as every other
//                  threshold in this table.
// -----------------------------------------------------------------------------

export const BADGE_KEYS = ["week_warrior", "loved", "10k_squad", "flame_creator", "blaze_creator"] as const;
export type BadgeKey = (typeof BADGE_KEYS)[number];

/** See the `loved` entry in this file's module doc comment above for why this is 4.5 (a 1-5 scale), not the engagement-stats migration's original 9.0 (a 0-10 scale that predates the real rating feature). */
const LOVED_MIN_AVERAGE_RATING = 4.5;
/** New in this pass — a minimum real-rating sample size, so one friend's single 5-star tap can't unlock this badge. */
const LOVED_MIN_RATING_COUNT = 10;

const BADGE_THRESHOLDS = {
  flame_creator: 2_000,
  blaze_creator: 5_000,
  week_warrior: 7,
  loved: LOVED_MIN_AVERAGE_RATING,
  "10k_squad": 10_000,
} as const;

// -----------------------------------------------------------------------------
// Row shapes
// -----------------------------------------------------------------------------

interface UserStatsDbRow {
  user_id: string;
  pulse_score: string; // bigint as string
  blaze_run_days: number;
  profile_views: string;
  vibe_rating_sum: string;
  vibe_rating_count: string;
  updated_at: string;
}

interface MissionProgressDbRow {
  user_id: string;
  mission_key: MissionKey;
  progress: number;
  target: number;
  completed: boolean;
  claimed: boolean;
}

export interface MissionProgress {
  missionKey: MissionKey;
  progress: number;
  target: number;
  completed: boolean;
  claimed: boolean;
  rewardCoins: number;
}

function mapMissionRow(row: MissionProgressDbRow): MissionProgress {
  return {
    missionKey: row.mission_key,
    progress: row.progress,
    target: row.target,
    completed: row.completed,
    claimed: row.claimed,
    rewardCoins: MISSION_DEFINITIONS[row.mission_key].rewardCoins,
  };
}

// -----------------------------------------------------------------------------
// checkAndUnlockBadges — real thresholds, see BADGE_THRESHOLDS above. Reads
// fresh, current values (including a live follower count, never cached)
// so this is always evaluated against genuinely current state, not a
// snapshot that could go stale. Race-safe via a single bulk
// `INSERT ... ON CONFLICT DO NOTHING RETURNING` (unnest over the
// qualifying set) — concurrent calls for the same user can't both report
// the same badge as "newly unlocked."
// -----------------------------------------------------------------------------

export async function checkAndUnlockBadges(userId: string): Promise<BadgeKey[]> {
  const statsResult = await pool.query<UserStatsDbRow>(`SELECT * FROM user_stats WHERE user_id = $1`, [userId]);
  const stats = statsResult.rows[0];
  if (!stats) return [];

  const followerCountResult = await pool.query<{ count: string }>(`SELECT COUNT(*)::bigint AS count FROM follows WHERE followee_id = $1`, [
    userId,
  ]);
  const followerCount = Number(followerCountResult.rows[0]?.count ?? 0);

  const pulseScore = Number(stats.pulse_score);
  const blazeRunDays = stats.blaze_run_days;
  const vibeRatingCount = Number(stats.vibe_rating_count);
  const vibeRatingAvg = vibeRatingCount > 0 ? Number(stats.vibe_rating_sum) / vibeRatingCount : null;

  const qualifying: BadgeKey[] = [];
  if (pulseScore >= BADGE_THRESHOLDS.flame_creator) qualifying.push("flame_creator");
  if (pulseScore >= BADGE_THRESHOLDS.blaze_creator) qualifying.push("blaze_creator");
  if (blazeRunDays >= BADGE_THRESHOLDS.week_warrior) qualifying.push("week_warrior");
  if (vibeRatingCount >= LOVED_MIN_RATING_COUNT && vibeRatingAvg !== null && vibeRatingAvg >= BADGE_THRESHOLDS.loved) qualifying.push("loved");
  if (followerCount >= BADGE_THRESHOLDS["10k_squad"]) qualifying.push("10k_squad");

  if (qualifying.length === 0) return [];

  const result = await pool.query<{ badge_key: BadgeKey }>(
    `INSERT INTO user_badges (user_id, badge_key)
     SELECT $1, u.badge_key FROM unnest($2::text[]) AS u(badge_key)
     ON CONFLICT (user_id, badge_key) DO NOTHING
     RETURNING badge_key`,
    [userId, qualifying],
  );

  const newBadges = result.rows.map((r) => r.badge_key);
  if (newBadges.length > 0) {
    for (const badgeKey of newBadges) {
      userBadgesUnlockedTotal.inc({ badge_key: badgeKey });
    }
    logAudit("badges_unlocked", { actorUserId: userId, badges: newBadges }, true);
  }
  return newBadges;
}

// -----------------------------------------------------------------------------
// recordProfileView — called from userProfileRegistry.ts's GET
// /users/:username, AFTER a real profile lookup succeeds, and only when
// the viewer isn't the profile owner (viewing your own profile shouldn't
// inflate your own view count — filtered at the call site, before this
// function is ever invoked).
//
// Same dedup approach as contentViewsService.ts's recordView, reused here
// deliberately for consistency (this task's own explicit instruction) —
// see migration 1734800000000's doc comment for the full design. A single
// atomic conditional UPSERT against profile_view_dedup: `INSERT ... ON
// CONFLICT (viewer_user_id, target_user_id) DO UPDATE SET last_viewed_at
// = now() WHERE profile_view_dedup.last_viewed_at < now() - interval '24
// hours'` only "wins" on a genuinely first-ever view of this profile by
// this viewer, or one more than 24h after the last counted view — so one
// person refreshing the same profile 100 times inflates nothing. Only on
// a win does this go on to atomically UPSERT user_stats.profile_views +=
// 1 — never a read-then-write.
// -----------------------------------------------------------------------------

export interface RecordProfileViewResult {
  /** false when this view fell inside the same viewer's existing 24h dedup window for this profile — profile_views was NOT incremented. */
  counted: boolean;
}

export async function recordProfileView(viewerUserId: string, targetUserId: string): Promise<RecordProfileViewResult> {
  // Defense-in-depth — the real gate is the call site (userProfileRegistry.ts
  // never calls this for a self-view), and the migration's own
  // profile_view_dedup_no_self_view_check CHECK constraint would reject
  // this INSERT anyway. Short-circuiting here avoids a doomed round trip.
  if (viewerUserId === targetUserId) return { counted: false };

  const dedupResult = await pool.query(
    `INSERT INTO profile_view_dedup (viewer_user_id, target_user_id, last_viewed_at)
     VALUES ($1, $2, now())
     ON CONFLICT (viewer_user_id, target_user_id)
     DO UPDATE SET last_viewed_at = now()
     WHERE profile_view_dedup.last_viewed_at < now() - interval '24 hours'
     RETURNING viewer_user_id`,
    [viewerUserId, targetUserId],
  );
  if (dedupResult.rowCount === 0) return { counted: false };

  await pool.query(
    `INSERT INTO user_stats (user_id, profile_views, updated_at)
     VALUES ($1, 1, now())
     ON CONFLICT (user_id) DO UPDATE SET
       profile_views = user_stats.profile_views + 1,
       updated_at = now()`,
    [targetUserId],
  );
  // Improvements round 8 (IDN-I15): the same counted view, by day (UTC).
  await pool.query(
    `INSERT INTO profile_view_daily (user_id, day, views) VALUES ($1, (now() AT TIME ZONE 'UTC')::date, 1)
     ON CONFLICT (user_id, day) DO UPDATE SET views = profile_view_daily.views + 1`,
    [targetUserId],
  );
  return { counted: true };
}

export interface ProfileViewDay {
  /** YYYY-MM-DD (UTC). */
  day: string;
  views: number;
}

/**
 * Improvements round 8 (IDN-I15): your profile views for each of the last
 * `days` days (UTC), oldest first, with 0 for quiet days. Only counts views
 * from the day this started being recorded.
 */
export async function getProfileViewsByDay(userId: string, days = 7): Promise<ProfileViewDay[]> {
  const n = Math.min(Math.max(Math.floor(days), 1), 30);
  const r = await pool.query<{ day: string; views: number }>(
    `SELECT to_char(d::date, 'YYYY-MM-DD') AS day, COALESCE(v.views, 0)::int AS views
       FROM generate_series((now() AT TIME ZONE 'UTC')::date - ($2::int - 1), (now() AT TIME ZONE 'UTC')::date, interval '1 day') AS d
       LEFT JOIN profile_view_daily v ON v.user_id = $1 AND v.day = d::date
      ORDER BY d`,
    [userId, n],
  );
  return r.rows.map((row) => ({ day: row.day, views: Number(row.views) }));
}

// -----------------------------------------------------------------------------
// recomputeVibeRating — the real trigger the engagement-stats migration's
// vibe_rating_sum/vibe_rating_count columns were left waiting for (see
// that migration's doc comment). Called by creatorRatingsService.ts after
// every create/update/delete of a creator_ratings row for a given ratee.
//
// Recomputes from creator_ratings — the actual source of truth — rather
// than incrementally patching sum/count in place, per this task's own
// explicit instruction: a rating can CHANGE value (upsert, not just
// insert), so "add the new value, subtract the old one" would need to
// know the old value at every call site; a single fresh aggregate is both
// simpler and can never drift out of sync with the real rows. The
// aggregate SELECT (no GROUP BY, so it always returns exactly one row,
// even for a ratee with zero ratings — COALESCE'd to 0) means this is one
// atomic INSERT ... SELECT ... ON CONFLICT DO UPDATE statement, never a
// separate read followed by a write.
// -----------------------------------------------------------------------------

export async function recomputeVibeRating(rateeUserId: string): Promise<{ sum: number; count: number }> {
  const result = await pool.query<{ vibe_rating_sum: string; vibe_rating_count: string }>(
    `INSERT INTO user_stats (user_id, vibe_rating_sum, vibe_rating_count, updated_at)
     SELECT $1, COALESCE(SUM(rating), 0), COUNT(*), now()
     FROM creator_ratings WHERE ratee_user_id = $1
     ON CONFLICT (user_id) DO UPDATE SET
       vibe_rating_sum = EXCLUDED.vibe_rating_sum,
       vibe_rating_count = EXCLUDED.vibe_rating_count,
       updated_at = now()
     RETURNING vibe_rating_sum, vibe_rating_count`,
    [rateeUserId],
  );
  const row = result.rows[0];
  const sum = Number(row.vibe_rating_sum);
  const count = Number(row.vibe_rating_count);

  // A rating change can move a user across the 'loved' threshold in
  // either direction — re-evaluated here (not just on pulse-score/
  // blaze-run events) so a genuinely-qualifying creator unlocks it the
  // moment their rating average crosses the bar, not only the next time
  // some UNRELATED action happens to call checkAndUnlockBadges.
  await checkAndUnlockBadges(rateeUserId);

  return { sum, count };
}

// -----------------------------------------------------------------------------
// awardPulseScore — called from contentRegistry.ts (post/spark/vibe
// create), reactionsRegistry.ts (reaction set, genuinely new reaction
// only), commentsRegistry.ts (comment create). Atomic UPSERT for
// pulse_score, plus (when `reason` maps to a mission) an atomic UPSERT
// bumping that mission's progress by exactly 1 — both inside one
// transaction so a crash between them can't leave one written without the
// other. checkAndUnlockBadges runs AFTER commit (its own separate,
// independently atomic statement — see that function's own doc comment)
// so it always evaluates against the just-updated pulse_score.
// -----------------------------------------------------------------------------

export interface AwardPulseScoreResult {
  pulseScore: number;
  missionUpdate: MissionProgress | null;
  newBadges: BadgeKey[];
}

/**
 * `explicitPoints`, when given, overrides `PULSE_SCORE_POINTS[reason]` —
 * added for gamesService.ts's `submitScore`, which awards a real,
 * env-configurable amount (`config.gamesReward.pulseScorePoints`) rather
 * than one of this file's own hardcoded constants. Every other existing
 * caller (contentRegistry.ts, reactionsRegistry.ts, commentsRegistry.ts)
 * omits this argument and gets the unchanged, original behavior.
 */
export async function awardPulseScore(
  userId: string,
  reason: PulseScoreReason,
  explicitPoints?: number,
): Promise<AwardPulseScoreResult> {
  const points = explicitPoints ?? PULSE_SCORE_POINTS[reason];
  const missionKey = MISSION_KEY_BY_REASON[reason];
  const todayStr = utcDateString(new Date());

  const client: PoolClient = await pool.connect();
  let pulseScore: number;
  let missionUpdate: MissionProgress | null = null;
  try {
    await client.query("BEGIN");

    const statsResult = await client.query<UserStatsDbRow>(
      `INSERT INTO user_stats (user_id, pulse_score, updated_at)
       VALUES ($1, $2, now())
       ON CONFLICT (user_id) DO UPDATE SET
         pulse_score = user_stats.pulse_score + EXCLUDED.pulse_score,
         updated_at = now()
       RETURNING pulse_score`,
      [userId, points],
    );
    pulseScore = Number(statsResult.rows[0].pulse_score);

    if (missionKey) {
      const target = MISSION_DEFINITIONS[missionKey].target;
      const missionResult = await client.query<MissionProgressDbRow>(
        `INSERT INTO daily_mission_progress (user_id, mission_date, mission_key, progress, target, completed)
         VALUES ($1, $2::date, $3, LEAST(1, $4), $4, LEAST(1, $4) >= $4)
         ON CONFLICT (user_id, mission_date, mission_key) DO UPDATE SET
           progress = LEAST(daily_mission_progress.progress + 1, daily_mission_progress.target),
           completed = (daily_mission_progress.progress + 1) >= daily_mission_progress.target
         RETURNING *`,
        [userId, todayStr, missionKey, target],
      );
      missionUpdate = mapMissionRow(missionResult.rows[0]);
    }

    await client.query("COMMIT");
  } catch (err) {
    await client.query("ROLLBACK");
    throw err;
  } finally {
    client.release();
  }

  logAudit("pulse_score_awarded", { actorUserId: userId, reason, points, pulseScore }, true);
  const newBadges = await checkAndUnlockBadges(userId);
  return { pulseScore, missionUpdate, newBadges };
}

// -----------------------------------------------------------------------------
// recordDailyActivity — called once per real WS connection open
// (server.ts's wss.on("connection"), alongside the existing setPresence
// call). Single atomic UPSERT: Postgres's own row-level lock on the UPSERT
// serializes concurrent calls for the same user (e.g. multiple devices
// connecting at once) — never a read-then-write, so two overlapping calls
// can't race and produce a wrong streak.
//
// `blaze_run_last_active_date = ($2::date - 1)` uses plain date-minus-
// integer arithmetic (returns a `date`, no timezone/interval ambiguity) —
// deliberately not `- INTERVAL '1 day'`, which would return a timestamp
// and rely on an implicit cast for the equality comparison to hold.
//
// The "AT RISK" concept main-app's client already displays (streak about
// to break) is NOT stored here as a separate mutable flag — it's computed
// purely from blaze_run_last_active_date vs. today/yesterday at READ time
// (see getUserStatsSummary's isAtRisk below), matching this task's own
// explicit instruction.
// -----------------------------------------------------------------------------

export async function recordDailyActivity(userId: string): Promise<{ blazeRunDays: number }> {
  const todayStr = utcDateString(new Date());
  const result = await pool.query<{ blaze_run_days: number }>(
    `INSERT INTO user_stats (user_id, blaze_run_days, blaze_run_last_active_date, updated_at)
     VALUES ($1, 1, $2::date, now())
     ON CONFLICT (user_id) DO UPDATE SET
       blaze_run_days = CASE
         WHEN user_stats.blaze_run_last_active_date = $2::date THEN user_stats.blaze_run_days
         WHEN user_stats.blaze_run_last_active_date = ($2::date - 1) THEN user_stats.blaze_run_days + 1
         ELSE 1
       END,
       blaze_run_last_active_date = $2::date,
       updated_at = now()
     RETURNING blaze_run_days`,
    [userId, todayStr],
  );
  return { blazeRunDays: result.rows[0].blaze_run_days };
}

// -----------------------------------------------------------------------------
// Read — GET /user-stats/me
// -----------------------------------------------------------------------------

export interface UserStatsSummary {
  pulseScore: number;
  /** Null until the person has some Pulse (Low TRM-B18): with 0 Pulse everyone ties, so a number like #3 would mislead. */
  rank: number | null;
  blazeRunDays: number;
  isAtRisk: boolean;
  badges: BadgeKey[];
  profileViews: number;
  /** Real vibe_rating_sum / vibe_rating_count, or null when vibe_rating_count is 0 — this task's own explicit "do not show a fake default rating" instruction. The client should render "Not yet rated" for null, never a fabricated number (replacing the old hardcoded 9.1 this field previously stood in for). */
  averageRating: number | null;
  totalRatings: number;
}

/**
 * `rank` is a live `COUNT(*) FROM user_stats WHERE pulse_score > mine`
 * query — real, but O(n) over every user with a user_stats row. Fine at
 * this app's current scale; a very large user base would need a cached/
 * materialized leaderboard instead of recomputing this on every request —
 * flagged here rather than silently left as an unbounded scale concern
 * nobody wrote down (same "flag now, revisit if it ever matters" posture
 * this repo already applies to discoverService.ts's ILIKE-only search).
 */
export async function getUserStatsSummary(userId: string): Promise<UserStatsSummary> {
  const statsResult = await pool.query<{
    pulse_score: string;
    blaze_run_days: number;
    last_active_date: string | null;
    profile_views: string;
    vibe_rating_sum: string;
    vibe_rating_count: string;
  }>(
    `SELECT pulse_score, blaze_run_days, TO_CHAR(blaze_run_last_active_date, 'YYYY-MM-DD') AS last_active_date,
            profile_views, vibe_rating_sum, vibe_rating_count
     FROM user_stats WHERE user_id = $1`,
    [userId],
  );
  const row = statsResult.rows[0];
  const pulseScore = row ? Number(row.pulse_score) : 0;
  const blazeRunDays = row ? row.blaze_run_days : 0;
  const lastActiveDate = row ? row.last_active_date : null;
  const profileViews = row ? Number(row.profile_views) : 0;
  const totalRatings = row ? Number(row.vibe_rating_count) : 0;
  const averageRating = totalRatings > 0 ? Number(row!.vibe_rating_sum) / totalRatings : null;

  let rank: number | null = null;
  if (pulseScore > 0) {
    const rankResult = await pool.query<{ higher_count: string }>(`SELECT COUNT(*)::bigint AS higher_count FROM user_stats WHERE pulse_score > $1`, [
      pulseScore,
    ]);
    rank = Number(rankResult.rows[0]?.higher_count ?? 0) + 1;
  }

  const todayStr = utcDateString(new Date());
  const yesterdayStr = utcDateString(new Date(Date.now() - 86_400_000));
  const isAtRisk = lastActiveDate === yesterdayStr && lastActiveDate !== todayStr;

  const badgesResult = await pool.query<{ badge_key: BadgeKey }>(`SELECT badge_key FROM user_badges WHERE user_id = $1 ORDER BY unlocked_at ASC`, [
    userId,
  ]);

  return {
    pulseScore,
    rank,
    blazeRunDays,
    isAtRisk,
    badges: badgesResult.rows.map((r) => r.badge_key),
    profileViews,
    averageRating,
    totalRatings,
  };
}

// -----------------------------------------------------------------------------
// Read/seed — GET /daily-missions. Upserts fresh progress=0 rows for
// today's date if none exist yet for this user — the "resets daily"
// behavior — via one bulk `unnest`-driven INSERT sourced directly from
// MISSION_DEFINITIONS (never a second, hand-copied literal list that could
// drift out of sync with the targets awardPulseScore itself uses).
// -----------------------------------------------------------------------------

export async function getTodayMissions(userId: string): Promise<MissionProgress[]> {
  const todayStr = utcDateString(new Date());
  const missionKeys = Object.keys(MISSION_DEFINITIONS) as MissionKey[];
  const targets = missionKeys.map((key) => MISSION_DEFINITIONS[key].target);

  await pool.query(
    `INSERT INTO daily_mission_progress (user_id, mission_date, mission_key, progress, target, completed)
     SELECT $1, $2::date, u.mission_key, 0, u.target, false
     FROM unnest($3::text[], $4::int[]) AS u(mission_key, target)
     ON CONFLICT (user_id, mission_date, mission_key) DO NOTHING`,
    [userId, todayStr, missionKeys, targets],
  );

  const result = await pool.query<MissionProgressDbRow>(
    `SELECT * FROM daily_mission_progress WHERE user_id = $1 AND mission_date = $2::date ORDER BY mission_key`,
    [userId, todayStr],
  );
  return result.rows.map(mapMissionRow);
}

// -----------------------------------------------------------------------------
// Write — POST /daily-missions/:missionKey/claim
// -----------------------------------------------------------------------------

export type ClaimMissionOutcome =
  | { outcome: "claimed"; coinsCredited: number; balance: { balance: number; totalEarned: number; totalSpent: number } }
  | { outcome: "not_found" }
  | { outcome: "not_completed" }
  | { outcome: "already_claimed" };

/**
 * Marks today's mission row claimed (guarded by `completed = true AND
 * claimed = false`, so a double-claim race loses the UPDATE and is
 * reported as `already_claimed`), THEN credits coins via
 * coinsService.ts's creditCoins — a SEPARATE, independently-committed
 * step, same cross-service-boundary sequencing already established by
 * paymentsRegistry.ts's POST /payments/verify -> maybeCreditCoinPackPurchase
 * (mark-paid commits first, credit happens after — see that file's own
 * doc comment for why a full single cross-table transaction isn't used
 * here either). The mark-claimed UPDATE is what actually prevents a
 * double-payout under concurrent claim attempts; coin crediting itself is
 * a pure additive that cannot fail for valid input.
 */
export async function claimMission(userId: string, missionKey: MissionKey): Promise<ClaimMissionOutcome> {
  // Imported lazily (not at module top) to avoid a circular import —
  // coinsService.ts has no reason to import back from this file.
  const { creditCoinsTx, noteCoinsCredited } = await import("./coinsService.js");
  const todayStr = utcDateString(new Date());
  const rewardCoins = MISSION_DEFINITIONS[missionKey].rewardCoins;
  const reason = `daily_mission_${missionKey}`;

  // Medium round 10 (COI-B06): marking the mission claimed and paying its
  // coins now commit together, so a crash can't leave it claimed and unpaid.
  const client = await pool.connect();
  let balance: Awaited<ReturnType<typeof creditCoinsTx>> | null = null;
  try {
    await client.query("BEGIN");
    const updateResult = await client.query<MissionProgressDbRow>(
      `UPDATE daily_mission_progress SET claimed = true
       WHERE user_id = $1 AND mission_date = $2::date AND mission_key = $3 AND completed = true AND claimed = false
       RETURNING *`,
      [userId, todayStr, missionKey],
    );
    if ((updateResult.rowCount ?? 0) > 0) balance = await creditCoinsTx(client, userId, rewardCoins, reason);
    await client.query("COMMIT");
  } catch (err) {
    await client.query("ROLLBACK").catch(() => {});
    throw err;
  } finally {
    client.release();
  }

  if (!balance) {
    const existing = await pool.query<MissionProgressDbRow>(
      `SELECT * FROM daily_mission_progress WHERE user_id = $1 AND mission_date = $2::date AND mission_key = $3`,
      [userId, todayStr, missionKey],
    );
    const row = existing.rows[0];
    if (!row) return { outcome: "not_found" };
    if (row.claimed) return { outcome: "already_claimed" };
    return { outcome: "not_completed" };
  }

  noteCoinsCredited(userId, rewardCoins, reason);
  logAudit("daily_mission_claimed", { actorUserId: userId, missionKey, rewardCoins }, true);
  return { outcome: "claimed", coinsCredited: rewardCoins, balance };
}
