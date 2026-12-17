// -----------------------------------------------------------------------------
// src/services/discoverService.ts
//
// Real data logic behind src/discoverRegistry.ts's REST routes. Today,
// main-app's Discover screen (separate repo) fakes people-search and
// suggested-creators entirely with a bundled mockUsers.ts array — there is
// no real search or recommendation logic anywhere server-side before this
// file. Built on top of Phase 1's `users`/`follows` tables
// (userProfileService.ts) and Phase 0b's `pulse_posts`/`sparks`/`vibes`
// tables (pulsePostsService.ts/sparksService.ts/vibesService.ts) — no new
// tables, no migration.
//
// This is a simple ILIKE search, not a full text-search engine — a
// deliberate scope choice, not an oversight. If search quality becomes a
// real product need later (relevance ranking, typo tolerance, stemming),
// a proper search index (Postgres full-text search via `tsvector`, or an
// external service like Elasticsearch/Algolia) should replace this. ILIKE
// against a `users`/content-table scan is the right scope for this pass:
// cheap to build, cheap to reason about, and correct for the "does this
// substring appear" question a basic search bar actually needs.
//
// `UserDbRow`/the profile row-mapping shape are duplicated from
// userProfileService.ts rather than imported (that module doesn't export
// its internal row mapper) — same "no shared mapping-function coupling
// beyond what's needed" posture contentRegistry.ts's/repostsRegistry.ts's
// own duplicated resolveContentAuthor helpers already establish for this
// repo. The `UserProfile` TYPE itself is shared (imported), since it's
// the same real shape, not a coincidentally-similar one.
// -----------------------------------------------------------------------------

import { pool } from "../db/pool.js";
import type { UserProfile, ProfileLink } from "./userProfileService.js";
import type { ReshareContentType } from "../types/repost.types.js";
import { appendViewerCanSeeAuthorCondition } from "./privacyService.js";
import { appendVisibilityCondition as appendSparkAudienceCondition } from "./sparksService.js";

const DEFAULT_LIMIT = 20;
const MAX_LIMIT = 50;

function clampPagination(options: { limit?: number; offset?: number }): { limit: number; offset: number } {
  return {
    limit: Math.min(Math.max(options.limit ?? DEFAULT_LIMIT, 1), MAX_LIMIT),
    offset: Math.max(options.offset ?? 0, 0),
  };
}

/**
 * Escapes LIKE/ILIKE wildcard metacharacters (`%`, `_`) and the escape
 * character itself (`\`) in user-supplied search text, so a search for a
 * literal "50%" or "a_b" behaves as the user expects instead of being
 * interpreted as a wildcard — correctness, not just abuse-prevention
 * (Postgres's default LIKE escape character is `\`).
 */
function escapeLikePattern(raw: string): string {
  return raw.replace(/[\\%_]/g, (ch) => `\\${ch}`);
}

// -----------------------------------------------------------------------------
// People search
// -----------------------------------------------------------------------------

interface UserDbRow {
  user_id: string;
  display_name: string | null;
  username: string | null;
  bio: string | null;
  avatar_url: string | null;
  cover_url: string | null;
  location: string | null;
  links: ProfileLink[] | null;
  created_at: string;
  updated_at: string;
  is_private: boolean;
  banner_theme?: string | null;
  status_message?: string | null;
}

/**
 * Fix round 1 (IDN-B42): search and suggestions used to hand out a private
 * account's bio, location, links and cover to anyone. A private account
 * now shows only its name, username and photo to people it hasn't
 * approved, which matches what its profile screen shows them.
 */
function mapProfileRowForViewer(row: UserDbRow & { viewer_follows?: boolean }, viewerUserId: string): UserProfile {
  const profile = mapProfileRow(row);
  if (!profile.isPrivate || row.user_id === viewerUserId || row.viewer_follows) return profile;
  return { ...profile, bio: null, location: null, links: [], coverUrl: null, statusMessage: null };
}

/** Hides anyone the viewer blocked or who blocked the viewer. `$1` is the viewer. */
const NOT_BLOCKED_WITH_VIEWER = `NOT EXISTS (SELECT 1 FROM blocked_users b
  WHERE (b.blocker_id = $1 AND b.blocked_id = u.user_id) OR (b.blocker_id = u.user_id AND b.blocked_id = $1))`;

function mapProfileRow(row: UserDbRow): UserProfile {
  return {
    userId: row.user_id,
    hasProfile: true,
    displayName: row.display_name,
    username: row.username,
    bio: row.bio,
    avatarUrl: row.avatar_url,
    coverUrl: row.cover_url,
    location: row.location,
    links: row.links ?? [],
    createdAt: row.created_at,
    updatedAt: row.updated_at,
    isPrivate: row.is_private,
    bannerTheme: row.banner_theme || null,
    statusMessage: row.status_message || null,
  };
}

/**
 * Matches `username` OR `display_name`, case-insensitive substring —
 * whatever a real user has actually saved via `PATCH /users/me` (a Cognito
 * sub with no saved profile is, correctly, unsearchable — there's nothing
 * to match against). Alphabetical, not relevance-ranked (a plain ILIKE
 * scan has no relevance score to rank by) — see this module's own doc
 * comment for why that's an acceptable scope for this pass.
 */
export async function searchUsers(viewerUserId: string, query: string, options: { limit?: number; offset?: number } = {}): Promise<UserProfile[]> {
  const { limit, offset } = clampPagination(options);
  const pattern = `%${escapeLikePattern(query)}%`;

  // Fix round 1 (IDN-B42): blocked people never show up, and private
  // accounts show only their public basics (see mapProfileRowForViewer).
  // Low round 7 (DIS-B10): you never show up in your own People results.
  const result = await pool.query<UserDbRow & { viewer_follows: boolean }>(
    `SELECT u.user_id, u.display_name, u.username, u.bio, u.avatar_url, u.cover_url, u.location, u.links, u.created_at, u.updated_at, u.is_private,
            EXISTS (SELECT 1 FROM follows vf WHERE vf.follower_id = $1 AND vf.followee_id = u.user_id) AS viewer_follows
     FROM users u
     WHERE (u.username ILIKE $2 OR u.display_name ILIKE $2)
       AND u.user_id <> $1
       AND ${NOT_BLOCKED_WITH_VIEWER}
     ORDER BY u.username ASC NULLS LAST, u.display_name ASC NULLS LAST
     LIMIT $3 OFFSET $4`,
    [viewerUserId, pattern, limit, offset],
  );
  return result.rows.map((row) => mapProfileRowForViewer(row, viewerUserId));
}

// -----------------------------------------------------------------------------
// Content search
// -----------------------------------------------------------------------------

export interface DiscoverContentResult {
  id: string;
  contentType: ReshareContentType;
  authorUserId: string;
  text: string | null;
  createdAt: string;
}

interface ContentSearchDbRow {
  id: string;
  author_user_id: string;
  text: string | null;
  created_at: string;
}

/**
 * Searches `caption` (pulse_posts, vibes) / `text_content` (sparks) across
 * all three content tables and merges the results into one newest-first
 * list. Each per-table query fetches its own top `offset + limit` matches
 * (already ORDER BY created_at DESC, capped at MAX_LIMIT) before merging —
 * this keeps the final merge-then-slice correct without an expensive
 * cross-table UNION query, at the cost of only supporting pagination up to
 * MAX_LIMIT total combined results, matching this module's own "keep this
 * cheap, not a full search engine" scope. Deliberately does NOT hydrate
 * reactionCounts/myReaction/commentCount (unlike listPulsePosts/
 * listSparks/listVibes) — a search result list has no reason to pay for
 * per-item reaction/comment queries the caller likely never renders.
 * Sparks respects the same `expires_at > now()` TTL filter listSparks
 * already applies — an expired Spark shouldn't be discoverable via search
 * either.
 */
export async function searchContent(viewerUserId: string, query: string, options: { limit?: number; offset?: number } = {}): Promise<DiscoverContentResult[]> {
  const { limit, offset } = clampPagination(options);
  const fetchCount = Math.min(limit + offset, MAX_LIMIT);
  const pattern = `%${escapeLikePattern(query)}%`;

  // Fix round 1 (DIS-B03): search only returns what the viewer could open
  // anyway: nothing from blocked people, nothing from private accounts the
  // viewer doesn't follow, and Sparks only for their chosen audience.
  const postParams: unknown[] = [pattern, fetchCount];
  const postWhere = appendViewerCanSeeAuthorCondition(postParams, viewerUserId);
  const sparkParams: unknown[] = [pattern, fetchCount];
  const sparkWhere = `${appendViewerCanSeeAuthorCondition(sparkParams, viewerUserId)} AND ${appendSparkAudienceCondition(sparkParams, viewerUserId)}`;
  const vibeParams: unknown[] = [pattern, fetchCount];
  const vibeWhere = appendViewerCanSeeAuthorCondition(vibeParams, viewerUserId);

  const [postsResult, sparksResult, vibesResult] = await Promise.all([
    pool.query<ContentSearchDbRow>(
      // Never search scheduled (not live yet) or sealed Time Capsule posts.
      `SELECT id, author_user_id, caption AS text, created_at FROM pulse_posts
        WHERE caption ILIKE $1 AND created_at <= now() AND (unlock_at IS NULL OR unlock_at <= now())
          AND ${postWhere}
        ORDER BY created_at DESC LIMIT $2`,
      postParams,
    ),
    pool.query<ContentSearchDbRow>(
      `SELECT id, author_user_id, text_content AS text, created_at FROM sparks
        WHERE text_content ILIKE $1 AND expires_at > now() AND ${sparkWhere}
        ORDER BY created_at DESC LIMIT $2`,
      sparkParams,
    ),
    pool.query<ContentSearchDbRow>(
      `SELECT id, author_user_id, caption AS text, created_at FROM vibes WHERE caption ILIKE $1 AND ${vibeWhere} ORDER BY created_at DESC LIMIT $2`,
      vibeParams,
    ),
  ]);

  const merged: DiscoverContentResult[] = [
    ...postsResult.rows.map((r) => ({ id: r.id, contentType: "pulse_post" as const, authorUserId: r.author_user_id, text: r.text, createdAt: r.created_at })),
    ...sparksResult.rows.map((r) => ({ id: r.id, contentType: "spark" as const, authorUserId: r.author_user_id, text: r.text, createdAt: r.created_at })),
    ...vibesResult.rows.map((r) => ({ id: r.id, contentType: "vibe" as const, authorUserId: r.author_user_id, text: r.text, createdAt: r.created_at })),
  ];
  merged.sort((a, b) => (a.createdAt < b.createdAt ? 1 : a.createdAt > b.createdAt ? -1 : 0));
  return merged.slice(offset, offset + limit);
}

// -----------------------------------------------------------------------------
// Suggested creators
// -----------------------------------------------------------------------------

/**
 * Improvements round 2 (IDN-I14): why someone is suggested.
 *  - followed_by: someone you follow follows them (reasonName is that
 *    person's name, mutualCount how many of the people you follow do)
 *  - same_city: their profile city matches yours (only for public profiles,
 *    so a private account's city is never hinted at)
 *  - popular: neither of the above; ordered by follower count
 */
export type SuggestionReason = "followed_by" | "same_city" | "popular";

export interface SuggestedCreator extends UserProfile {
  followerCount: number;
  reason: SuggestionReason;
  reasonName: string | null;
  mutualCount: number;
}

interface SuggestedCreatorDbRow extends UserDbRow {
  follower_count: string;
  mutual_count: string;
  mutual_name: string | null;
  same_city: boolean;
}

const DEFAULT_SUGGESTED_LIMIT = 20;
const MAX_SUGGESTED_LIMIT = 20;

/**
 * "People you may know": accounts you don't follow yet, best reason first
 * (followed by people you follow, then same city, then popular), and
 * within each reason by follower count. Excludes the caller, anyone
 * already followed and anyone blocked either way. Capped at 20: a fixed
 * shelf, not a paginated feed.
 */
export type SuggestedCreatorFilter = "near" | "language" | "new";

export async function getSuggestedCreators(
  callerUserId: string,
  options: { limit?: number; filter?: SuggestedCreatorFilter; lang?: string } = {},
): Promise<SuggestedCreator[]> {
  const limit = Math.min(Math.max(options.limit ?? DEFAULT_SUGGESTED_LIMIT, 1), MAX_SUGGESTED_LIMIT);
  const params: unknown[] = [callerUserId, limit];
  // Improvements round 7 (DIS-I08): the Top Creators chips.
  let extra = "";
  if (options.filter === "near") {
    // Same city as you (first part of the profile location, like Orbit).
    // Public profiles only, so a private account's city is never hinted at.
    const me = await pool.query<{ location: string | null }>(`SELECT location FROM users WHERE user_id = $1`, [callerUserId]);
    const city = (me.rows[0]?.location || "").split(",")[0].trim().toLowerCase();
    if (!city) return [];
    params.push(city);
    extra = ` AND NOT u.is_private AND lower(trim(split_part(coalesce(u.location, ''), ',', 1))) = $${params.length}`;
  } else if (options.filter === "language") {
    if (!options.lang) return [];
    params.push(options.lang.toLowerCase());
    extra = ` AND EXISTS (SELECT 1 FROM vibes lv WHERE lv.author_user_id = u.user_id AND lower(lv.creator_language) = $${params.length})`;
  } else if (options.filter === "new") {
    extra = ` AND u.created_at > now() - interval '7 days'`;
  }

  const result = await pool.query<SuggestedCreatorDbRow>(
    `SELECT * FROM (
       SELECT u.user_id, u.display_name, u.username, u.bio, u.avatar_url, u.cover_url, u.location, u.links, u.created_at, u.updated_at, u.is_private,
              (SELECT COUNT(*) FROM follows f2 WHERE f2.followee_id = u.user_id) AS follower_count,
              (SELECT COUNT(*) FROM follows mf
                 JOIN follows mine ON mine.follower_id = $1 AND mine.followee_id = mf.follower_id
                WHERE mf.followee_id = u.user_id) AS mutual_count,
              (SELECT COALESCE(NULLIF(mu.display_name, ''), mu.username) FROM follows mf
                 JOIN follows mine ON mine.follower_id = $1 AND mine.followee_id = mf.follower_id
                 JOIN users mu ON mu.user_id = mf.follower_id
                WHERE mf.followee_id = u.user_id
                ORDER BY mf.created_at DESC LIMIT 1) AS mutual_name,
              (NOT u.is_private
                 AND NULLIF(lower(trim(u.location)), '') IS NOT NULL
                 AND lower(trim(u.location)) = (SELECT NULLIF(lower(trim(me.location)), '') FROM users me WHERE me.user_id = $1)) AS same_city
       FROM users u
       WHERE u.user_id <> $1
         AND NOT EXISTS (SELECT 1 FROM follows f WHERE f.follower_id = $1 AND f.followee_id = u.user_id)
         AND ${NOT_BLOCKED_WITH_VIEWER}${extra}
     ) s
     ORDER BY CASE WHEN s.mutual_count > 0 THEN 0 WHEN s.same_city THEN 1 ELSE 2 END,
              s.mutual_count DESC, s.follower_count DESC, s.created_at DESC
     LIMIT $2`,
    params,
  );
  return result.rows.map((row) => {
    const mutualCount = Number(row.mutual_count);
    const reason: SuggestionReason = mutualCount > 0 ? "followed_by" : row.same_city ? "same_city" : "popular";
    return {
      ...mapProfileRowForViewer(row, callerUserId),
      followerCount: Number(row.follower_count),
      reason,
      reasonName: reason === "followed_by" ? row.mutual_name : null,
      mutualCount,
    };
  });
}

// -----------------------------------------------------------------------------
// Improvements round 7 (DIS-I09): trending hashtags
// -----------------------------------------------------------------------------

export interface TrendingHashtag {
  /** As first written, with the "#", e.g. "#Diwali". */
  tag: string;
  /** How many Pulses and Vibes used it in the last 24 hours. */
  posts: number;
}

const HASHTAG_WINDOW_SQL = "interval '24 hours'";
const HASHTAG_CACHE_MS = 5 * 60 * 1000;
const HASHTAG_SCAN_LIMIT = 5000;
const HASHTAG_KEEP = 50;
const TAG_RE = /#([\p{L}\p{M}\p{N}_]{2,50})/gu;

let hashtagCache: { at: number; tags: TrendingHashtag[] } | null = null;
let hashtagInFlight: Promise<TrendingHashtag[]> | null = null;

/** Counts each tag once per post (pure, for tests). Most used first, then A to Z. */
export function countHashtags(captions: Array<string | null | undefined>): TrendingHashtag[] {
  const counts = new Map<string, TrendingHashtag>();
  for (const caption of captions) {
    if (!caption) continue;
    const seen = new Set<string>();
    for (const m of caption.matchAll(TAG_RE)) {
      const key = m[1].toLowerCase();
      if (seen.has(key)) continue;
      seen.add(key);
      const cur = counts.get(key);
      if (cur) cur.posts += 1;
      else counts.set(key, { tag: `#${m[1]}`, posts: 1 });
    }
  }
  return [...counts.values()].sort((a, b) => b.posts - a.posts || a.tag.toLowerCase().localeCompare(b.tag.toLowerCase()));
}

/**
 * The same list for everyone, so it only counts what anyone could see:
 * Pulses and Vibes from public accounts, already live (not scheduled or a
 * sealed Time Capsule), from the last 24 hours. Worked out at most once
 * every 5 minutes per server.
 */
async function computeTrendingHashtags(): Promise<TrendingHashtag[]> {
  const [posts, vibes] = await Promise.all([
    pool.query<{ caption: string | null }>(
      `SELECT p.caption FROM pulse_posts p JOIN users u ON u.user_id = p.author_user_id
        WHERE NOT u.is_private AND p.caption LIKE '%#%'
          AND p.created_at > now() - ${HASHTAG_WINDOW_SQL} AND p.created_at <= now()
          AND (p.unlock_at IS NULL OR p.unlock_at <= now())
        ORDER BY p.created_at DESC LIMIT ${HASHTAG_SCAN_LIMIT}`,
    ),
    pool.query<{ caption: string | null }>(
      `SELECT v.caption FROM vibes v JOIN users u ON u.user_id = v.author_user_id
        WHERE NOT u.is_private AND v.caption LIKE '%#%' AND v.created_at > now() - ${HASHTAG_WINDOW_SQL}
        ORDER BY v.created_at DESC LIMIT ${HASHTAG_SCAN_LIMIT}`,
    ),
  ]);
  return countHashtags([...posts.rows, ...vibes.rows].map((r) => r.caption)).slice(0, HASHTAG_KEEP);
}

export async function getTrendingHashtags(options: { limit?: number; now?: number } = {}): Promise<{ hashtags: TrendingHashtag[]; generatedAt: string }> {
  const limit = Math.min(Math.max(options.limit ?? 20, 1), HASHTAG_KEEP);
  const now = options.now ?? Date.now();
  if (!hashtagCache || now - hashtagCache.at >= HASHTAG_CACHE_MS) {
    if (!hashtagInFlight) {
      hashtagInFlight = computeTrendingHashtags()
        .then((tags) => {
          hashtagCache = { at: Date.now(), tags };
          return tags;
        })
        .finally(() => {
          hashtagInFlight = null;
        });
    }
    await hashtagInFlight;
  }
  const cache = hashtagCache!;
  return { hashtags: cache.tags.slice(0, limit), generatedAt: new Date(cache.at).toISOString() };
}

/** Tests only: forget the cached list. */
export function resetTrendingHashtagsCache(): void {
  hashtagCache = null;
}
