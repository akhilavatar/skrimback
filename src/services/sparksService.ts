// -----------------------------------------------------------------------------
// src/services/sparksService.ts
//
// Phase 0b, Part 1 — Content persistence backend: Sparks. Real
// data/authorization logic behind src/contentRegistry.ts's REST routes
// (migration 1733400000000_sparks.cjs: sparks). See that migration's doc
// comment for the schema design rationale, including the collab-fields
// scope decision and why there's no soft-delete `deleted_at` column.
//
// Response field names mirror mockData.ts's mockSparks shape as closely
// as reasonable (id, type, textContent/mediaUrl/backgroundTheme, mood,
// createdAt/expiresAt) — same "best-effort mirror, not a verified live
// wire contract" posture as pulsePostsService.ts. `reactionCounts`/
// `myReaction` are real as of Phase 1 (Reactions) — see
// reactionsService.ts's module doc comment. `commentCount` is real as of
// Phase 2 (Comments) — see commentsService.ts's module doc comment; same
// retrofit shape as reactionCounts/myReaction. Confirmed (not assumed)
// before this phase built commentsService.ts: Sparks has no comment UI
// anywhere in main-app today (only an unrelated "reply sends a chat
// message" feature) — this retrofit still applies here for schema
// consistency across all three content types, even though nothing in
// main-app populates it yet.
// -----------------------------------------------------------------------------

import { extractMentionUsernames } from "./pulsePostsService.js";
import type { SparkDecorations } from "../validators/contentSchemas.js";
import { logError } from "../logger.js";
import { pool } from "../db/pool.js";
import { createNotification } from "./notificationsService.js";
import {
  EMPTY_REACTION_COUNTS,
  getReactionCounts,
  getReactionCountsBatch,
  getUserReaction,
  getUserReactionsBatch,
  type ReactionType,
} from "./reactionsService.js";
import { getCommentCount, getCommentCountsBatch } from "./commentsService.js";
import { resolveContentAuthorFilter, areBlockedEitherDirection, appendViewerCanSeeAuthorCondition } from "./privacyService.js";
import { appendHiddenWordsCondition, filterOutHiddenWordItems } from "./keywordFilterService.js";
import { deleteS3ObjectForMediaUrl } from "./s3Client.js";
import type { ReshareContentType } from "../types/repost.types.js";

export type SparkType = "text" | "image" | "video";
export type CollabStatus = "pending" | "accepted" | "declined";
export type SparkVisibility = "everyone" | "followers" | "close_friends";

const REACTION_CONTENT_TYPE = "spark" as const;

/**
 * A Spark's expiry window — always exactly 24h from creation. A single
 * constant, not a DB trigger/generated column, so this is easy to find
 * and change in one place (see the migration's doc comment).
 */
const SPARK_TTL_MS = 24 * 60 * 60 * 1000;

export interface SparkView {
  id: string;
  authorUserId: string;
  type: SparkType;
  textContent: string | null;
  mediaUrl: string | null;
  backgroundTheme: string | null;
  mood: string | null;
  visibility: SparkVisibility;
  collabPartnerUserId: string | null;
  collabStatus: CollabStatus | null;
  resharedFromContentType: ReshareContentType | null;
  resharedFromContentId: string | null;
  music: { url: string; title: string; startMs?: number; durationS?: number } | null;
  mediaDurationS: number | null;
  /** SPK-B01: stickers, text, filter, trim and tags, as saved. */
  decorations: SparkDecorations | null;
  createdAt: string;
  expiresAt: string;
  reactionCounts: Record<ReactionType, number>;
  myReaction: ReactionType | null;
  commentCount: number;
}

interface SparkDbRow {
  id: string;
  author_user_id: string;
  type: SparkType;
  text_content: string | null;
  media_url: string | null;
  background_theme: string | null;
  mood: string | null;
  visibility: SparkVisibility;
  collab_partner_user_id: string | null;
  collab_status: CollabStatus | null;
  reshared_from_content_type: ReshareContentType | null;
  reshared_from_content_id: string | null;
  created_at: string;
  expires_at: string;
}

function mapRow(
  row: SparkDbRow,
  reactionCounts: Record<ReactionType, number>,
  myReaction: ReactionType | null,
  commentCount: number,
): SparkView {
  return {
    id: row.id,
    authorUserId: row.author_user_id,
    type: row.type,
    textContent: row.text_content,
    mediaUrl: row.media_url,
    backgroundTheme: row.background_theme,
    mood: row.mood,
    visibility: row.visibility,
    collabPartnerUserId: row.collab_partner_user_id,
    collabStatus: row.collab_status,
    resharedFromContentType: row.reshared_from_content_type,
    resharedFromContentId: row.reshared_from_content_id,
    music: (row as any).music ?? null,
    mediaDurationS: (row as any).media_duration_s ?? null,
    decorations: (row as any).decorations ?? null,
    createdAt: row.created_at,
    expiresAt: row.expires_at,
    reactionCounts,
    myReaction,
    commentCount,
  };
}

// -----------------------------------------------------------------------------
// Feature: real Spark "Who can see" + Close Friends. Real visibility
// enforcement lives here (not in privacyService.ts) — it's a per-SPARK
// setting, not a per-user relationship the way block/mute/restrict are,
// and it's applied ON TOP OF (never instead of) privacyService.ts's
// existing block/mute/private-account enforcement, which listSparks
// already applies via resolveContentAuthorFilter below.
//
// Appends `viewerUserId` to `params` and returns a SQL boolean expression
// (referencing only unqualified column names — safe because every caller
// below queries `sparks` with no alias/join that would make
// `author_user_id`/`visibility` ambiguous) that's true iff the viewer may
// see a row with that author/visibility: the viewer is the author, OR the
// spark is `'everyone'`, OR (`'followers'` AND the viewer follows the
// author, via the existing `follows` table), OR (`'close_friends'` AND
// the viewer is on the author's `close_friends` list).
// -----------------------------------------------------------------------------
export function appendVisibilityCondition(params: unknown[], viewerUserId: string): string {
  params.push(viewerUserId);
  const idx = params.length;
  return `(
    author_user_id = $${idx}
    OR visibility = 'everyone'
    OR (visibility = 'followers' AND EXISTS (SELECT 1 FROM follows f WHERE f.follower_id = $${idx} AND f.followee_id = author_user_id))
    OR (visibility = 'close_friends' AND EXISTS (SELECT 1 FROM close_friends cf WHERE cf.user_id = author_user_id AND cf.friend_user_id = $${idx}))
  )`;
}

/**
 * Feature: real "Add to Highlights". A highlighted spark is exempt from
 * the normal 24h expiry filter — see migration
 * 1735800000000_spark-highlights.cjs's doc comment for the full
 * "filter, don't delete" interaction this depends on. Referenced by both
 * listSparks and getSpark below so the two can never disagree about which
 * sparks count as "not expired."
 */
const NOT_EXPIRED_OR_HIGHLIGHTED_CONDITION = `(expires_at > now() OR EXISTS (SELECT 1 FROM spark_highlights sh WHERE sh.spark_id = id))`;

// -----------------------------------------------------------------------------
// Create — POST /sparks
// -----------------------------------------------------------------------------

export interface CreateSparkInput {
  type: SparkType;
  textContent?: string;
  mediaUrl?: string;
  backgroundTheme?: string;
  mood?: string;
  /** Feature: real Spark "Who can see" — omitted defaults to 'everyone' (createSpark below), matching sparks.visibility's own DB default so an older client sees no behavior change. */
  visibility?: SparkVisibility;
  collabPartnerUserId?: string;
  /**
   * Phase 3 (Reshare), mechanism #2 — resharing a Pulse post/Spark/Vibe AS
   * a new Spark. This is NOT a server-side content-copy operation: the
   * client has already assembled this Spark's actual content (textContent/
   * mediaUrl/etc.) itself before submitting; these two fields are just
   * persisted alongside it as a pointer to what it was reshared from. Both
   * fields or neither — enforced at the request-validation layer
   * (src/validators/contentSchemas.ts), not re-checked here.
   */
  resharedFromContentType?: ReshareContentType;
  resharedFromContentId?: string;
  music?: { url: string; title: string; startMs?: number; durationS?: number };
  mediaDurationS?: number;
  decorations?: SparkDecorations;
}

/**
 * `collabStatus` is derived, never client-supplied directly: `'pending'`
 * iff `collabPartnerUserId` is present, `null` otherwise — mirrors
 * SparkCreator.tsx's own `status: isCollab ? 'pending' : 'accepted'`
 * EXCEPT this server always starts a real collab at `'pending'`, never
 * pre-accepted — the client-side mock's `'accepted'` default reflects
 * that it never had a real counterparty to actually confirm; a real
 * server-persisted collab needs the invited partner's real response (see
 * respondToCollab below), so pre-accepting here would make that endpoint
 * meaningless for the create path.
 */
export async function createSpark(authorUserId: string, input: CreateSparkInput): Promise<SparkView> {
  const collabStatus: CollabStatus | null = input.collabPartnerUserId ? "pending" : null;
  const expiresAt = new Date(Date.now() + SPARK_TTL_MS);

  const result = await pool.query<SparkDbRow>(
    `INSERT INTO sparks (author_user_id, type, text_content, media_url, background_theme, mood, visibility, collab_partner_user_id, collab_status, reshared_from_content_type, reshared_from_content_id, expires_at, music, media_duration_s, decorations)
     VALUES ($1, $2, $3, $4, $5, $6, $7, $8, $9, $10, $11, $12, $13, $14, $15)
     RETURNING *`,
    [
      authorUserId,
      input.type,
      input.textContent ?? null,
      input.mediaUrl ?? null,
      input.backgroundTheme ?? null,
      input.mood ?? null,
      input.visibility ?? "everyone",
      input.collabPartnerUserId ?? null,
      collabStatus,
      input.resharedFromContentType ?? null,
      input.resharedFromContentId ?? null,
      expiresAt.toISOString(),
      input.music ? JSON.stringify(input.music) : null,
      input.type === "video" ? input.mediaDurationS ?? null : null,
      input.decorations ? JSON.stringify(input.decorations) : null,
    ],
  );
  // A freshly created spark has no reactions or comments yet — correct by
  // construction, no query needed.
  void notifySparkMentions(result.rows[0]);
  void notifyCollabInvite(result.rows[0]);
  return mapRow(result.rows[0], { ...EMPTY_REACTION_COUNTS }, null, 0);
}

/** A Collab Spark tells the invited partner, so they can accept or decline it. */
async function notifyCollabInvite(row: SparkDbRow): Promise<void> {
  try {
    const partner = row.collab_partner_user_id;
    if (!partner || partner === row.author_user_id) return;
    if (await areBlockedEitherDirection(row.author_user_id, partner)) return;
    await createNotification({
      recipientUserId: partner,
      actorUserId: row.author_user_id,
      type: "spark_collab_invite",
      contentType: "spark",
      contentId: row.id,
    });
  } catch (err) {
    logError("Failed to send Spark collab invite notification", { sparkId: row.id, message: err instanceof Error ? err.message : String(err) });
  }
}

/** @mentions in a Spark notify those people (the app used to put a fake "mentioned you" in the poster's own list). */
async function notifySparkMentions(row: SparkDbRow): Promise<void> {
  try {
    // SPK-B01: people tagged on the photo are told too, the same way.
    const tagged = (((row as any).decorations as SparkDecorations | null)?.tags ?? []).map((t) => t.username.toLowerCase());
    const usernames = Array.from(new Set([...extractMentionUsernames((row as any).text_content || ""), ...tagged])).slice(0, 40);
    if (!usernames.length) return;
    const r = await pool.query<{ user_id: string }>(`SELECT user_id FROM users WHERE lower(username) = ANY($1)`, [usernames]);
    for (const { user_id } of r.rows) {
      if (user_id === row.author_user_id || (await areBlockedEitherDirection(row.author_user_id, user_id))) continue;
      await createNotification({
        recipientUserId: user_id,
        actorUserId: row.author_user_id,
        type: "mention",
        contentType: "spark",
        contentId: row.id,
        metadata: { preview: String((row as any).text_content || "").slice(0, 80) },
      });
    }
  } catch (err) {
    logError("Failed to send Spark mention notifications", { sparkId: row.id, message: err instanceof Error ? err.message : String(err) });
  }
}

// -----------------------------------------------------------------------------
// Read — GET /sparks, GET /sparks/:id
// -----------------------------------------------------------------------------

const DEFAULT_LIST_LIMIT = 20;
const MAX_LIST_LIMIT = 50;

/**
 * Medium round 5 (SPK-B06): a collab invite that hasn't been accepted is
 * only between the author and the invited partner. Everyone else sees a
 * plain Spark, with no partner named, until the partner accepts.
 */
export function maskUnacceptedCollab(spark: SparkView, callerUserId: string): SparkView {
  if (!spark.collabPartnerUserId || spark.collabStatus === "accepted") return spark;
  if (callerUserId === spark.authorUserId || callerUserId === spark.collabPartnerUserId) return spark;
  return { ...spark, collabPartnerUserId: null, collabStatus: null };
}

/**
 * Newest-first, lenient-clamped limit/offset (same convention as
 * notificationsService.ts's listNotifications).
 * `NOT_EXPIRED_OR_HIGHLIGHTED_CONDITION` is the one genuinely load-bearing
 * piece of TTL logic in this phase — an expired, non-highlighted Spark is
 * filtered out of every list, even though its row is never deleted by
 * this phase (see the pulse-posts migration's doc comment for the general
 * "filter, don't delete" convention, and the spark-highlights migration's
 * doc comment for the highlight exemption specifically).
 * `callerUserId` populates each spark's real `myReaction` field
 * (Phase 1) AND, as of Feature: real Spark "Who can see", gates each
 * row's `visibility` (appendVisibilityCondition above) — a viewer who
 * fails that check never sees the row at all, same as an expired one.
 * `mood` — Feature: real mood filtering; an exact-match filter over the
 * already-existing, already-saved `mood` field (no fuzzy matching).
 * `authorIds` — same real "Following" tab filter as pulsePostsService.ts's
 * listPulsePosts; see contentSchemas.ts's authorIdsQuerySchema doc
 * comment. Real Privacy & Safety backend — same blocked-always/
 * muted-only-when-unfiltered exclusion as pulsePostsService.ts's
 * listPulsePosts; see that function's doc comment for the full reasoning.
 */
export async function listSparks(
  options: { limit?: number; offset?: number; authorIds?: string[]; mood?: string } = {},
  callerUserId: string,
): Promise<SparkView[]> {
  const limit = Math.min(Math.max(options.limit ?? DEFAULT_LIST_LIMIT, 1), MAX_LIST_LIMIT);
  const offset = Math.max(options.offset ?? 0, 0);
  const authorIds = options.authorIds && options.authorIds.length > 0 ? options.authorIds : null;
  const filter = await resolveContentAuthorFilter(authorIds, callerUserId);

  const conditions: string[] = [NOT_EXPIRED_OR_HIGHLIGHTED_CONDITION];
  const params: unknown[] = [limit, offset];
  if (filter.includeAuthorIds) {
    params.push(filter.includeAuthorIds);
    conditions.push(`author_user_id = ANY($${params.length})`);
  }
  if (filter.excludeAuthorIds.length > 0) {
    params.push(filter.excludeAuthorIds);
    conditions.push(`author_user_id <> ALL($${params.length})`);
  }
  if (options.mood) {
    params.push(options.mood);
    conditions.push(`mood = $${params.length}`);
  }
  conditions.push(appendVisibilityCondition(params, callerUserId));
  // Fix round 1 (SET-B08): the unfiltered Spark circle row now hides
  // private accounts the caller doesn't follow, like the other feeds.
  conditions.push(appendViewerCanSeeAuthorCondition(params, callerUserId));
  // Medium round 11 (SET-B21): Hidden Words in the query, on the Spark's
  // text, which is also the caption of a photo or video Spark.
  conditions.push(appendHiddenWordsCondition(params, callerUserId, "text_content"));

  const result = await pool.query<SparkDbRow>(`SELECT * FROM sparks WHERE ${conditions.join(" AND ")} ORDER BY created_at DESC LIMIT $1 OFFSET $2`, params);
  const ids = result.rows.map((row) => row.id);
  const [countsById, myReactionsById, commentCountsById] = await Promise.all([
    getReactionCountsBatch(REACTION_CONTENT_TYPE, ids),
    getUserReactionsBatch(REACTION_CONTENT_TYPE, ids, callerUserId),
    getCommentCountsBatch(REACTION_CONTENT_TYPE, ids),
  ]);
  const mapped = result.rows.map((row) => maskUnacceptedCollab(mapRow(row, countsById[row.id], myReactionsById[row.id] ?? null, commentCountsById[row.id] ?? 0), callerUserId));
  // Hidden Words enforcement — see pulsePostsService.ts's listPulsePosts
  // doc comment for the full reasoning. A text/image/video spark with no
  // textContent (image/video sparks aren't required to have any) simply
  // never matches, same as an empty caption would.
  return filterOutHiddenWordItems(mapped, callerUserId, (spark) => spark.textContent ?? "");
}

/**
 * Identity fix — your Spark Archive. Your OWN Sparks whose 24 hours are up
 * (they stay in the database, just hidden from everyone else), newest first,
 * so you can look back at them and turn them into Highlights from any phone.
 */
export async function listArchivedSparks(callerUserId: string, limit = 200): Promise<SparkView[]> {
  const result = await pool.query<SparkDbRow>(
    `SELECT * FROM sparks WHERE author_user_id = $1 AND expires_at <= now() ORDER BY created_at DESC LIMIT $2`,
    [callerUserId, Math.min(Math.max(limit, 1), 500)],
  );
  const ids = result.rows.map((row) => row.id);
  const [countsById, myReactionsById, commentCountsById] = await Promise.all([
    getReactionCountsBatch(REACTION_CONTENT_TYPE, ids),
    getUserReactionsBatch(REACTION_CONTENT_TYPE, ids, callerUserId),
    getCommentCountsBatch(REACTION_CONTENT_TYPE, ids),
  ]);
  return result.rows.map((row) => mapRow(row, countsById[row.id], myReactionsById[row.id] ?? null, commentCountsById[row.id] ?? 0));
}

export type GetSparkOutcome = { outcome: "found"; spark: SparkView } | { outcome: "not_found" };

/**
 * A missing, expired-and-not-highlighted, OR visibility-denied spark is
 * reported identically as "not_found" — a visibility='close_friends'
 * spark viewed by a non-close-friend is gone from this endpoint's
 * perspective, same as an expired one, so this route never leaks
 * "this exists but you can't see it" via a different status code. See
 * NOT_EXPIRED_OR_HIGHLIGHTED_CONDITION/appendVisibilityCondition above for
 * the two checks. `callerUserId` populates the real `myReaction` field
 * (Phase 1) AND gates `visibility` — pass `null` when only the row itself
 * is needed regardless of who's asking (e.g.
 * src/reactionsRegistry.ts's/src/commentsRegistry.ts's author-resolution
 * lookups, and src/contentRegistry.ts's own POST
 * /content/:contentType/:contentId/view resolveContentAuthor lookup) —
 * skips the reaction/comment-count queries AND the visibility check
 * entirely in that case, same as it already skipped reactions/comments
 * before this feature.
 */
export async function getSpark(id: string, callerUserId: string | null): Promise<GetSparkOutcome> {
  const params: unknown[] = [id];
  let query = `SELECT * FROM sparks WHERE id = $1 AND ${NOT_EXPIRED_OR_HIGHLIGHTED_CONDITION}`;
  if (callerUserId !== null) {
    query += ` AND ${appendVisibilityCondition(params, callerUserId)}`;
    // Fix round 1 (SPK-B22): opening a Spark by id/link now respects
    // blocks (either direction) and private accounts, like the list.
    query += ` AND ${appendViewerCanSeeAuthorCondition(params, callerUserId)}`;
  }
  const result = await pool.query<SparkDbRow>(query, params);
  const row = result.rows[0];
  if (!row) return { outcome: "not_found" };

  if (callerUserId === null) {
    return { outcome: "found", spark: mapRow(row, { ...EMPTY_REACTION_COUNTS }, null, 0) };
  }
  const [reactionCounts, myReaction, commentCount] = await Promise.all([
    getReactionCounts(REACTION_CONTENT_TYPE, id),
    getUserReaction(REACTION_CONTENT_TYPE, id, callerUserId),
    getCommentCount(REACTION_CONTENT_TYPE, id),
  ]);
  return { outcome: "found", spark: maskUnacceptedCollab(mapRow(row, reactionCounts, myReaction, commentCount), callerUserId) };
}

// -----------------------------------------------------------------------------
// Delete — DELETE /sparks/:id
// -----------------------------------------------------------------------------

export type DeleteSparkOutcome = { outcome: "deleted" } | { outcome: "not_found" } | { outcome: "forbidden" };

/**
 * Author-only, same posture as pulsePostsService.ts's deletePulsePost.
 * Allowed on an already-expired spark too (cleaning up your own old spark
 * isn't gated by TTL).
 *
 * Fix: real S3 cleanup on hard-delete — same DB-delete-first, S3-cleanup-
 * after ordering as deletePulsePost, over `media_url` (nullable — a
 * text-type Spark has none, in which case deleteS3ObjectForMediaUrl is a
 * plain no-op).
 */
export async function deleteSpark(id: string, requesterId: string): Promise<DeleteSparkOutcome> {
  const result = await pool.query<SparkDbRow>(`SELECT * FROM sparks WHERE id = $1`, [id]);
  const row = result.rows[0];
  if (!row) return { outcome: "not_found" };
  if (row.author_user_id !== requesterId) return { outcome: "forbidden" };

  await pool.query(`DELETE FROM sparks WHERE id = $1`, [id]);
  // Low round 6 (SPK-B27): the author's Highlight link to it goes too, so no
  // collection points at a Spark that no longer exists.
  await pool.query(`DELETE FROM spark_highlights WHERE spark_id = $1 AND user_id = $2`, [id, requesterId]);
  // Medium round 5 (VIB-B15): notifications about a deleted item go too.
  await pool.query(`DELETE FROM notifications WHERE content_type = $1 AND content_id = $2`, ["spark", id]);
  await deleteS3ObjectForMediaUrl(row.media_url);
  return { outcome: "deleted" };
}

// -----------------------------------------------------------------------------
// Collab respond — POST /sparks/:id/collab-respond
// -----------------------------------------------------------------------------

export type RespondToCollabOutcome =
  | { outcome: "updated"; spark: SparkView }
  | { outcome: "not_found" }
  | { outcome: "forbidden" }
  | { outcome: "not_a_collab" }
  | { outcome: "already_responded" };

/**
 * Recipient-only (the invited `collab_partner_user_id`, never the
 * author) — mirrors orbitService.ts's respondToRequest's real/forbidden/
 * not_found/conflict discrimination shape. Race-safe: the UPDATE carries
 * its own `WHERE collab_status = 'pending'` guard, so two concurrent
 * accept/decline calls for the same spark can't both succeed — the loser
 * sees `rowCount === 0` and is reported the same "already_responded" a
 * sequential double-response would get.
 *
 * On accept, fires a real notification to the spark's author (the collab
 * initiator) — the one real trigger this phase's own instructions named
 * as available (no comment/reaction system exists yet to hang a
 * notification on). Skipped entirely on decline — nothing for the
 * initiator to be notified of that they'd want surfaced as a
 * notification (SparkViewer.tsx's own decline flow has no such concept
 * either, it just closes the invite locally).
 */
export async function respondToCollab(sparkId: string, responderId: string, accept: boolean): Promise<RespondToCollabOutcome> {
  const existing = await pool.query<SparkDbRow>(`SELECT * FROM sparks WHERE id = $1`, [sparkId]);
  const row = existing.rows[0];
  if (!row) return { outcome: "not_found" };
  if (!row.collab_partner_user_id || !row.collab_status) return { outcome: "not_a_collab" };
  if (row.collab_partner_user_id !== responderId) return { outcome: "forbidden" };
  if (row.collab_status !== "pending") return { outcome: "already_responded" };
  // Medium round 5 (SPK-B07): an expired invite can't be accepted, and the
  // partner must be able to see the Spark at all (its "who can see" and
  // blocks), or accepting would attach them to something they can't open.
  const visible = await getSpark(sparkId, responderId);
  if (visible.outcome !== "found") return { outcome: "not_found" };

  const nextStatus: CollabStatus = accept ? "accepted" : "declined";
  const updateResult = await pool.query<SparkDbRow>(
    `UPDATE sparks SET collab_status = $1 WHERE id = $2 AND collab_status = 'pending' RETURNING *`,
    [nextStatus, sparkId],
  );
  const updatedRow = updateResult.rows[0];
  if (!updatedRow) return { outcome: "already_responded" };

  if (accept) {
    await createNotification({
      recipientUserId: updatedRow.author_user_id,
      actorUserId: responderId,
      type: "spark_collab_accepted",
      contentType: "spark",
      contentId: sparkId,
    });
  }

  const [reactionCounts, myReaction, commentCount] = await Promise.all([
    getReactionCounts(REACTION_CONTENT_TYPE, sparkId),
    getUserReaction(REACTION_CONTENT_TYPE, sparkId, responderId),
    getCommentCount(REACTION_CONTENT_TYPE, sparkId),
  ]);
  return { outcome: "updated", spark: mapRow(updatedRow, reactionCounts, myReaction, commentCount) };
}

// -----------------------------------------------------------------------------
// Feature: real "Add to Highlights" — POST/DELETE /sparks/:id/highlight,
// GET /users/:userId/highlights (src/contentRegistry.ts). See migration
// 1735800000000_spark-highlights.cjs's doc comment for the schema and its
// interaction with this repo's "filter, don't delete" spark-expiry model.
// -----------------------------------------------------------------------------

export type AddHighlightOutcome =
  | { outcome: "added"; isNew: boolean }
  | { outcome: "not_found" }
  | { outcome: "forbidden" }
  | { outcome: "too_many" }
  | { outcome: "too_many_collections" };

/**
 * Author-only, same posture as deleteSpark/respondToCollab's own
 * forbidden checks. Deliberately queries the RAW row (no
 * NOT_EXPIRED_OR_HIGHLIGHTED_CONDITION filter) — a spark that has already
 * naturally expired can still be rescued/highlighted as long as its row
 * still exists (this repo never deletes a spark's row on TTL, only on an
 * explicit author delete — see the migration's doc comment), which is the
 * whole point of a "rescue from expiry" feature. Idempotent: highlighting
 * an already-highlighted spark is a safe no-op (`isNew: false`), same
 * `ON CONFLICT DO NOTHING` convention as blockUser/muteUser/etc.
 */
export const HIGHLIGHT_LIMITS = { sparks: 100, collections: 20 } as const;

export interface HighlightCollectionInput {
  collectionId?: string;
  title?: string;
  emoji?: string;
  cover?: string;
}

export async function addHighlight(sparkId: string, requesterId: string, collection: HighlightCollectionInput = {}): Promise<AddHighlightOutcome> {
  const existing = await pool.query<SparkDbRow>(`SELECT * FROM sparks WHERE id = $1`, [sparkId]);
  const row = existing.rows[0];
  if (!row) return { outcome: "not_found" };
  if (row.author_user_id !== requesterId) return { outcome: "forbidden" };

  const collectionId = collection.collectionId ?? null;
  // Low round 6 (SPK-B25): up to 100 highlighted Sparks and 20 collections each.
  const caps = await pool.query<{ total: string; collections: string; already: boolean; has_collection: boolean }>(
    `SELECT count(*)::text AS total,
            count(DISTINCT COALESCE(collection_id, 'default'))::text AS collections,
            bool_or(spark_id = $2) AS already,
            bool_or(COALESCE(collection_id, 'default') = COALESCE($3, 'default')) AS has_collection
       FROM spark_highlights WHERE user_id = $1`,
    [requesterId, sparkId, collectionId],
  );
  const c = caps.rows[0];
  if (!c?.already && Number(c?.total ?? 0) >= HIGHLIGHT_LIMITS.sparks) return { outcome: "too_many" };
  if (!c?.has_collection && Number(c?.collections ?? 0) >= HIGHLIGHT_LIMITS.collections) return { outcome: "too_many_collections" };
  // Adding to an existing collection keeps that collection's current name/emoji.
  let title = collection.title ?? null;
  let emoji = collection.emoji ?? null;
  if (collectionId && (!title || !emoji)) {
    const cur = await pool.query<{ collection_title: string | null; collection_emoji: string | null }>(
      `SELECT collection_title, collection_emoji FROM spark_highlights WHERE user_id = $1 AND collection_id = $2 LIMIT 1`,
      [requesterId, collectionId],
    );
    title = title ?? cur.rows[0]?.collection_title ?? null;
    emoji = emoji ?? cur.rows[0]?.collection_emoji ?? null;
  }

  const insertResult = await pool.query<{ inserted: boolean }>(
    `INSERT INTO spark_highlights (spark_id, user_id, collection_id, collection_title, collection_emoji, collection_cover)
     VALUES ($1, $2, $3, $4, $5, $6)
     ON CONFLICT (spark_id) DO UPDATE SET
       collection_id = COALESCE(EXCLUDED.collection_id, spark_highlights.collection_id),
       collection_title = COALESCE(EXCLUDED.collection_title, spark_highlights.collection_title),
       collection_emoji = COALESCE(EXCLUDED.collection_emoji, spark_highlights.collection_emoji),
       collection_cover = COALESCE(EXCLUDED.collection_cover, spark_highlights.collection_cover)
     RETURNING (xmax = 0) AS inserted`,
    [sparkId, requesterId, collectionId, title, emoji, collection.cover ?? null],
  );
  if (collectionId && collection.cover) {
    await pool.query(`UPDATE spark_highlights SET collection_cover = $3 WHERE user_id = $1 AND collection_id = $2`, [requesterId, collectionId, collection.cover]);
  }
  return { outcome: "added", isNew: !!insertResult.rows[0]?.inserted };
}

/** Rename / re-emoji / re-cover one of your Highlight collections. */
export async function updateHighlightCollection(userId: string, collectionId: string, patch: Omit<HighlightCollectionInput, "collectionId">): Promise<number> {
  const r = await pool.query(
    `UPDATE spark_highlights SET
       collection_title = COALESCE($3, collection_title),
       collection_emoji = COALESCE($4, collection_emoji),
       collection_cover = COALESCE($5, collection_cover)
     WHERE user_id = $1 AND collection_id = $2`,
    [userId, collectionId, patch.title ?? null, patch.emoji ?? null, patch.cover ?? null],
  );
  return r.rowCount ?? 0;
}

/** Delete one of your Highlight collections (its Sparks go back to normal 24h expiry). */
export async function deleteHighlightCollection(userId: string, collectionId: string): Promise<number> {
  const r = await pool.query(`DELETE FROM spark_highlights WHERE user_id = $1 AND collection_id = $2`, [userId, collectionId]);
  return r.rowCount ?? 0;
}

export type RemoveHighlightOutcome = { outcome: "removed" } | { outcome: "not_found" } | { outcome: "forbidden" };

/**
 * Author-only. Removing a highlight does NOT touch the spark's own
 * `expires_at` — see the migration's doc comment for why this means the
 * spark reverts to its original expiry immediately (no grace period) if
 * that timestamp has already passed.
 */
export async function removeHighlight(sparkId: string, requesterId: string): Promise<RemoveHighlightOutcome> {
  const existing = await pool.query<SparkDbRow>(`SELECT * FROM sparks WHERE id = $1`, [sparkId]);
  const row = existing.rows[0];
  if (!row) return { outcome: "not_found" };
  if (row.author_user_id !== requesterId) return { outcome: "forbidden" };

  await pool.query(`DELETE FROM spark_highlights WHERE spark_id = $1`, [sparkId]);
  return { outcome: "removed" };
}

/**
 * GET /users/:userId/highlights — a target user's highlighted sparks,
 * respecting the SAME `visibility` rules Part 2 enforces on
 * listSparks/getSpark (a close-friends-only highlighted spark is still
 * only visible to close friends here too — appendVisibilityCondition is
 * reused unmodified, not reimplemented). Also respects a block in either
 * direction (areBlockedEitherDirection, Real Privacy & Safety backend) —
 * a blocked viewer gets an empty list, short-circuited before the query
 * even runs. Private Account gating (is the target private and
 * not-followed) is deliberately the CALLER's (src/contentRegistry.ts)
 * responsibility, not this function's — same layering as
 * checkSingleAuthorPrivateLock/isPrivateAndLockedForViewer already use for
 * every other single-author content view in this repo. Mute is
 * deliberately NOT applied here — mute is documented as a
 * general/unfiltered-feed-only concept (privacyService.ts's
 * getContentFeedExclusionIds doc comment), and viewing one specific
 * user's highlights is an author-filtered view, same category as visiting
 * their profile grid directly.
 */
export interface HighlightedSparkView extends SparkView {
  highlight: { collectionId: string; title: string; emoji: string | null; cover: string | null; addedAt: string };
}

export async function listHighlights(targetUserId: string, viewerUserId: string): Promise<HighlightedSparkView[]> {
  if (await areBlockedEitherDirection(viewerUserId, targetUserId)) return [];

  const params: unknown[] = [targetUserId];
  const visibilityClause = appendVisibilityCondition(params, viewerUserId);
  const result = await pool.query<SparkDbRow & { h_collection_id: string | null; h_title: string | null; h_emoji: string | null; h_cover: string | null; h_added_at: string }>(
    `SELECT s.*, sh.collection_id AS h_collection_id, sh.collection_title AS h_title, sh.collection_emoji AS h_emoji,
            sh.collection_cover AS h_cover, sh.added_at AS h_added_at
     FROM spark_highlights sh
     JOIN sparks s ON s.id = sh.spark_id
     WHERE sh.user_id = $1 AND ${visibilityClause}
     ORDER BY sh.added_at ASC`,
    params,
  );

  const ids = result.rows.map((row) => row.id);
  const [countsById, myReactionsById, commentCountsById] = await Promise.all([
    getReactionCountsBatch(REACTION_CONTENT_TYPE, ids),
    getUserReactionsBatch(REACTION_CONTENT_TYPE, ids, viewerUserId),
    getCommentCountsBatch(REACTION_CONTENT_TYPE, ids),
  ]);
  return result.rows.map((row) => ({
    ...mapRow(row, countsById[row.id], myReactionsById[row.id] ?? null, commentCountsById[row.id] ?? 0),
    highlight: {
      collectionId: row.h_collection_id || "default",
      title: row.h_title || "Highlights",
      emoji: row.h_emoji,
      cover: row.h_cover,
      addedAt: row.h_added_at,
    },
  }));
}
