// -----------------------------------------------------------------------------
// src/services/pulsePostsService.ts
//
// Phase 0b, Part 1 — Content persistence backend: Pulse posts. Real
// data/authorization logic behind src/contentRegistry.ts's REST routes
// (migration 1733300000000_pulse-posts.cjs: pulse_posts). See that
// migration's doc comment for the schema design rationale, including why
// there's no soft-delete `deleted_at` column.
//
// Response field names mirror mockData.ts's mockPosts shape as closely as
// reasonable (id, caption, createdAt, mood, audioContext) — same
// "best-effort mirror, not a verified live wire contract" posture
// worldPostsService.ts's own doc comment describes for Worlds' posts,
// since getPostsFromApi() only ever fell back to the mock array, never
// actually reached a real endpoint before this task. `author`/`handle`/
// `avatar` are deliberately NOT denormalized here — same "resolve
// identity against your own user-profile store" precedent as
// GET /users/resolve and group chat's membership roster.
//
// `reactionCounts`/`myReaction` are real as of Phase 1 (Reactions) — see
// reactionsService.ts's module doc comment. `commentCount` is real as of
// Phase 2 (Comments) — see commentsService.ts's module doc comment; same
// retrofit shape as reactionCounts/myReaction, replacing the earlier
// hardcoded `0` placeholder.
// -----------------------------------------------------------------------------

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
import { resolveContentAuthorFilter, appendViewerCanSeeAuthorCondition, canViewerSeeAuthorContent } from "./privacyService.js";
import { appendHiddenWordsCondition, filterOutHiddenWordItems } from "./keywordFilterService.js";
import { deleteS3ObjectForMediaUrl } from "./s3Client.js";
import { MOODS } from "../moods.js";
import { getBookTitles, removeChapter } from "./booksService.js";
import { areBlockedEitherDirection } from "./privacyService.js";
import { createNotification } from "./notificationsService.js";
import { logError } from "../logger.js";

export type MediaKind = "image" | "video";

const REACTION_CONTENT_TYPE = "pulse_post" as const;

export interface PulseMusic {
  url: string;
  title: string;
  startMs?: number;
  durationS?: number;
}

export interface ArticleCover {
  theme?: string;
  imageUrl?: string;
}

export interface PulsePostView {
  id: string;
  /** Low round 6 (PUL-B36): how many times it was reposted, and by me. */
  repostCount?: number;
  repostedByMe?: boolean;
  authorUserId: string;
  caption: string;
  mediaUrl: string | null;
  mediaKind: MediaKind | null;
  audioContext: string | null;
  mood: string | null;
  bgColor: string | null;
  music: PulseMusic | null;
  muteOriginal: boolean;
  /** "article" = Write Article post (has a title, maybe a cover). */
  kind: "post" | "article";
  title: string | null;
  cover: ArticleCover | null;
  /** When this article is a chapter of a book. */
  book: { id: string; title: string | null; chapterNumber: number } | null;
  createdAt: string;
  reactionCounts: Record<ReactionType, number>;
  myReaction: ReactionType | null;
  commentCount: number;
  /** Time Capsule: when it opens (ISO), or null. */
  unlockAt: string | null;
  /** True for everyone but the author until unlockAt: the content fields above are empty. */
  sealed: boolean;
  /** Only ever true for the author: a scheduled post that isn't live yet (createdAt = when it goes live). */
  scheduled: boolean;
  /** A real poll (the caption is the question), or null. */
  poll: PulsePollView | null;
  /** People tagged "with" in the post. */
  taggedUserIds: string[];
  /** Improvements round 6 (PUL-I06): when the author last changed the text, or null. */
  editedAt: string | null;
  /** PUL-P-I06: the author's description of the photo, for screen readers. */
  mediaAlt: string | null;
  /** PUL-P-I05: the link card the author kept on the post, or null. */
  linkPreview: PulseLinkPreview | null;
  /** 3D round S3: frame with depth around a photo post, or null. */
  frame3d: string | null;
}

export interface PulseLinkPreview {
  url: string;
  title: string;
  description?: string;
  siteName?: string;
  imageUrl?: string;
}

export interface PulsePollView {
  options: { id: string; text: string; votes: number }[];
  totalVotes: number;
  /** The caller's chosen option id, or null. */
  myVote: string | null;
}

interface PollData { counts: Record<string, number>; mine: string | null }

interface PulsePostDbRow {
  id: string;
  author_user_id: string;
  caption: string;
  media_url: string | null;
  media_kind: MediaKind | null;
  audio_context: string | null;
  mood: string | null;
  bg_color: string | null;
  music: PulseMusic | null;
  mute_original: boolean | null;
  kind: string | null;
  title: string | null;
  cover: ArticleCover | null;
  book_id: string | null;
  chapter_number: number | null;
  created_at: string;
  unlock_at?: string | Date | null;
  poll?: { options: { id: string; text: string }[] } | null;
  tagged_user_ids?: string[] | null;
  edited_at?: string | Date | null;
  media_alt?: string | null;
  frame3d?: string | null;
  link_preview?: PulseLinkPreview | null;
}

function mapRow(
  row: PulsePostDbRow,
  reactionCounts: Record<ReactionType, number>,
  myReaction: ReactionType | null,
  commentCount: number,
  viewerUserId: string | null = null,
  pollData: PollData | null = null,
): PulsePostView {
  const view = mapRowRaw(row, reactionCounts, myReaction, commentCount);
  const now = Date.now();
  const isAuthor = viewerUserId !== null && viewerUserId === row.author_user_id;
  const unlockAt = row.unlock_at ? new Date(row.unlock_at).toISOString() : null;
  view.unlockAt = unlockAt;
  view.scheduled = isAuthor && new Date(row.created_at).getTime() > now;
  view.taggedUserIds = Array.isArray(row.tagged_user_ids) ? row.tagged_user_ids : [];
  if (row.poll && Array.isArray(row.poll.options)) {
    const counts = pollData?.counts ?? {};
    const options = row.poll.options.map((o) => ({ id: o.id, text: o.text, votes: counts[o.id] ?? 0 }));
    view.poll = { options, totalVotes: options.reduce((n, o) => n + o.votes, 0), myVote: pollData?.mine ?? null };
  }
  // Time Capsule: nobody but the author receives anything readable before it opens.
  if (unlockAt && new Date(unlockAt).getTime() > now && !isAuthor) {
    view.sealed = true;
    view.caption = "";
    view.mediaUrl = null;
    view.mediaKind = null;
    view.audioContext = null;
    view.music = null;
    view.title = null;
    view.cover = null;
    view.poll = null;
    view.taggedUserIds = [];
    view.mediaAlt = null;
    view.linkPreview = null;
    view.frame3d = null;
  }
  return view;
}

function mapRowRaw(
  row: PulsePostDbRow,
  reactionCounts: Record<ReactionType, number>,
  myReaction: ReactionType | null,
  commentCount: number,
): PulsePostView {
  return {
    id: row.id,
    authorUserId: row.author_user_id,
    caption: row.caption,
    mediaUrl: row.media_url,
    mediaKind: row.media_kind,
    audioContext: row.audio_context,
    mood: row.mood,
    bgColor: row.bg_color ?? null,
    music: row.music ?? null,
    muteOriginal: !!row.mute_original,
    kind: row.kind === "article" ? "article" : "post",
    title: row.title ?? null,
    cover: row.cover ?? null,
    book: row.book_id ? { id: row.book_id, title: null, chapterNumber: Number(row.chapter_number) || 1 } : null,
    createdAt: row.created_at,
    reactionCounts,
    myReaction,
    commentCount,
    unlockAt: null,
    sealed: false,
    scheduled: false,
    poll: null,
    taggedUserIds: [],
    editedAt: row.edited_at ? new Date(row.edited_at).toISOString() : null,
    mediaAlt: row.media_alt ?? null,
    linkPreview: row.link_preview ?? null,
    frame3d: row.frame3d ?? null,
  };
}

/** Poll vote counts + the caller's own vote for many posts, in one query. */
async function getPollDataBatch(ids: string[], callerUserId: string | null): Promise<Record<string, PollData>> {
  const out: Record<string, PollData> = {};
  if (ids.length === 0) return out;
  const r = await pool.query<{ post_id: string; option_id: string; n: string; mine: boolean }>(
    `SELECT post_id, option_id, count(*)::text AS n, bool_or(user_id = $2) AS mine
       FROM pulse_poll_votes WHERE post_id = ANY($1::uuid[]) GROUP BY post_id, option_id`,
    [ids, callerUserId ?? ""],
  );
  for (const row of r.rows) {
    const d = (out[row.post_id] ??= { counts: {}, mine: null });
    d.counts[row.option_id] = Number(row.n);
    if (row.mine) d.mine = row.option_id;
  }
  return out;
}

/** A post the caller may see: live (or their own scheduled one). */
const VISIBLE_TO = (callerParam: string) => `(created_at <= now() OR author_user_id = ${callerParam})`;

// -----------------------------------------------------------------------------
// Create — POST /posts
// -----------------------------------------------------------------------------

export interface CreatePulsePostInput {
  caption?: string;
  mediaUrl?: string;
  mediaKind?: MediaKind;
  audioContext?: string;
  mood?: string;
  bgColor?: string;
  music?: PulseMusic;
  muteOriginal?: boolean;
  kind?: "post" | "article";
  title?: string;
  cover?: ArticleCover;
  /** Schedule: goes live (and is first seen by anyone else) at this time. */
  scheduledFor?: string;
  /** Time Capsule: everyone else sees it sealed until this time. */
  unlockAt?: string;
  /** Poll options (the caption is the question). */
  pollOptions?: string[];
  /** People tagged "with" in the post (account ids). */
  taggedUserIds?: string[];
  /** PUL-P-I06: description of the photo. */
  mediaAlt?: string;
  /** PUL-P-I05: link card shown under the post. */
  linkPreview?: PulseLinkPreview;
  /** 3D round S3: frame around a photo post (kept only for image posts). */
  frame3d?: string;
}

export async function createPulsePost(authorUserId: string, input: CreatePulsePostInput): Promise<PulsePostView> {
  const pollJson = input.pollOptions && input.pollOptions.length >= 2
    ? JSON.stringify({ options: input.pollOptions.map((text, i) => ({ id: `o${i + 1}`, text })) })
    : null;
  const tagged = await sanitizeTaggedUsers(authorUserId, input.taggedUserIds ?? []);
  const result = await pool.query<PulsePostDbRow>(
    `INSERT INTO pulse_posts (author_user_id, caption, media_url, media_kind, audio_context, mood, bg_color, music, mute_original, kind, title, cover,
                              created_at, unlock_at, poll, tagged_user_ids, media_alt, link_preview, frame3d)
     VALUES ($1, $2, $3, $4, $5, $6, $7, $8, $9, $10, $11, $12, COALESCE($13::timestamptz, now()), $14, $15::jsonb, $16, $17, $18::jsonb, $19)
     RETURNING *`,
    [
      authorUserId,
      input.caption ?? "",
      input.mediaUrl ?? null,
      input.mediaKind ?? null,
      input.audioContext ?? input.music?.title ?? null,
      input.mood ?? null,
      input.mediaUrl ? null : (input.bgColor ?? null),
      input.music ? JSON.stringify(input.music) : null,
      input.mediaKind === "video" ? !!input.muteOriginal : false,
      input.kind === "article" ? "article" : "post",
      input.kind === "article" ? (input.title ?? null) : null,
      input.kind === "article" && input.cover ? JSON.stringify(input.cover) : null,
      input.scheduledFor ?? null,
      input.unlockAt ?? null,
      input.kind === "article" ? null : pollJson,
      tagged,
      input.mediaUrl && input.mediaAlt?.trim() ? input.mediaAlt.trim().slice(0, 500) : null,
      input.linkPreview ? JSON.stringify(input.linkPreview) : null,
      input.mediaUrl && input.mediaKind === "image" && input.kind !== "article" ? (input.frame3d ?? null) : null,
    ],
  );
  const row = result.rows[0];
  // Live now (not scheduled) → tell @mentioned / tagged people right away.
  // Scheduled posts are picked up by notifyDueMentions() when they go live.
  if (new Date(row.created_at).getTime() <= Date.now()) void notifyMentionsForPost(row.id);
  // A freshly created post has no reactions or comments yet — correct by
  // construction, no query needed.
  return mapRow(row, { ...EMPTY_REACTION_COUNTS }, null, 0, authorUserId, pollJson ? { counts: {}, mine: null } : null);
}

/** Keeps real, distinct accounts (max 20), never the author or anyone blocked either way. */
async function sanitizeTaggedUsers(authorUserId: string, ids: string[]): Promise<string[]> {
  const unique = Array.from(new Set(ids.filter((x) => typeof x === "string" && x && x !== authorUserId))).slice(0, 20);
  if (!unique.length) return [];
  const r = await pool.query<{ user_id: string }>(`SELECT user_id FROM users WHERE user_id = ANY($1)`, [unique]);
  const out: string[] = [];
  for (const { user_id } of r.rows) if (!(await areBlockedEitherDirection(authorUserId, user_id))) out.push(user_id);
  return out;
}

// -----------------------------------------------------------------------------
// @mentions and tags → real notifications, once, when the post goes live.
// -----------------------------------------------------------------------------

const MENTION_RE = /(^|[^A-Za-z0-9_@])@([A-Za-z0-9_.]{2,30})/g;

export function extractMentionUsernames(caption: string): string[] {
  const out = new Set<string>();
  for (const m of caption.matchAll(MENTION_RE)) out.add(m[2].replace(/\.+$/, "").toLowerCase());
  return Array.from(out).slice(0, 30);
}

/** Notifies everyone @mentioned or tagged in one post. Claims the post first, so it never runs twice. */
export async function notifyMentionsForPost(postId: string): Promise<number> {
  try {
    const claimed = await pool.query<PulsePostDbRow>(
      `UPDATE pulse_posts SET mentions_notified_at = now()
        WHERE id = $1 AND mentions_notified_at IS NULL AND created_at <= now()
        RETURNING *`,
      [postId],
    );
    const row = claimed.rows[0];
    if (!row) return 0;
    const usernames = extractMentionUsernames(row.caption || "");
    const mentioned = usernames.length
      ? (await pool.query<{ user_id: string }>(`SELECT user_id FROM users WHERE lower(username) = ANY($1)`, [usernames])).rows.map((r) => r.user_id)
      : [];
    const tagged = Array.isArray(row.tagged_user_ids) ? row.tagged_user_ids : [];
    const sealed = !!row.unlock_at && new Date(row.unlock_at).getTime() > Date.now();
    let sent = 0;
    for (const userId of Array.from(new Set([...mentioned, ...tagged]))) {
      if (userId === row.author_user_id || (await areBlockedEitherDirection(row.author_user_id, userId))) continue;
      await createNotification({
        recipientUserId: userId,
        actorUserId: row.author_user_id,
        type: "mention",
        contentType: "pulse_post",
        contentId: row.id,
        metadata: { tagged: tagged.includes(userId) && !mentioned.includes(userId), ...(sealed ? { sealed: true } : { preview: (row.caption || "").slice(0, 80) }) },
      });
      sent++;
    }
    return sent;
  } catch (err) {
    logError("Failed to send mention notifications", { postId, message: err instanceof Error ? err.message : String(err) });
    return 0;
  }
}

/** Every minute: scheduled posts that have just gone live notify their mentions/tags. */
export async function notifyDueMentions(): Promise<void> {
  try {
    const due = await pool.query<{ id: string }>(
      `SELECT id FROM pulse_posts WHERE mentions_notified_at IS NULL AND created_at <= now() ORDER BY created_at LIMIT 200`,
    );
    for (const { id } of due.rows) await notifyMentionsForPost(id);
  } catch (err) {
    logError("Scheduled mention sweep failed", { message: err instanceof Error ? err.message : String(err) });
  }
}

// -----------------------------------------------------------------------------
// Polls — POST /posts/:id/poll-vote
// -----------------------------------------------------------------------------

export type VotePollOutcome = { outcome: "ok"; poll: PulsePollView } | { outcome: "not_found" } | { outcome: "invalid" };

/** One vote per person; voting again changes it; `optionId: null` removes it. */
export async function votePulsePoll(postId: string, userId: string, optionId: string | null): Promise<VotePollOutcome> {
  const r = await pool.query<PulsePostDbRow>(`SELECT * FROM pulse_posts WHERE id = $1 AND ${VISIBLE_TO("$2")}`, [postId, userId]);
  const row = r.rows[0];
  if (!row || !row.poll) return { outcome: "not_found" };
  if (row.unlock_at && new Date(row.unlock_at).getTime() > Date.now() && row.author_user_id !== userId) return { outcome: "not_found" };
  if (optionId === null) {
    await pool.query(`DELETE FROM pulse_poll_votes WHERE post_id = $1 AND user_id = $2`, [postId, userId]);
  } else {
    if (!row.poll.options.some((o) => o.id === optionId)) return { outcome: "invalid" };
    await pool.query(
      `INSERT INTO pulse_poll_votes (post_id, user_id, option_id) VALUES ($1, $2, $3)
       ON CONFLICT (post_id, user_id) DO UPDATE SET option_id = EXCLUDED.option_id, created_at = now()`,
      [postId, userId, optionId],
    );
  }
  const data = (await getPollDataBatch([postId], userId))[postId] ?? { counts: {}, mine: null };
  return { outcome: "ok", poll: mapRow(row, { ...EMPTY_REACTION_COUNTS }, null, 0, userId, data).poll! };
}

// -----------------------------------------------------------------------------
// Read — GET /posts, GET /posts/:id
// -----------------------------------------------------------------------------

const DEFAULT_LIST_LIMIT = 20;
const MAX_LIST_LIMIT = 50;

/**
 * Newest-first, lenient-clamped limit/offset — same convention as
 * notificationsService.ts's listNotifications. `callerUserId` populates
 * each post's real `myReaction` field (Phase 1) — batched via
 * getUserReactionsBatch, not N+1. `authorIds`, when present and
 * non-empty, restricts the feed to posts authored by one of those users —
 * this is what powers a real "Following" tab client-side (see
 * contentSchemas.ts's authorIdsQuerySchema doc comment): the client
 * resolves its own following list first, then passes those ids here.
 *
 * Real Privacy & Safety backend — `resolveContentAuthorFilter`
 * (privacyService.ts) decides the real exclusion/inclusion set: always
 * excludes authors `callerUserId` has blocked or is blocked by (both
 * directions); additionally excludes MUTED authors, but ONLY on a true
 * general/unfiltered feed query (`authorIds` absent) — a direct,
 * author-filtered visit to a muted user's profile still shows their
 * content, matching this app's own "muted users' posts just don't show up
 * in your feed" copy; and, when `authorIds` IS present, additionally
 * removes any author whose account is private and not followed by the
 * caller (see that function's doc comment for the full reasoning).
 * contentRegistry.ts separately checks isPrivateAndLockedForViewer for the
 * exact single-requested-author case to decide whether to report
 * `isPrivateAndLocked: true` back to the caller — this function only ever
 * silently returns fewer rows, it never reports WHY a row is missing.
 *
 * Hidden Words enforcement — after every other filter, also hides any
 * post whose caption contains one of the CALLER's own hidden words (see
 * keywordFilterService.ts's module doc comment for the confirmed, real
 * distinction between Hidden Words, here, and Keyword Filters, which
 * instead hides COMMENTS — commentsService.ts's listComments).
 */
export async function listPulsePosts(
  options: { limit?: number; offset?: number; authorIds?: string[]; mood?: string; sort?: "latest" | "trending"; hashtag?: string; taggedUserId?: string; regionalBoost?: boolean; followingOnly?: boolean; lessMoods?: string[] } = {},
  callerUserId: string,
): Promise<PulsePostView[]> {
  const limit = Math.min(Math.max(options.limit ?? DEFAULT_LIST_LIMIT, 1), MAX_LIST_LIMIT);
  const offset = Math.max(options.offset ?? 0, 0);
  const authorIds = options.authorIds && options.authorIds.length > 0 ? options.authorIds : null;
  const filter = await resolveContentAuthorFilter(authorIds, callerUserId);

  const conditions: string[] = [];
  const params: unknown[] = [limit, offset];
  // Scheduled posts stay hidden until they go live (the author sees theirs).
  params.push(callerUserId);
  const callerParam = `$${params.length}`;
  conditions.push(VISIBLE_TO(callerParam));
  // Fix round 1 (SET-B08, PUL-B18): For You, Trending and hashtag pages now
  // hide private accounts the caller doesn't follow (and blocks), not only
  // the author-filtered Following/profile queries.
  conditions.push(appendViewerCanSeeAuthorCondition(params, callerUserId));
  // Medium round 11 (SET-B21): Hidden Words in the query itself.
  conditions.push(appendHiddenWordsCondition(params, callerUserId, "caption"));
  // Low round 6 (PUL-B31): posts the caller hid stay hidden on every device.
  conditions.push(notHiddenCondition(callerParam, "pulse_post", "pulse_posts.id::text"));
  if (options.hashtag) {
    // Hashtag page: whole-tag, case-insensitive. Never matches a sealed
    // Time Capsule (that would leak what's inside).
    const tag = options.hashtag.replace(/^#/, "");
    params.push(`(^|[^[:alnum:]_])#${tag}($|[^[:alnum:]_])`);
    conditions.push(`caption ~* $${params.length}`);
    conditions.push(`(unlock_at IS NULL OR unlock_at <= now() OR author_user_id = ${callerParam})`);
  }
  if (options.taggedUserId) {
    params.push(options.taggedUserId);
    conditions.push(`$${params.length} = ANY(tagged_user_ids)`);
  }
  if (filter.includeAuthorIds) {
    params.push(filter.includeAuthorIds);
    conditions.push(`author_user_id = ANY($${params.length})`);
  }
  if (filter.excludeAuthorIds.length > 0) {
    params.push(filter.excludeAuthorIds);
    conditions.push(`author_user_id <> ALL($${params.length})`);
  }
  if (options.mood) {
    // Mood tab on the Pulse feed — case-insensitive so "Inspire" and
    // "inspire" (older clients) both match.
    params.push(options.mood);
    conditions.push(`lower(mood) = lower($${params.length})`);
  }
  // Improvements round 8 (SET-I18): Feed Preferences.
  if (options.followingOnly) {
    conditions.push(`(author_user_id = ${callerParam} OR author_user_id IN (SELECT followee_id FROM follows WHERE follower_id = ${callerParam}))`);
  }
  if (!options.mood && options.lessMoods && options.lessMoods.length > 0) {
    params.push(options.lessMoods);
    conditions.push(`lower(COALESCE(mood, '')) <> ALL($${params.length})`);
  }
  const whereClause = conditions.length > 0 ? `WHERE ${conditions.join(" AND ")}` : "";

  let sql = `SELECT * FROM pulse_posts ${whereClause} ORDER BY created_at DESC LIMIT $1 OFFSET $2`;
  if (options.regionalBoost && options.sort !== "trending") {
    // Feed Preferences → Regional Content Boost: posts from the last 3 days by
    // creators in YOUR city (from profile location, "City, Country") come
    // first; everything else follows newest-first. No city on your profile =
    // the normal feed.
    sql = `SELECT * FROM pulse_posts ${whereClause}
      ORDER BY (
        created_at > now() - interval '3 days'
        AND COALESCE((SELECT lower(trim(split_part(me.location, ',', 1))) FROM users me WHERE me.user_id = ${callerParam}), '') <> ''
        AND (SELECT lower(trim(split_part(au.location, ',', 1))) FROM users au WHERE au.user_id = pulse_posts.author_user_id)
            = (SELECT lower(trim(split_part(me.location, ',', 1))) FROM users me WHERE me.user_id = ${callerParam})
      ) DESC NULLS LAST, created_at DESC
      LIMIT $1 OFFSET $2`;
  }
  if (options.sort === "trending") {
    // Trending = "Rising": real engagement (reactions + comments, comments
    // weigh double) that decays with age, so a fresh post with real buzz
    // can beat an old popular one. Only the last 7 days compete.
    const recent = `created_at > now() - interval '${TRENDING_WINDOW_DAYS} days'`;
    const where = whereClause ? `${whereClause} AND ${recent}` : `WHERE ${recent}`;
    sql = `
      SELECT p.* FROM (
        SELECT pp.*,
          ((SELECT count(*) FROM content_reactions cr WHERE cr.content_type = 'pulse_post' AND cr.content_id = pp.id::text)
           + 2 * (SELECT count(*) FROM content_comments cc WHERE cc.content_type = 'pulse_post' AND cc.content_id = pp.id::text)
          )::float8 AS engagement
        FROM pulse_posts pp ${where.replace(/\b(author_user_id|mood|created_at|caption|unlock_at)\b/g, "pp.$1").replace(/\bpulse_posts\.id\b/g, "pp.id")}
      ) p
      WHERE p.engagement > 0
      ORDER BY (p.engagement + 1) / power(extract(epoch FROM (now() - p.created_at)) / 3600.0 + 2, 1.5) DESC, p.created_at DESC
      LIMIT $1 OFFSET $2`;
  }
  const result = await pool.query<PulsePostDbRow>(sql, params);
  const ids = result.rows.map((row) => row.id);
  const [countsById, myReactionsById, commentCountsById, pollById] = await Promise.all([
    getReactionCountsBatch(REACTION_CONTENT_TYPE, ids),
    getUserReactionsBatch(REACTION_CONTENT_TYPE, ids, callerUserId),
    getCommentCountsBatch(REACTION_CONTENT_TYPE, ids),
    getPollDataBatch(ids.filter((_, i) => !!result.rows[i].poll), callerUserId),
  ]);
  const mapped = result.rows.map((row) => mapRow(row, countsById[row.id], myReactionsById[row.id] ?? null, commentCountsById[row.id] ?? 0, callerUserId, pollById[row.id] ?? null));
  return withRepostInfo(await withBookTitles(await filterOutHiddenWordItems(mapped, callerUserId, (post) => post.caption)), "pulse_post", callerUserId);
}

/** How far back Trending looks. */
export const TRENDING_WINDOW_DAYS = 7;

export interface MoodWeather {
  /** Posts per mood in the last 24 hours (moods with none are 0). */
  last24h: Record<string, number>;
  /** Total posts with a mood in the last 24 hours. */
  total24h: number;
  /** Newest post time per mood (ISO), for "new since you last looked" dots. */
  latestAt: Record<string, string | null>;
}

/**
 * GET /posts/moods — the community's mood right now ("Mood Weather").
 * Counts only, nobody's content is revealed, so blocked/private filtering
 * isn't needed here.
 */
export async function getMoodWeather(): Promise<MoodWeather> {
  const result = await pool.query<{ mood: string; n24: string; latest: Date | string | null }>(
    `SELECT mood,
            count(*) FILTER (WHERE created_at > now() - interval '24 hours') AS n24,
            max(created_at) AS latest
       FROM pulse_posts
      WHERE mood = ANY($1) AND created_at <= now()
      GROUP BY mood`,
    [Array.from(MOODS)],
  );
  const last24h: Record<string, number> = Object.fromEntries(MOODS.map((m) => [m, 0]));
  const latestAt: Record<string, string | null> = Object.fromEntries(MOODS.map((m) => [m, null]));
  for (const r of result.rows) {
    last24h[r.mood] = Number(r.n24) || 0;
    latestAt[r.mood] = r.latest ? new Date(r.latest).toISOString() : null;
  }
  return { last24h, total24h: Object.values(last24h).reduce((a, b) => a + b, 0), latestAt };
}

/** Fills in book titles for chapter posts (one query for the whole list). */
async function withBookTitles<T extends PulsePostView>(posts: T[]): Promise<T[]> {
  const ids = posts.map((p) => p.book?.id).filter((x): x is string => !!x);
  if (ids.length === 0) return posts;
  const titles = await getBookTitles(ids);
  for (const p of posts) if (p.book) p.book.title = titles[p.book.id] ?? null;
  return posts;
}

export type GetPulsePostOutcome = { outcome: "found"; post: PulsePostView } | { outcome: "not_found" };

/**
 * `callerUserId` populates the real `myReaction` field (Phase 1). Pass
 * `null` when only the row itself is needed and reaction/comment-count data
 * would be wasted work (e.g. src/reactionsRegistry.ts's/
 * src/commentsRegistry.ts's author-resolution lookups) — skips the
 * reaction AND comment-count queries entirely in that case.
 */
export async function getPulsePost(id: string, callerUserId: string | null): Promise<GetPulsePostOutcome> {
  const result = await pool.query<PulsePostDbRow>(`SELECT * FROM pulse_posts WHERE id = $1`, [id]);
  const row = result.rows[0];
  if (!row) return { outcome: "not_found" };
  // A scheduled post doesn't exist yet for anyone but its author.
  if (callerUserId !== null && callerUserId !== row.author_user_id && new Date(row.created_at).getTime() > Date.now()) {
    return { outcome: "not_found" };
  }
  // Fix round 1 (PUL-B17): a post from someone who blocked you (or whom
  // you blocked), or from a private account you don't follow, doesn't
  // exist for you either — same rule as the feeds.
  if (callerUserId !== null && callerUserId !== row.author_user_id && !(await canViewerSeeAuthorContent(callerUserId, row.author_user_id))) {
    return { outcome: "not_found" };
  }

  if (callerUserId === null) {
    // Skips reaction AND comment-count queries entirely — this branch
    // exists for callers (e.g. reactionsRegistry.ts's/commentsRegistry.ts's
    // author-resolution lookups) that only need authorUserId, discarding
    // everything else.
    return { outcome: "found", post: mapRow(row, { ...EMPTY_REACTION_COUNTS }, null, 0) };
  }
  const [reactionCounts, myReaction, commentCount, pollData] = await Promise.all([
    getReactionCounts(REACTION_CONTENT_TYPE, id),
    getUserReaction(REACTION_CONTENT_TYPE, id, callerUserId),
    getCommentCount(REACTION_CONTENT_TYPE, id),
    row.poll ? getPollDataBatch([id], callerUserId) : Promise.resolve({} as Record<string, PollData>),
  ]);
  const [post] = await withRepostInfo(await withBookTitles([mapRow(row, reactionCounts, myReaction, commentCount, callerUserId, pollData[id] ?? null)]), "pulse_post", callerUserId);
  return { outcome: "found", post };
}

// -----------------------------------------------------------------------------
// Delete — DELETE /posts/:id
// -----------------------------------------------------------------------------

export type DeletePulsePostOutcome = { outcome: "deleted" } | { outcome: "not_found" } | { outcome: "forbidden" };

/**
 * Author-only — this phase has no moderator/admin concept for Pulse posts
 * (unlike Worlds' posts, which have a real owner/admin/moderator roster to
 * check against; a Pulse post has no such container). Re-derives the real
 * author from the row, never trusts a client-supplied claim.
 *
 * Fix: real S3 cleanup on hard-delete — the DB row is deleted first (same
 * "DB delete never blocked by S3 cleanup" ordering dataRetentionJob.ts's
 * sweepPulsePosts uses, and for the identical reason), then the row's
 * `media_url` (if any) is cleaned up via s3Client.ts's
 * deleteS3ObjectForMediaUrl, which never throws.
 */
export type UpdatePulsePostOutcome =
  | { outcome: "updated"; post: PulsePostView }
  | { outcome: "not_found" }
  | { outcome: "forbidden" }
  | { outcome: "empty" }
  | { outcome: "too_long" };

/**
 * PATCH /posts/:id — author-only caption edit. A post with no media must
 * keep some text (same rule as create). Reaction/comment data is re-read so
 * the returned post is complete.
 */
export async function updatePulsePostCaption(
  id: string,
  requesterId: string,
  caption: string,
  article: { title?: string; cover?: ArticleCover | null } = {},
  /** 3D round S3: a new frame, null to remove it, undefined to leave it. */
  frame3d?: string | null,
): Promise<UpdatePulsePostOutcome> {
  const result = await pool.query<PulsePostDbRow>(`SELECT * FROM pulse_posts WHERE id = $1`, [id]);
  const row = result.rows[0];
  if (!row) return { outcome: "not_found" };
  if (row.author_user_id !== requesterId) return { outcome: "forbidden" };
  if (!row.media_url && caption.trim().length === 0) return { outcome: "empty" };
  const isArticle = row.kind === "article";
  if (!isArticle && caption.length > 4000) return { outcome: "too_long" };

  if (isArticle) {
    await pool.query(
      `UPDATE pulse_posts SET caption = $2, title = COALESCE($3, title), cover = CASE WHEN $5 THEN $4::jsonb ELSE cover END,
              edited_at = CASE WHEN caption IS DISTINCT FROM $2 OR ($3::text IS NOT NULL AND title IS DISTINCT FROM $3) THEN now() ELSE edited_at END
        WHERE id = $1`,
      [id, caption, article.title ?? null, article.cover ? JSON.stringify(article.cover) : null, article.cover !== undefined],
    );
  } else {
    await pool.query(
      `UPDATE pulse_posts SET caption = $2, edited_at = CASE WHEN caption IS DISTINCT FROM $2 THEN now() ELSE edited_at END WHERE id = $1`,
      [id, caption],
    );
  }
  // 3D round S3: only photo posts keep a frame.
  if (frame3d !== undefined && !isArticle && row.media_url && row.media_kind === "image") {
    await pool.query(`UPDATE pulse_posts SET frame3d = $2 WHERE id = $1`, [id, frame3d]);
  }
  const fresh = await getPulsePost(id, requesterId);
  if (fresh.outcome !== "found") return { outcome: "not_found" };
  return { outcome: "updated", post: fresh.post };
}

export async function deletePulsePost(id: string, requesterId: string): Promise<DeletePulsePostOutcome> {
  const result = await pool.query<PulsePostDbRow>(`SELECT * FROM pulse_posts WHERE id = $1`, [id]);
  const row = result.rows[0];
  if (!row) return { outcome: "not_found" };
  if (row.author_user_id !== requesterId) return { outcome: "forbidden" };

  // A deleted chapter leaves its book first, so the later chapters move up (no gaps).
  if (row.book_id) await removeChapter(row.book_id, id, requesterId);
  await pool.query(`DELETE FROM pulse_posts WHERE id = $1`, [id]);
  // Medium round 5 (VIB-B15): notifications about a deleted item go too.
  await pool.query(`DELETE FROM notifications WHERE content_type = $1 AND content_id = $2`, ["pulse_post", id]);
  await deleteS3ObjectForMediaUrl(row.media_url);
  return { outcome: "deleted" };
}
