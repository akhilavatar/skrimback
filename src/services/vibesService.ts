// -----------------------------------------------------------------------------
// src/services/vibesService.ts
//
// Phase 0b, Part 1 — Content persistence backend: Vibes. Real
// data/authorization logic behind src/contentRegistry.ts's REST routes
// (migration 1733500000000_vibes.cjs: vibes). See that migration's doc
// comment for the schema design rationale, including why there's no
// soft-delete `deleted_at` column.
//
// Response field names mirror mockData.ts's mockReels shape as closely as
// reasonable (id, videoUrl/thumbnailUrl, caption, mood, creatorCountry/
// State/City/Language, createdAt) — same "best-effort mirror, not a
// verified live wire contract" posture as pulsePostsService.ts/
// sparksService.ts. `reactionCounts`/`myReaction` are real as of Phase 1
// (Reactions) — see reactionsService.ts's module doc comment.
// `commentCount` is real as of Phase 2 (Comments) — see
// commentsService.ts's module doc comment; same retrofit shape as
// reactionCounts/myReaction. Confirmed (not assumed) before this phase
// built commentsService.ts: Vibes DOES have its own comment UI
// (VibesScreen.tsx), but it is entirely local (no apiClient call, flat, no
// reply threading) — a genuinely different, disconnected implementation
// from Pulse's dead-endpoint-with-fallback pattern. This retrofit still
// applies here for schema consistency across all three content types.
// -----------------------------------------------------------------------------

import { extractMentionUsernames } from "./pulsePostsService.js";
import { areBlockedEitherDirection } from "./privacyService.js";
import { createNotification } from "./notificationsService.js";
import { logError } from "../logger.js";
import { redis } from "../redis/client.js";
import { pool } from "../db/pool.js";
import { notHiddenCondition } from "./hiddenItemsService.js";
import { withRepostInfo } from "./repostsService.js";
import {
  EMPTY_REACTION_COUNTS,
  getReactionCounts,
  getReactionCountsBatch,
  getUserReaction,
  getUserReactionsBatch,
  type ReactionType,
} from "./reactionsService.js";
import { getCommentCount, getCommentCountsBatch } from "./commentsService.js";
import { resolveContentAuthorFilter, appendViewerCanSeeAuthorCondition } from "./privacyService.js";
import { appendHiddenWordsCondition, filterOutHiddenWordItems } from "./keywordFilterService.js";
import { deleteS3ObjectForMediaUrl } from "./s3Client.js";
import type { ReshareContentType } from "../types/repost.types.js";

const REACTION_CONTENT_TYPE = "vibe" as const;

export interface VibeView {
  /** Low round 6 (VIB-B04): how many times it was reshared, and by me. */
  repostCount?: number;
  repostedByMe?: boolean;
  id: string;
  /** The real track to play (link + which part), or null. */
  music: { url: string; title: string; startMs?: number; durationS?: number } | null;
  authorUserId: string;
  /** 'video' (default/legacy), 'image' or 'text'. */
  vibeType: VibeType;
  /** Set for video Vibes; null for image/text Vibes. */
  videoUrl: string | null;
  /** Set for image Vibes. */
  imageUrl: string | null;
  /** Background colour for text Vibes. */
  bgColor: string | null;
  thumbnailUrl: string | null;
  caption: string;
  audioContext: string | null;
  mood: string | null;
  creatorCountry: string | null;
  creatorState: string | null;
  creatorCity: string | null;
  creatorLanguage: string | null;
  resharedFromContentType: ReshareContentType | null;
  resharedFromContentId: string | null;
  createdAt: string;
  reactionCounts: Record<ReactionType, number>;
  myReaction: ReactionType | null;
  commentCount: number;
}

interface VibeDbRow {
  id: string;
  author_user_id: string;
  vibe_type: VibeType;
  video_url: string | null;
  image_url: string | null;
  bg_color: string | null;
  thumbnail_url: string | null;
  caption: string;
  audio_context: string | null;
  mood: string | null;
  creator_country: string | null;
  creator_state: string | null;
  creator_city: string | null;
  creator_language: string | null;
  reshared_from_content_type: ReshareContentType | null;
  reshared_from_content_id: string | null;
  created_at: string;
}

function mapRow(
  row: VibeDbRow,
  reactionCounts: Record<ReactionType, number>,
  myReaction: ReactionType | null,
  commentCount: number,
): VibeView {
  return {
    id: row.id,
    authorUserId: row.author_user_id,
    vibeType: row.vibe_type ?? "video",
    videoUrl: row.video_url,
    imageUrl: row.image_url ?? null,
    bgColor: row.bg_color ?? null,
    thumbnailUrl: row.thumbnail_url,
    caption: row.caption,
    audioContext: row.audio_context,
    music: (row as any).music ?? null,
    mood: row.mood,
    creatorCountry: row.creator_country,
    creatorState: row.creator_state,
    creatorCity: row.creator_city,
    creatorLanguage: row.creator_language,
    resharedFromContentType: row.reshared_from_content_type,
    resharedFromContentId: row.reshared_from_content_id,
    createdAt: row.created_at,
    reactionCounts,
    myReaction,
    commentCount,
  };
}

// -----------------------------------------------------------------------------
// Create — POST /vibes
// -----------------------------------------------------------------------------

export type VibeType = "video" | "image" | "text";

export interface CreateVibeInput {
  /** Defaults to 'video' (legacy callers). */
  vibeType?: VibeType;
  videoUrl?: string;
  imageUrl?: string;
  music?: { url: string; title: string; startMs?: number; durationS?: number };
  bgColor?: string;
  thumbnailUrl?: string;
  caption?: string;
  audioContext?: string;
  mood?: string;
  creatorCountry?: string;
  creatorState?: string;
  creatorCity?: string;
  creatorLanguage?: string;
  /**
   * Phase 3 (Reshare), mechanism #2 — resharing a Pulse post/Spark/Vibe AS
   * a new Vibe. Same "metadata pointer, not a server-side content copy"
   * posture as sparksService.ts's CreateSparkInput's own fields — see that
   * doc comment. Both fields or neither — enforced at the
   * request-validation layer (src/validators/contentSchemas.ts).
   */
  resharedFromContentType?: ReshareContentType;
  resharedFromContentId?: string;
}

export async function createVibe(authorUserId: string, input: CreateVibeInput): Promise<VibeView> {
  const result = await pool.query<VibeDbRow>(
    `INSERT INTO vibes (author_user_id, video_url, thumbnail_url, caption, audio_context, mood, creator_country, creator_state, creator_city, creator_language, reshared_from_content_type, reshared_from_content_id, vibe_type, image_url, bg_color, music)
     VALUES ($1, $2, $3, $4, $5, $6, $7, $8, $9, $10, $11, $12, $13, $14, $15, $16::jsonb)
     RETURNING *`,
    [
      authorUserId,
      input.videoUrl ?? null,
      input.thumbnailUrl ?? null,
      input.caption ?? "",
      input.audioContext ?? null,
      input.mood ?? null,
      input.creatorCountry ?? null,
      input.creatorState ?? null,
      input.creatorCity ?? null,
      input.creatorLanguage ?? null,
      input.resharedFromContentType ?? null,
      input.resharedFromContentId ?? null,
      input.vibeType ?? "video",
      input.imageUrl ?? null,
      input.bgColor ?? null,
      input.music ? JSON.stringify(input.music) : null,
    ],
  );
  // A freshly created vibe has no reactions or comments yet — correct by
  // construction, no query needed.
  void notifyVibeMentions(result.rows[0]);
  if (!result.rows[0].reshared_from_content_id) void notifyFollowersOfNewVibe(result.rows[0]);
  return mapRow(result.rows[0], { ...EMPTY_REACTION_COUNTS }, null, 0);
}

/**
 * @mentions in a Vibe's caption notify those people (Nov 2026 — only Pulse
 * posts did this before). Never yourself or anyone blocked either way.
 * Never throws: a notification problem must not fail the post.
 */
/**
 * "New Vibes from people you follow": tells the author's followers (up to
 * 2000) — gated by each follower's own setting (createNotification checks
 * newVibesEnabled), at most once per author per follower every 3 hours.
 */
async function notifyFollowersOfNewVibe(row: VibeDbRow): Promise<void> {
  try {
    const f = await pool.query<{ follower_id: string }>(`SELECT follower_id FROM follows WHERE followee_id = $1 LIMIT 2000`, [row.author_user_id]);
    for (const { follower_id } of f.rows) {
      try {
        const fresh = await redis.set(`new-vibe-notify:${row.author_user_id}:${follower_id}`, "1", "EX", 3 * 3600, "NX");
        if (fresh !== "OK") continue;
        await createNotification({
          recipientUserId: follower_id,
          actorUserId: row.author_user_id,
          type: "new_vibe",
          contentType: "vibe",
          contentId: row.id,
          metadata: { preview: (row.caption || "").slice(0, 80) },
        });
      } catch { /* one follower never blocks the rest */ }
    }
  } catch (err) {
    logError("Failed to notify followers of new Vibe", { vibeId: row.id, message: err instanceof Error ? err.message : String(err) });
  }
}

async function notifyVibeMentions(row: VibeDbRow): Promise<void> {
  try {
    const usernames = extractMentionUsernames(row.caption || "");
    if (!usernames.length) return;
    const r = await pool.query<{ user_id: string }>(`SELECT user_id FROM users WHERE lower(username) = ANY($1)`, [usernames]);
    for (const { user_id } of r.rows) {
      if (user_id === row.author_user_id || (await areBlockedEitherDirection(row.author_user_id, user_id))) continue;
      await createNotification({
        recipientUserId: user_id,
        actorUserId: row.author_user_id,
        type: "mention",
        contentType: "vibe",
        contentId: row.id,
        metadata: { preview: (row.caption || "").slice(0, 80) },
      });
    }
  } catch (err) {
    logError("Failed to send Vibe mention notifications", { vibeId: row.id, message: err instanceof Error ? err.message : String(err) });
  }
}

// -----------------------------------------------------------------------------
// Read — GET /vibes, GET /vibes/:id
// -----------------------------------------------------------------------------

const DEFAULT_LIST_LIMIT = 20;
const MAX_LIST_LIMIT = 50;

/**
 * Newest-first, lenient-clamped limit/offset — same convention as
 * notificationsService.ts's listNotifications. `callerUserId` populates
 * each vibe's real `myReaction` field (Phase 1) — batched via
 * getUserReactionsBatch, not N+1. `authorIds` — same real "Following" tab
 * filter as pulsePostsService.ts's listPulsePosts; see
 * contentSchemas.ts's authorIdsQuerySchema doc comment. Real Privacy &
 * Safety backend — same blocked-always/muted-only-when-unfiltered
 * exclusion as pulsePostsService.ts's listPulsePosts; see that function's
 * doc comment for the full reasoning.
 */
export async function listVibes(
  options: { limit?: number; offset?: number; authorIds?: string[]; hashtag?: string; sort?: "latest" | "trending"; near?: "city" } = {},
  callerUserId: string,
): Promise<VibeView[]> {
  const limit = Math.min(Math.max(options.limit ?? DEFAULT_LIST_LIMIT, 1), MAX_LIST_LIMIT);
  const offset = Math.max(options.offset ?? 0, 0);
  const authorIds = options.authorIds && options.authorIds.length > 0 ? options.authorIds : null;
  const filter = await resolveContentAuthorFilter(authorIds, callerUserId);

  const params: unknown[] = [limit, offset];
  // Fix round 1 (VIB-B10): For You / Fresh / Trending / Orbit lists now
  // hide private accounts the caller doesn't follow, and blocks.
  const conditions: string[] = [
    appendViewerCanSeeAuthorCondition(params, callerUserId),
    // Medium round 11 (SET-B21): Hidden Words in the query itself.
    appendHiddenWordsCondition(params, callerUserId, "caption"),
  ];
  // Low round 6 (PUL-B31): Vibes the caller hid stay hidden on every device.
  params.push(callerUserId);
  conditions.push(notHiddenCondition(`$${params.length}`, "vibe", "vibes.id::text"));
  if (filter.includeAuthorIds) {
    params.push(filter.includeAuthorIds);
    conditions.push(`author_user_id = ANY($${params.length})`);
  }
  if (filter.excludeAuthorIds.length > 0) {
    params.push(filter.excludeAuthorIds);
    conditions.push(`author_user_id <> ALL($${params.length})`);
  }
  if (options.hashtag) {
    // Hashtag page: whole tag, any case.
    params.push(`(^|[^[:alnum:]_])#${options.hashtag.replace(/^#/, "")}($|[^[:alnum:]_])`);
    conditions.push(`caption ~* $${params.length}`);
  }
  if (options.near === "city") {
    // Orbit: creators in YOUR city — the first part of each person's
    // profile location ("Hyderabad, Telangana" → "hyderabad"). Nothing if
    // you haven't set one (the app says so).
    const me = await pool.query<{ location: string | null }>(`SELECT location FROM users WHERE user_id = $1`, [callerUserId]);
    const city = (me.rows[0]?.location || "").split(",")[0].trim().toLowerCase();
    if (!city) return [];
    params.push(city);
    conditions.push(`author_user_id IN (SELECT user_id FROM users WHERE lower(trim(split_part(coalesce(location, ''), ',', 1))) = $${params.length})`);
  }
  const whereClause = conditions.length > 0 ? `WHERE ${conditions.join(" AND ")}` : "";

  let sql = `SELECT * FROM vibes ${whereClause} ORDER BY created_at DESC LIMIT $1 OFFSET $2`;
  if (options.sort === "trending") {
    // Trending: real engagement (reactions + comments ×2) that fades with
    // age; only the last 7 days, and only Vibes someone actually reacted to
    // or commented on. Same formula as Pulse's Trending.
    const recent = `created_at > now() - interval '7 days'`;
    const where = whereClause ? `${whereClause} AND ${recent}` : `WHERE ${recent}`;
    sql = `
      SELECT v.* FROM (
        SELECT vv.*,
          ((SELECT count(*) FROM content_reactions cr WHERE cr.content_type = 'vibe' AND cr.content_id = vv.id::text)
           + 2 * (SELECT count(*) FROM content_comments cc WHERE cc.content_type = 'vibe' AND cc.content_id = vv.id::text)
          )::float8 AS engagement
        FROM vibes vv ${where.replace(/\b(author_user_id|created_at|caption)\b/g, "vv.$1").replace(/\bvibes\.id\b/g, "vv.id")}
      ) v
      WHERE v.engagement > 0
      ORDER BY (v.engagement + 1) / power(extract(epoch FROM (now() - v.created_at)) / 3600.0 + 2, 1.5) DESC, v.created_at DESC
      LIMIT $1 OFFSET $2`;
  }
  const result = await pool.query<VibeDbRow>(sql, params);
  const ids = result.rows.map((row) => row.id);
  const [countsById, myReactionsById, commentCountsById] = await Promise.all([
    getReactionCountsBatch(REACTION_CONTENT_TYPE, ids),
    getUserReactionsBatch(REACTION_CONTENT_TYPE, ids, callerUserId),
    getCommentCountsBatch(REACTION_CONTENT_TYPE, ids),
  ]);
  const mapped = result.rows.map((row) => mapRow(row, countsById[row.id], myReactionsById[row.id] ?? null, commentCountsById[row.id] ?? 0));
  // Hidden Words enforcement — see pulsePostsService.ts's listPulsePosts
  // doc comment for the full reasoning.
  return withRepostInfo(await filterOutHiddenWordItems(mapped, callerUserId, (vibe) => vibe.caption), "vibe", callerUserId);
}

export type GetVibeOutcome = { outcome: "found"; vibe: VibeView } | { outcome: "not_found" };

/**
 * `callerUserId` populates the real `myReaction` field (Phase 1). Pass
 * `null` when only the row itself is needed (e.g.
 * src/reactionsRegistry.ts's/src/commentsRegistry.ts's author-resolution
 * lookups) — skips the reaction AND comment-count queries entirely in that
 * case.
 */
export async function getVibe(id: string, callerUserId: string | null): Promise<GetVibeOutcome> {
  // Fix round 1 (VIB-B10): a shared Vibe link now respects blocks (either
  // direction) and private accounts, like the feeds. A null caller is an
  // internal author lookup and keeps the old behaviour.
  const params: unknown[] = [id];
  const visible = callerUserId !== null ? ` AND ${appendViewerCanSeeAuthorCondition(params, callerUserId)}` : "";
  const result = await pool.query<VibeDbRow>(`SELECT * FROM vibes WHERE id = $1${visible}`, params);
  const row = result.rows[0];
  if (!row) return { outcome: "not_found" };

  if (callerUserId === null) {
    return { outcome: "found", vibe: mapRow(row, { ...EMPTY_REACTION_COUNTS }, null, 0) };
  }
  const [reactionCounts, myReaction, commentCount] = await Promise.all([
    getReactionCounts(REACTION_CONTENT_TYPE, id),
    getUserReaction(REACTION_CONTENT_TYPE, id, callerUserId),
    getCommentCount(REACTION_CONTENT_TYPE, id),
  ]);
  const [vibe] = await withRepostInfo([mapRow(row, reactionCounts, myReaction, commentCount)], "vibe", callerUserId);
  return { outcome: "found", vibe };
}

// -----------------------------------------------------------------------------
// Delete — DELETE /vibes/:id
// -----------------------------------------------------------------------------

export type DeleteVibeOutcome = { outcome: "deleted" } | { outcome: "not_found" } | { outcome: "forbidden" };

/**
 * Author-only, same posture as pulsePostsService.ts's deletePulsePost.
 *
 * Fix: real S3 cleanup on hard-delete — same DB-delete-first, S3-cleanup-
 * after ordering as deletePulsePost, over BOTH of a Vibe's real media
 * fields (`video_url`, always set; `thumbnail_url`, nullable).
 */
export async function deleteVibe(id: string, requesterId: string): Promise<DeleteVibeOutcome> {
  const result = await pool.query<VibeDbRow>(`SELECT * FROM vibes WHERE id = $1`, [id]);
  const row = result.rows[0];
  if (!row) return { outcome: "not_found" };
  if (row.author_user_id !== requesterId) return { outcome: "forbidden" };

  await pool.query(`DELETE FROM vibes WHERE id = $1`, [id]);
  // Medium round 5 (VIB-B15): notifications about a deleted item go too.
  await pool.query(`DELETE FROM notifications WHERE content_type = $1 AND content_id = $2`, ["vibe", id]);
  await deleteS3ObjectForMediaUrl(row.video_url);
  await deleteS3ObjectForMediaUrl(row.thumbnail_url);
  await deleteS3ObjectForMediaUrl(row.image_url);
  return { outcome: "deleted" };
}
