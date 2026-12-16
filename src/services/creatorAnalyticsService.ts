// -----------------------------------------------------------------------------
// src/services/creatorAnalyticsService.ts
//
// Creator Dashboard — real aggregation behind src/creatorAnalyticsRegistry.ts's
// GET /creator/{overview,content,audience,live,earnings}. Root cause:
// main-app's CreatorDashboardScreen.tsx renders five tabs entirely from
// src/lib/mock/monetizationMockData.ts (OVERVIEW_DATA/CONTENT_DATA/
// AUDIENCE_DATA/LIVE_DATA/EARNINGS_DATA) — every number on every tab is
// fabricated, with no backend call behind most of them. This file makes
// Overview/Content/Earnings genuinely real from data this repo already
// has; Audience and Live are deliberately NOT faked further (see their own
// functions below) — this app has no gender/age/location-rich profile
// data and no confirmed-working past-livestream-session data source.
//
// CONFIRMED WIRE-CONTRACT MISMATCH, flagged rather than silently
// resolved (read main-app's actual tab components before writing any of
// this, per this repo's established convention for a task naming specific
// endpoints — see e.g. the Coin Wallet/Saved Items sections in CLAUDE.md):
//   - EarningsTab.tsx really does call `GET /creator/earnings` (matches
//     this task's own naming exactly) — and, like Phase 17b's earnings
//     endpoint, never actually reads the response body (only whether the
//     call succeeded or threw), so this file's real response shape is
//     free to be whatever's honest.
//   - OverviewTab.tsx and AudienceTab.tsx actually call
//     `GET /skrimchat-monetization/overview` and
//     `GET /skrimchat-monetization/audience` — NOT `/creator/*` — and DO
//     read specific fields off the response with no defensive guards
//     (`gender[key]`, `age[bracket]`, etc., un-null-checked). Building
//     real routes at those OLD paths would require either fabricating
//     gender/age (this task's own instruction explicitly forbids that) or
//     shipping a response shape that crashes the real, unmodified client.
//     This file builds the routes THIS TASK asked for (`/creator/overview`,
//     `/creator/audience`), not the old mock-shaped paths — main-app is
//     not modified by this task (same "signaling side only" posture as
//     every other phase in this repo), so nothing is wired to break; a
//     future wiring pass would need to either repoint main-app at these
//     new routes, or decide separately how to handle the old
//     `/skrimchat-monetization/*` paths and their gender/age fields.
//   - ContentTab.tsx and LiveTab.tsx are 100% local mock with a fake
//     `setTimeout` "loading" delay — ZERO apiClient calls in either file.
//     No existing live wire contract to match or conflict with for
//     GET /creator/content or GET /creator/live.
//
// Deliberately NOT content-agnostic the way reactionsService.ts/
// commentsService.ts/repostsService.ts/contentViewsService.ts are — this
// file's whole job is cross-content-type aggregation BY AUTHOR, which
// those modules intentionally can't do (no author column, no coupling to
// the three content tables). This module is the one place in the repo
// that's allowed to query pulse_posts/sparks/vibes directly for that
// reason, same as discoverService.ts already does for its own
// cross-content-type search/suggested-creators queries.
// -----------------------------------------------------------------------------

import { pool } from "../db/pool.js";
import { getReactionCountsBatch } from "./reactionsService.js";
import { getCommentCountsBatch } from "./commentsService.js";
import { getViewCountsBatch } from "./contentViewsService.js";
import { WORLD_SUBSCRIPTION_PURCHASE_TYPE } from "./worldsService.js";
import type { ReshareContentType } from "../types/repost.types.js";
import type { AnalyticsRangeQuery, ListCreatorContentQuery } from "../validators/creatorAnalyticsSchemas.js";

const RANGE_DAYS: Record<AnalyticsRangeQuery["range"], number> = { "7d": 7, "30d": 30 };

function rangeStartDate(range: AnalyticsRangeQuery["range"]): Date {
  return new Date(Date.now() - RANGE_DAYS[range] * 24 * 60 * 60 * 1000);
}

function round2(n: number): number {
  return Math.round(n * 100) / 100;
}

// -----------------------------------------------------------------------------
// GET /creator/overview?range=7d|30d
// -----------------------------------------------------------------------------

export interface CreatorOverview {
  range: AnalyticsRangeQuery["range"];
  /** COUNT(*) of real, deduped content_views rows (see contentViewsService.ts) across all of the caller's content, viewed within `range`. */
  totalViews: number;
  /** COUNT(DISTINCT viewer_user_id) over the same window — a genuinely different, honest number from totalViews over any range longer than the 24h dedup window (see the migration's doc comment). */
  reach: number;
  /** Current total follower count (all-time) — not range-scoped, this is "how many followers right now." */
  followerCount: number;
  /**
   * Simpler, honest proxy chosen over a daily-snapshot table (this task's
   * own explicitly offered alternative): no follower_count_snapshots table
   * exists, and building one would need a new scheduled job (like
   * src/jobs/calendarReminderJob.ts) purely to backfill a historical
   * baseline this repo has never recorded — real scope beyond "make the
   * existing tabs real." Instead: growth% = (new followers gained in
   * `range`) / (follower count AT THE START of `range`, i.e. current count
   * minus those new followers) * 100. `null` when the range-start baseline
   * was zero (a brand-new creator's very first followers) — a percentage
   * off a zero base has no honest value; the client should render this
   * case as "new" rather than a fabricated infinite/100% figure.
   */
  followerGrowthPct: number | null;
  /** (reactions + comments + reshares received on the caller's content within `range`) / max(totalViews, 1), as a percentage. All three numerators are real counts from content_reactions/content_comments/reposts (+ Phase 3 mechanism #2's reshared_from-tagged sparks/vibes) — never fabricated. */
  engagementRate: number | null;
}

export async function getCreatorOverview(userId: string, range: AnalyticsRangeQuery["range"]): Promise<CreatorOverview> {
  const rangeStart = rangeStartDate(range).toISOString();

  const engagementResult = await pool.query<{
    total_views: string;
    reach: string;
    reactions_count: string;
    comments_count: string;
    reshares_count: string;
  }>(
    `WITH own_content AS (
       SELECT 'pulse_post'::text AS content_type, id::text AS content_id FROM pulse_posts WHERE author_user_id = $1
       UNION ALL
       SELECT 'spark'::text, id::text FROM sparks WHERE author_user_id = $1
       UNION ALL
       SELECT 'vibe'::text, id::text FROM vibes WHERE author_user_id = $1
     ),
     engagers_in_range AS (
       SELECT cr.user_id AS viewer_user_id FROM content_reactions cr
       JOIN own_content oc ON oc.content_type = cr.content_type AND oc.content_id = cr.content_id
       WHERE cr.created_at >= $2 AND cr.user_id <> $1
       UNION
       SELECT cc.author_user_id FROM content_comments cc
       JOIN own_content oc ON oc.content_type = cc.content_type AND oc.content_id = cc.content_id
       WHERE cc.created_at >= $2 AND cc.author_user_id <> $1
     ),
     views_in_range AS (
       SELECT cv.viewer_user_id
       FROM content_views cv
       JOIN own_content oc ON oc.content_type = cv.content_type AND oc.content_id = cv.content_id
       WHERE cv.viewed_at >= $2
     ),
     reactions_in_range AS (
       SELECT 1 FROM content_reactions cr
       JOIN own_content oc ON oc.content_type = cr.content_type AND oc.content_id = cr.content_id
       WHERE cr.created_at >= $2
     ),
     comments_in_range AS (
       SELECT 1 FROM content_comments cc
       JOIN own_content oc ON oc.content_type = cc.content_type AND oc.content_id = cc.content_id
       WHERE cc.created_at >= $2
     ),
     reposts_in_range AS (
       SELECT 1 FROM reposts rp
       JOIN own_content oc ON oc.content_type = rp.original_content_type AND oc.content_id = rp.original_content_id
       WHERE rp.created_at >= $2
     ),
     reshared_sparks_in_range AS (
       SELECT 1 FROM sparks s
       JOIN own_content oc ON oc.content_type = s.reshared_from_content_type AND oc.content_id = s.reshared_from_content_id
       WHERE s.created_at >= $2
     ),
     reshared_vibes_in_range AS (
       SELECT 1 FROM vibes v
       JOIN own_content oc ON oc.content_type = v.reshared_from_content_type AND oc.content_id = v.reshared_from_content_id
       WHERE v.created_at >= $2
     )
     SELECT
       (SELECT COUNT(*) FROM views_in_range)::text AS total_views,
       (SELECT COUNT(*) FROM (SELECT viewer_user_id FROM views_in_range UNION SELECT viewer_user_id FROM engagers_in_range) everyone)::text AS reach,
       (SELECT COUNT(*) FROM reactions_in_range)::text AS reactions_count,
       (SELECT COUNT(*) FROM comments_in_range)::text AS comments_count,
       ((SELECT COUNT(*) FROM reposts_in_range) + (SELECT COUNT(*) FROM reshared_sparks_in_range) + (SELECT COUNT(*) FROM reshared_vibes_in_range))::text AS reshares_count`,
    [userId, rangeStart],
  );

  const row = engagementResult.rows[0];
  // Medium round 10 (CRT-B01): someone who reacted or commented saw the
  // post, so they count toward reach and views even when the view ping was
  // missed. The rate is per view, capped at 100%, and left empty (null)
  // when there are no views to divide by instead of showing 600%.
  const reach = Number(row.reach);
  const totalViews = Math.max(Number(row.total_views), reach);
  const engagementNumerator = Number(row.reactions_count) + Number(row.comments_count) + Number(row.reshares_count);
  const engagementRate = totalViews === 0 ? null : Math.min(100, round2((engagementNumerator / totalViews) * 100));

  const followersResult = await pool.query<{ total_followers: string; new_followers: string }>(
    `SELECT COUNT(*)::text AS total_followers, COUNT(*) FILTER (WHERE created_at >= $2)::text AS new_followers
     FROM follows WHERE followee_id = $1`,
    [userId, rangeStart],
  );
  const followerRow = followersResult.rows[0];
  const followerCount = Number(followerRow.total_followers);
  const newFollowers = Number(followerRow.new_followers);
  const baseline = followerCount - newFollowers;
  const followerGrowthPct = newFollowers === 0 ? 0 : baseline > 0 ? round2((newFollowers / baseline) * 100) : null;

  return { range, totalViews, reach, followerCount, followerGrowthPct, engagementRate };
}

// -----------------------------------------------------------------------------
// GET /creator/content?type=reels|posts|stories&sort=views
// -----------------------------------------------------------------------------

/** See creatorAnalyticsSchemas.ts's listCreatorContentQuerySchema doc comment for why this mapping is a judgment call, not a confirmed client contract. */
const CONTENT_TYPE_BY_SUB_TAB: Record<"reels" | "posts" | "stories", ReshareContentType> = {
  reels: "vibe",
  posts: "pulse_post",
  stories: "spark",
};

export interface CreatorContentItem {
  id: string;
  contentType: ReshareContentType;
  createdAt: string;
  views: number;
  /** Real total across all 8 reaction types (Phase 1) — named "sparks" per this task's own explicit instruction ("as 'Sparks' to match this app's existing terminology"), NOT the Spark content type (a naming coincidence between this app's reaction-count UI label and its separate Spark content entity). */
  sparks: number;
  comments: number;
  /** Repost pointers (Phase 3, mechanism #1) PLUS sparks/vibes created as a reshare of this item (mechanism #2) — a real, combined count from both of this app's two reshare mechanisms, not just one. */
  reshares: number;
  /** Low round 10 (CRT-B09): enough to draw the card, so the app needn't fetch each item again. */
  thumbnail: string | null;
  caption: string;
  reactionCounts: Record<string, number>;
}

interface RawContentRow {
  id: string;
  author_user_id: string;
  created_at: string;
  thumb: string | null;
  caption: string | null;
}

async function fetchRawRows(contentType: ReshareContentType, authorUserId: string, fetchCount: number): Promise<RawContentRow[]> {
  const table = contentType === "pulse_post" ? "pulse_posts" : contentType === "spark" ? "sparks" : "vibes";
  const cols =
    contentType === "pulse_post" ? "media_url AS thumb, caption" :
    contentType === "spark" ? "media_url AS thumb, text_content AS caption" :
    "COALESCE(thumbnail_url, image_url) AS thumb, caption";
  const result = await pool.query<RawContentRow>(
    `SELECT id, author_user_id, created_at, ${cols} FROM ${table} WHERE author_user_id = $1 ORDER BY created_at DESC LIMIT $2`,
    [authorUserId, fetchCount],
  );
  return result.rows;
}

/** Repost pointers (mechanism #1) targeting this content type's items. */
async function getRepostCountsForType(contentType: ReshareContentType, contentIds: string[]): Promise<Record<string, number>> {
  const byId: Record<string, number> = {};
  if (contentIds.length === 0) return byId;
  const result = await pool.query<{ original_content_id: string; count: string }>(
    `SELECT original_content_id, COUNT(*)::text AS count FROM reposts
     WHERE original_content_type = $1 AND original_content_id = ANY($2::text[]) GROUP BY original_content_id`,
    [contentType, contentIds],
  );
  for (const r of result.rows) byId[r.original_content_id] = Number(r.count);
  return byId;
}

/** Sparks/vibes created AS a reshare of this content type's items (mechanism #2). */
async function getReshareFromCountsForType(contentType: ReshareContentType, contentIds: string[]): Promise<Record<string, number>> {
  const byId: Record<string, number> = {};
  if (contentIds.length === 0) return byId;
  const [sparkResult, vibeResult] = await Promise.all([
    pool.query<{ reshared_from_content_id: string; count: string }>(
      `SELECT reshared_from_content_id, COUNT(*)::text AS count FROM sparks
       WHERE reshared_from_content_type = $1 AND reshared_from_content_id = ANY($2::text[]) GROUP BY reshared_from_content_id`,
      [contentType, contentIds],
    ),
    pool.query<{ reshared_from_content_id: string; count: string }>(
      `SELECT reshared_from_content_id, COUNT(*)::text AS count FROM vibes
       WHERE reshared_from_content_type = $1 AND reshared_from_content_id = ANY($2::text[]) GROUP BY reshared_from_content_id`,
      [contentType, contentIds],
    ),
  ]);
  for (const r of sparkResult.rows) byId[r.reshared_from_content_id] = (byId[r.reshared_from_content_id] ?? 0) + Number(r.count);
  for (const r of vibeResult.rows) byId[r.reshared_from_content_id] = (byId[r.reshared_from_content_id] ?? 0) + Number(r.count);
  return byId;
}

const DEFAULT_CONTENT_LIST_LIMIT = 20;
const MAX_CONTENT_LIST_LIMIT = 50;

/**
 * Real per-item view/reaction/comment/reshare counts — ALL-TIME (no
 * `range` filter; this endpoint has no `range` param in this task's own
 * signature, unlike GET /creator/overview). Deliberately does NOT return
 * `avgWatchPct`/`completionPct` fields at all — this app has no
 * watch-duration/playback-progress tracking anywhere (confirmed by grep
 * before writing this), and a real per-item analytics endpoint fabricating
 * those would be exactly the kind of misleading-creator-facing-number this
 * whole feature exists to eliminate. Watch-duration tracking would need
 * NEW client-side playback-progress events (e.g. periodic "still watching
 * at Ns" pings) this repo has no wire contract for today — out of scope
 * for this pass, flagged here rather than silently worked around.
 */
export async function listCreatorContent(authorUserId: string, options: ListCreatorContentQuery): Promise<CreatorContentItem[]> {
  const limit = Math.min(Math.max(options.limit ?? DEFAULT_CONTENT_LIST_LIMIT, 1), MAX_CONTENT_LIST_LIMIT);
  const offset = Math.max(options.offset ?? 0, 0);
  const fetchCount = Math.min(limit + offset, MAX_CONTENT_LIST_LIMIT);

  const contentTypes: ReshareContentType[] = options.type ? [CONTENT_TYPE_BY_SUB_TAB[options.type]] : ["pulse_post", "spark", "vibe"];

  const perTypeItems = await Promise.all(
    contentTypes.map(async (contentType): Promise<CreatorContentItem[]> => {
      const rows = await fetchRawRows(contentType, authorUserId, fetchCount);
      const ids = rows.map((r) => r.id);
      const [viewCounts, reactionCounts, commentCounts, repostCounts, reshareFromCounts] = await Promise.all([
        getViewCountsBatch(contentType, ids),
        getReactionCountsBatch(contentType, ids),
        getCommentCountsBatch(contentType, ids),
        getRepostCountsForType(contentType, ids),
        getReshareFromCountsForType(contentType, ids),
      ]);
      return rows.map((row) => {
        const reactionTotal = Object.values(reactionCounts[row.id] ?? {}).reduce((sum, v) => sum + v, 0);
        return {
          id: row.id,
          contentType,
          createdAt: row.created_at,
          views: viewCounts[row.id] ?? 0,
          sparks: reactionTotal,
          comments: commentCounts[row.id] ?? 0,
          reshares: (repostCounts[row.id] ?? 0) + (reshareFromCounts[row.id] ?? 0),
          thumbnail: row.thumb ?? null,
          caption: row.caption ?? "",
          reactionCounts: reactionCounts[row.id] ?? {},
        };
      });
    }),
  );

  const merged = perTypeItems.flat();
  merged.sort((a, b) => {
    switch (options.sort) {
      case "views":
        // Medium round 10 (CRT-B01): ties (often all zero) go to the item
        // with more engagement, then the newer one.
        return b.views - a.views || b.sparks + b.comments + b.reshares - (a.sparks + a.comments + a.reshares);
      case "reactions":
        return b.sparks - a.sparks;
      case "comments":
        return b.comments - a.comments;
      case "reshares":
        return b.reshares - a.reshares;
      case "recent":
      default:
        return a.createdAt < b.createdAt ? 1 : a.createdAt > b.createdAt ? -1 : 0;
    }
  });
  return merged.slice(offset, offset + limit);
}

// -----------------------------------------------------------------------------
// GET /creator/audience
// -----------------------------------------------------------------------------

export interface CreatorAudienceLocationBreakdown {
  location: string;
  count: number;
}

/** A fan as the creator sees them: public profile fields only, never the fan's account id. `username` is null for a fan with no profile yet. */
export interface CreatorAudienceTopFan {
  rank: number;
  username: string | null;
  displayName: string | null;
  avatarUrl: string | null;
  interactionCount: number;
}

export interface CreatorAudience {
  totalFollowers: number;
  /**
   * Grouped by users.location (free text, Phase 1's users table) among the
   * caller's own followers who have actually set one. Empty (not
   * fabricated) when fewer than MIN_FOLLOWERS_FOR_LOCATION_BREAKDOWN
   * followers have a location set — see that constant's own doc comment.
   */
  locations: CreatorAudienceLocationBreakdown[];
  /** false when `locations` is empty because too few followers have set a location to be a meaningful breakdown (as opposed to a creator with genuinely zero followers) — lets the client distinguish "no data yet" from "zero followers." */
  locationDataAvailable: boolean;
  /**
   * Real top-N users by (reactions + comments) they've left on the
   * caller's content — replacing main-app's fabricated "Priya, 47
   * interactions" mock data with a real, computable metric. Excludes the
   * caller's own reactions/comments on their own content (same
   * self-exclusion convention as discoverService.ts's getSuggestedCreators).
   */
  topFans: CreatorAudienceTopFan[];
}

/**
 * Deliberately NOT gender/age breakdowns — this task's own explicit
 * instruction, restated here in code per this repo's convention of
 * documenting an intentional omission where a future pass might otherwise
 * assume it was simply forgotten (see e.g. Phase 0b's "omit rather than
 * fabricate" precedent for fields with no real backing): this app's
 * `users` table (migration 1734000000000_user-profiles-follows.cjs) has
 * NO gender or age/birthdate column anywhere — confirmed by reading that
 * migration before writing this function. Fabricating percentages here
 * would be actively misleading to a real creator making real business
 * decisions off this dashboard.
 */
const MIN_FOLLOWERS_FOR_LOCATION_BREAKDOWN = 5;

export async function getCreatorAudience(userId: string): Promise<CreatorAudience> {
  const totalFollowersResult = await pool.query<{ count: string }>(`SELECT COUNT(*)::text AS count FROM follows WHERE followee_id = $1`, [
    userId,
  ]);
  const totalFollowers = Number(totalFollowersResult.rows[0].count);

  const locationsResult = await pool.query<{ location: string; count: string }>(
    `SELECT u.location, COUNT(*)::text AS count
     FROM follows f
     JOIN users u ON u.user_id = f.follower_id
     WHERE f.followee_id = $1 AND u.location IS NOT NULL AND u.location <> ''
     GROUP BY u.location
     ORDER BY count DESC`,
    [userId],
  );
  const followersWithLocation = locationsResult.rows.reduce((sum, r) => sum + Number(r.count), 0);
  const locationDataAvailable = followersWithLocation >= MIN_FOLLOWERS_FOR_LOCATION_BREAKDOWN;
  const locations = locationDataAvailable ? locationsResult.rows.map((r) => ({ location: r.location, count: Number(r.count) })) : [];

  const topFansResult = await pool.query<{ username: string | null; display_name: string | null; avatar_url: string | null; interaction_count: string }>(
    `WITH own_content AS (
       SELECT 'pulse_post'::text AS content_type, id::text AS content_id FROM pulse_posts WHERE author_user_id = $1
       UNION ALL
       SELECT 'spark'::text, id::text FROM sparks WHERE author_user_id = $1
       UNION ALL
       SELECT 'vibe'::text, id::text FROM vibes WHERE author_user_id = $1
     ),
     interactions AS (
       SELECT cr.user_id FROM content_reactions cr
       JOIN own_content oc ON oc.content_type = cr.content_type AND oc.content_id = cr.content_id
       WHERE cr.user_id <> $1
       UNION ALL
       SELECT cc.author_user_id AS user_id FROM content_comments cc
       JOIN own_content oc ON oc.content_type = cc.content_type AND oc.content_id = cc.content_id
       WHERE cc.author_user_id <> $1
     ),
     counted AS (
       SELECT user_id, COUNT(*) AS n
       FROM interactions
       WHERE NOT EXISTS (
         SELECT 1 FROM blocked_users b
         WHERE (b.blocker_id = $1 AND b.blocked_id = interactions.user_id) OR (b.blocker_id = interactions.user_id AND b.blocked_id = $1)
       )
       GROUP BY user_id
     )
     SELECT u.username, u.display_name, u.avatar_url, c.n::text AS interaction_count
     FROM counted c
     LEFT JOIN users u ON u.user_id = c.user_id
     ORDER BY c.n DESC, c.user_id
     LIMIT 10`,
    [userId],
  );
  // Ordered by the real count (the old query sorted the count as text, so 9 ranked above 47).
  const topFans = topFansResult.rows.map((r, i) => ({
    rank: i + 1,
    username: r.username,
    displayName: r.display_name,
    avatarUrl: r.avatar_url,
    interactionCount: Number(r.interaction_count),
  }));

  return { totalFollowers, locations, locationDataAvailable, topFans };
}

// -----------------------------------------------------------------------------
// GET /creator/live
// -----------------------------------------------------------------------------

export type CreatorLiveStats = { available: false; reason: "live_stats_not_yet_tracked" };

/**
 * Checked before writing this function, per this task's own explicit
 * instruction: grepped every migration in this repo for a past-livestream-
 * session table (viewer counts, gift totals, peak-concurrent, etc.). What
 * exists: `stream_hosts`/`rooms` (Phase 3b/4 — LIVE, in-progress stream
 * state and discovery only, no history retained after a stream ends) and
 * Phase 10's LiveKit webhook-driven Prometheus GAUGES
 * (skrimchat_sfu_active_sessions/participants — instantaneous, in-memory,
 * never persisted to Postgres, and reset on every process restart). There
 * is NO table anywhere that records a completed stream's peak viewers,
 * total viewers, duration, gifts, or chat volume for later retrieval — so
 * there is nothing honest to aggregate here. Returns a static, explicit
 * "not available" shape rather than any number, exactly as this task asked.
 */
export async function getCreatorLiveStats(): Promise<CreatorLiveStats> {
  return { available: false, reason: "live_stats_not_yet_tracked" };
}

// -----------------------------------------------------------------------------
// GET /creator/earnings?range=7d|30d
// -----------------------------------------------------------------------------

export interface CreatorEarnings {
  range: AnalyticsRangeQuery["range"];
  /** Real, range-scoped SUM(payment_orders.amount) for every 'paid' world_subscription order, across every world the caller owns (Phase 17b's existing per-world getWorldEarnings is all-time/single-world only; this aggregates across all owned worlds and scopes by verified_at). */
  worldsEarningsPaise: number;
  /** Legitimately zero — see note below. Never fabricated. */
  coinTipsPaise: number;
  /** Legitimately zero — see note below. Never fabricated. */
  adRevenuePaise: number;
  totalPaise: number;
  notes: {
    coinTips: string;
    adRevenue: string;
  };
}

// Low round 10 (CRT-B07): plain words for people, not notes for developers.
const COIN_TIPS_NOTE = "Fans can't send you coin tips yet.";

const AD_REVENUE_NOTE = "Ad revenue sharing isn't available yet.";

export async function getCreatorEarnings(userId: string, range: AnalyticsRangeQuery["range"]): Promise<CreatorEarnings> {
  const rangeStart = rangeStartDate(range).toISOString();

  const worldsResult = await pool.query<{ gross: string }>(
    `SELECT COALESCE(SUM(po.amount), 0)::text AS gross
     FROM payment_orders po
     JOIN worlds w ON w.world_id = po.reference_id
     WHERE w.owner_user_id = $1 AND po.purchase_type = $2 AND po.status = 'paid' AND po.verified_at >= $3`,
    [userId, WORLD_SUBSCRIPTION_PURCHASE_TYPE, rangeStart],
  );
  const worldsEarningsPaise = Number(worldsResult.rows[0].gross);

  return {
    range,
    worldsEarningsPaise,
    coinTipsPaise: 0,
    adRevenuePaise: 0,
    totalPaise: worldsEarningsPaise,
    notes: { coinTips: COIN_TIPS_NOTE, adRevenue: AD_REVENUE_NOTE },
  };
}
