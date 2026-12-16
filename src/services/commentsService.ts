// -----------------------------------------------------------------------------
// src/services/commentsService.ts
//
// Phase 2 (Comments) — real data layer behind src/commentsRegistry.ts's
// POST/GET/DELETE /comments/:contentType/:contentId routes (migration
// 1733700000000_content-comments.cjs: content_comments). See that
// migration's doc comment for the schema design rationale.
//
// Deliberately content-agnostic/polymorphic — same posture as
// reactionsService.ts: this module never imports pulsePostsService.ts/
// sparksService.ts/vibesService.ts, only ever takes a `contentType`
// discriminator + `contentId` string. Resolving a specific content item's
// real author (for notification purposes) is src/commentsRegistry.ts's
// job, not this module's.
//
// Also exported from here: `getCommentCountsBatch` — used by
// pulsePostsService.ts/sparksService.ts/vibesService.ts to retrofit their
// list/get/create responses with a real `commentCount` field, replacing
// Phase 0b's hardcoded `0` placeholder (same retrofit shape Phase 1 already
// did for `reactionCounts`/`myReaction`).
//
// -----------------------------------------------------------------------------
// Delete convention: HARD delete (DECISION, stated explicitly per this
// phase's own instructions, not defaulted to silently)
// -----------------------------------------------------------------------------
//
// Phase 0b chose hard delete for pulse_posts/sparks/vibes (see
// pulsePostsService.ts's doc comment) — no soft-delete `deleted_at` column
// anywhere in this repo for user-authored content. This phase matches that
// precedent: `deleteComment` below issues a real `DELETE FROM
// content_comments`, not a tombstone flip.
//
// Why, given the known cost (a hard-deleted root comment orphans its
// replies' `reply_to_id`, losing the "replying to X" preview text — see the
// migration's doc comment for why `reply_to_id` has no FK to enforce
// anything here): (1) it matches this repo's ONE existing precedent for
// this exact content-authoring-and-deletion shape, rather than introducing
// a second, inconsistent delete model alongside it; (2) main-app has NO
// comment-delete UI anywhere today (confirmed by reading the mock/comment
// components before choosing this — there's nothing yet that would even
// render a tombstone string if one existed); (3) the orphaned-reply-context
// gap is real but minor — the reply's own text/author are untouched, only
// the "in reply to: <root text>" preview becomes unresolvable, which a
// client can already handle gracefully (a missing lookup, not a crash).
// Soft delete was the alternative considered and rejected for this task,
// not overlooked.
// -----------------------------------------------------------------------------

import { pool } from "../db/pool.js";
import { getRestrictedUserIdSet, getContentFeedExclusionIds } from "./privacyService.js";
import { listAllFilteredWords, containsAnyFilteredWord } from "./keywordFilterService.js";
import type { CommentContentType } from "../types/comment.types.js";

export interface CommentView {
  id: string;
  contentType: CommentContentType;
  contentId: string;
  authorUserId: string;
  text: string;
  replyToId: string | null;
  createdAt: string;
}

interface CommentDbRow {
  id: string;
  content_type: CommentContentType;
  content_id: string;
  author_user_id: string;
  text: string;
  reply_to_id: string | null;
  created_at: string;
}

function mapRow(row: CommentDbRow): CommentView {
  return {
    id: row.id,
    contentType: row.content_type,
    contentId: row.content_id,
    authorUserId: row.author_user_id,
    text: row.text,
    replyToId: row.reply_to_id,
    createdAt: row.created_at,
  };
}

// -----------------------------------------------------------------------------
// Create — POST /comments/:contentType/:contentId
// -----------------------------------------------------------------------------

export type CreateCommentOutcome = { outcome: "created"; comment: CommentView } | { outcome: "invalid_reply_target" };

/**
 * `replyToId`, if provided, must point at an EXISTING comment on the SAME
 * (contentType, contentId) that is itself a ROOT comment (its own
 * `reply_to_id` must be null) — this repo's comment UI only supports one
 * level of nesting (confirmed against main-app's `generateComments`'
 * `parentRoot` logic before building this), so a reply-to-a-reply is
 * rejected here rather than silently re-parented or allowed to nest
 * further. Any of "doesn't exist" / "belongs to a different content item" /
 * "is itself a reply" is reported identically as `invalid_reply_target` —
 * the caller doesn't need to distinguish which, all three mean "not a
 * valid root comment for this content item."
 */
export async function createComment(
  contentType: CommentContentType,
  contentId: string,
  authorUserId: string,
  text: string,
  replyToId?: string,
): Promise<CreateCommentOutcome> {
  if (replyToId) {
    const targetResult = await pool.query<{ reply_to_id: string | null }>(
      `SELECT reply_to_id FROM content_comments WHERE id = $1 AND content_type = $2 AND content_id = $3`,
      [replyToId, contentType, contentId],
    );
    const target = targetResult.rows[0];
    if (!target || target.reply_to_id !== null) {
      return { outcome: "invalid_reply_target" };
    }
  }

  const result = await pool.query<CommentDbRow>(
    `INSERT INTO content_comments (content_type, content_id, author_user_id, text, reply_to_id)
     VALUES ($1, $2, $3, $4, $5)
     RETURNING *`,
    [contentType, contentId, authorUserId, text, replyToId ?? null],
  );
  return { outcome: "created", comment: mapRow(result.rows[0]) };
}

// -----------------------------------------------------------------------------
// Read — GET /comments/:contentType/:contentId
// -----------------------------------------------------------------------------

const DEFAULT_LIST_LIMIT = 20;
const MAX_LIST_LIMIT = 50;

/**
 * Newest-first (`ORDER BY created_at DESC`) — same convention every other
 * list function in this repo uses (notificationsService.ts/
 * pulsePostsService.ts/etc.), and confirmed to match main-app's own
 * behavior: `pulseComments.ts`'s seeded mock array is itself built
 * newest-to-oldest by construction (its `timeLabels` run "Just now" ->
 * "1d ago" as the array index increases), and a real user-added comment is
 * always PREPENDED client-side (`PulseSheets.tsx`'s `[newComment, ...prev]`).
 * Returns a single flat list of BOTH roots and replies (not pre-grouped
 * server-side) — main-app's existing client code
 * (`PulseSheets.tsx`'s `topLevel`/`repliesByRoot` logic) already groups a
 * flat array by `replyToId` itself, so this mirrors that shape rather than
 * inventing a nested response structure it doesn't need.
 */
/**
 * Real Privacy & Safety backend — Restrict enforcement. `viewerContext`
 * (the content's real owner userId + the requesting caller's userId) lets
 * this function hide a restricted commenter's comments from everyone
 * EXCEPT the content owner and the comment's own author — see migration
 * 1735000000000's doc comment for the exact, picked RESTRICT definition.
 * Filtered AFTER the paginated DB fetch, not via a WHERE clause — the
 * restricted-user set is the OWNER's, not the viewer's, so it can't be
 * expressed as a simple per-row predicate without a join this table has
 * no FK to support; a known, minor consequence (flagged, not silently
 * accepted as perfect): a page that happens to be all-restricted-comments
 * can return fewer than `limit` visible rows without the caller being able
 * to tell there were more to page through — acceptable for this repo's
 * typical comment-list sizes, same "post-fetch filtering, not
 * pagination-perfect" trade-off this repo has already made elsewhere
 * (e.g. Discover's merge-then-slice content search).
 *
 * Keyword Filters enforcement (same post-fetch trade-off as Restrict,
 * above, and same reasoning applies): after Restrict filtering, also
 * hides any comment whose text contains one of the REQUESTER's OWN
 * filtered keywords — a personal "don't show me comments with this word"
 * preference, unlike Restrict, which is the content OWNER's preference.
 * Applied regardless of whether the requester IS the content owner (their
 * own keyword filters still apply to comments on their own content) —
 * see keywordFilterService.ts's module doc comment for the confirmed,
 * real distinction between Keyword Filters (comments, here) and Hidden
 * Words (own feed content, pulsePostsService.ts/sparksService.ts/
 * vibesService.ts).
 */
export async function listComments(
  contentType: CommentContentType,
  contentId: string,
  options: { limit?: number; offset?: number } = {},
  viewerContext?: { contentOwnerUserId: string; requesterUserId: string },
): Promise<CommentView[]> {
  const limit = Math.min(Math.max(options.limit ?? DEFAULT_LIST_LIMIT, 1), MAX_LIST_LIMIT);
  const offset = Math.max(options.offset ?? 0, 0);

  // Spark replies are private (like story replies): the Spark's creator
  // sees every reply, everyone else sees only their own.
  const onlyOwn =
    contentType === "spark" && viewerContext && viewerContext.requesterUserId !== viewerContext.contentOwnerUserId
      ? viewerContext.requesterUserId
      : null;
  const result = onlyOwn
    ? await pool.query<CommentDbRow>(
        `SELECT * FROM content_comments WHERE content_type = $1 AND content_id = $2 AND author_user_id = $5 ORDER BY created_at DESC LIMIT $3 OFFSET $4`,
        [contentType, contentId, limit, offset, onlyOwn],
      )
    : await pool.query<CommentDbRow>(
        `SELECT * FROM content_comments WHERE content_type = $1 AND content_id = $2 ORDER BY created_at DESC LIMIT $3 OFFSET $4`,
        [contentType, contentId, limit, offset],
      );
  let comments = result.rows.map(mapRow);
  if (!viewerContext) return comments;

  const { contentOwnerUserId, requesterUserId } = viewerContext;

  if (requesterUserId !== contentOwnerUserId) {
    const restrictedIds = await getRestrictedUserIdSet(contentOwnerUserId);
    if (restrictedIds.size > 0) {
      comments = comments.filter((comment) => comment.authorUserId === requesterUserId || !restrictedIds.has(comment.authorUserId));
    }
  }

  // Medium round 4 (PUL-B21): comments from people you blocked, or who
  // blocked you, are hidden — same rule as the reactors list.
  const blockedIds = new Set(await getContentFeedExclusionIds(requesterUserId, { includeMuted: false }));
  if (blockedIds.size > 0) {
    comments = comments.filter((comment) => !blockedIds.has(comment.authorUserId));
  }

  const filteredKeywords = await listAllFilteredWords(requesterUserId);
  if (filteredKeywords.length > 0) {
    comments = comments.filter((comment) => !containsAnyFilteredWord(comment.text, filteredKeywords));
  }

  return comments;
}

export async function getCommentCount(contentType: CommentContentType, contentId: string): Promise<number> {
  const result = await pool.query<{ count: string }>(
    `SELECT COUNT(*)::text AS count FROM content_comments WHERE content_type = $1 AND content_id = $2`,
    [contentType, contentId],
  );
  return Number(result.rows[0]?.count ?? 0);
}

/** Batched version of getCommentCount, keyed by contentId — avoids an N+1 query when listing many posts/sparks/vibes (mirrors reactionsService.ts's getReactionCountsBatch). */
export async function getCommentCountsBatch(contentType: CommentContentType, contentIds: string[]): Promise<Record<string, number>> {
  const byId: Record<string, number> = {};
  for (const id of contentIds) byId[id] = 0;
  if (contentIds.length === 0) return byId;

  const result = await pool.query<{ content_id: string; count: string }>(
    `SELECT content_id, COUNT(*)::text AS count FROM content_comments
     WHERE content_type = $1 AND content_id = ANY($2::text[]) GROUP BY content_id`,
    [contentType, contentIds],
  );
  for (const row of result.rows) byId[row.content_id] = Number(row.count);
  return byId;
}

// -----------------------------------------------------------------------------
// Delete — DELETE /comments/:contentType/:contentId/:commentId
// -----------------------------------------------------------------------------

export type DeleteCommentOutcome = { outcome: "deleted" } | { outcome: "not_found" } | { outcome: "forbidden" };

/**
 * Author-only — same posture as pulsePostsService.ts's deletePulsePost.
 * Re-derives the real author from the row, never trusts a client-supplied
 * claim. A real DELETE (see this module's doc comment for the hard-vs-soft
 * delete decision) — any replies to this comment are left in place with
 * their `reply_to_id` now pointing at a removed row (no FK to violate).
 */
export async function deleteComment(
  contentType: CommentContentType,
  contentId: string,
  commentId: string,
  requesterUserId: string,
): Promise<DeleteCommentOutcome> {
  const result = await pool.query<CommentDbRow>(`SELECT * FROM content_comments WHERE id = $1 AND content_type = $2 AND content_id = $3`, [
    commentId,
    contentType,
    contentId,
  ]);
  const row = result.rows[0];
  if (!row) return { outcome: "not_found" };
  if (row.author_user_id !== requesterUserId) return { outcome: "forbidden" };

  await pool.query(`DELETE FROM content_comments WHERE id = $1`, [commentId]);
  return { outcome: "deleted" };
}
