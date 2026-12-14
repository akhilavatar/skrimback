// -----------------------------------------------------------------------------
// src/services/contentViewsService.ts
//
// Creator Dashboard, Part 1 — real view tracking. Real data layer behind
// src/contentRegistry.ts's POST /content/:contentType/:contentId/view
// (migration 1734700000000_content-views.cjs: content_views,
// content_view_dedup). See that migration's doc comment for the dedup
// design (a rolling 24h window per (contentType, contentId, viewerUserId),
// atomic conditional UPSERT, no Redis dependency).
//
// Deliberately content-agnostic/polymorphic, same posture as
// reactionsService.ts/commentsService.ts/repostsService.ts — this module
// never imports pulsePostsService.ts/sparksService.ts/vibesService.ts.
// Cross-content-type aggregation BY AUTHOR (what the Creator Dashboard
// actually needs — "all of this creator's content, across all three
// types") lives in creatorAnalyticsService.ts, not here — same separation
// reactionsRegistry.ts's resolveContentAuthor already keeps for reactions.
// -----------------------------------------------------------------------------

import { pool } from "../db/pool.js";
import type { ReactionContentType } from "../types/reaction.types.js";

export interface RecordViewResult {
  /** false when this view fell inside the same viewer's existing 24h dedup window for this content item — no new content_views row was written, so it isn't double-counted. */
  counted: boolean;
}

/**
 * Single atomic conditional UPSERT against content_view_dedup — see the
 * migration's doc comment for why this needs no read-then-write and can't
 * double-count under concurrent requests from the same viewer. Only
 * inserts a real content_views row when the dedup gate actually "wins" (a
 * genuinely first, or >24h-stale, view for this exact (content, viewer)
 * pair).
 */
export async function recordView(contentType: ReactionContentType, contentId: string, viewerUserId: string): Promise<RecordViewResult> {
  const dedupResult = await pool.query(
    `INSERT INTO content_view_dedup (content_type, content_id, viewer_user_id, last_viewed_at)
     VALUES ($1, $2, $3, now())
     ON CONFLICT (content_type, content_id, viewer_user_id)
     DO UPDATE SET last_viewed_at = now()
     WHERE content_view_dedup.last_viewed_at < now() - interval '24 hours'
     RETURNING content_type`,
    [contentType, contentId, viewerUserId],
  );
  if (dedupResult.rowCount === 0) return { counted: false };

  await pool.query(`INSERT INTO content_views (content_type, content_id, viewer_user_id) VALUES ($1, $2, $3)`, [
    contentType,
    contentId,
    viewerUserId,
  ]);
  return { counted: true };
}

/**
 * Batched per-item view count (ALL-TIME, no range filter) — used by
 * creatorAnalyticsService.ts's GET /creator/content, which has no `range`
 * query param in this task's own endpoint signature (unlike GET
 * /creator/overview). Mirrors reactionsService.ts's getReactionCountsBatch/
 * commentsService.ts's getCommentCountsBatch shape.
 */
export async function getViewCountsBatch(contentType: ReactionContentType, contentIds: string[]): Promise<Record<string, number>> {
  const byId: Record<string, number> = {};
  for (const id of contentIds) byId[id] = 0;
  if (contentIds.length === 0) return byId;

  const result = await pool.query<{ content_id: string; count: string }>(
    `SELECT content_id, COUNT(*)::text AS count FROM content_views
     WHERE content_type = $1 AND content_id = ANY($2::text[]) GROUP BY content_id`,
    [contentType, contentIds],
  );
  for (const row of result.rows) byId[row.content_id] = Number(row.count);
  return byId;
}

export interface ContentViewerEntry {
  userId: string;
  viewedAt: string;
}

const DEFAULT_VIEWERS_LIMIT = 50;
const MAX_VIEWERS_LIMIT = 200;

/**
 * Feature: real views + seen-by — the real "seen by" list for a single
 * content item. Author-only access is enforced by the CALLER
 * (src/contentRegistry.ts's GET /sparks/:id/viewers), not here — this
 * function has no concept of who's allowed to ask. `viewer_user_id IS NOT
 * NULL` excludes the theoretical anonymous-viewer case the column's
 * nullability exists for (see the migration's doc comment) — in practice
 * this never matters, since every view-recording call
 * (POST /content/:contentType/:contentId/view) is requireJwtAuth, so every
 * row this repo writes already has a real viewer. Newest-first,
 * lenient-clamped limit/offset, same convention as every other list
 * function in this repo.
 */
export async function listViewers(
  contentType: ReactionContentType,
  contentId: string,
  options: { limit?: number; offset?: number } = {},
): Promise<{ viewers: ContentViewerEntry[]; totalCount: number }> {
  const limit = Math.min(Math.max(options.limit ?? DEFAULT_VIEWERS_LIMIT, 1), MAX_VIEWERS_LIMIT);
  const offset = Math.max(options.offset ?? 0, 0);

  const [rowsResult, countResult] = await Promise.all([
    pool.query<{ viewer_user_id: string; viewed_at: string }>(
      `SELECT viewer_user_id, viewed_at FROM content_views
       WHERE content_type = $1 AND content_id = $2 AND viewer_user_id IS NOT NULL
       ORDER BY viewed_at DESC LIMIT $3 OFFSET $4`,
      [contentType, contentId, limit, offset],
    ),
    pool.query<{ count: string }>(
      `SELECT COUNT(*)::text AS count FROM content_views WHERE content_type = $1 AND content_id = $2 AND viewer_user_id IS NOT NULL`,
      [contentType, contentId],
    ),
  ]);

  return {
    viewers: rowsResult.rows.map((row) => ({ userId: row.viewer_user_id, viewedAt: row.viewed_at })),
    totalCount: Number(countResult.rows[0]?.count ?? 0),
  };
}
