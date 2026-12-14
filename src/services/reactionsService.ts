// -----------------------------------------------------------------------------
// src/services/reactionsService.ts
//
// Phase 1 (Reactions) — real data layer behind src/reactionsRegistry.ts's
// PUT/DELETE /reactions/:contentType/:contentId (migration
// 1733600000000_content-reactions.cjs: content_reactions). See that
// migration's doc comment for the schema design rationale, including the
// one-reaction-slot-per-user-per-content-item model confirmed against
// main-app's PulseScreen.tsx `handleReact` before this was built.
//
// Deliberately content-agnostic/polymorphic — this module never imports
// pulsePostsService.ts/sparksService.ts/vibesService.ts, only ever takes a
// `contentType` discriminator + `contentId` string. Resolving a specific
// content item's real author (for notification purposes) is
// src/reactionsRegistry.ts's job, not this module's — keeps this table's
// own "no FK, no coupling to the three content tables" trade-off (see the
// migration's doc comment) intact in the code, not just in the schema.
//
// Also exported from here: `getReactionCountsBatch`/`getUserReactionsBatch`
// (batched, for list endpoints), plus `EMPTY_REACTION_COUNTS` — used by
// pulsePostsService.ts/sparksService.ts/vibesService.ts to retrofit their
// list/get/create responses with real `reactionCounts`/`myReaction` fields,
// replacing Phase 0b's hardcoded `{}` placeholder.
// -----------------------------------------------------------------------------

import { pool } from "../db/pool.js";
import { REACTION_TYPES, REACTION_CONTENT_TYPES, type ReactionType, type ReactionContentType } from "../types/reaction.types.js";

export { REACTION_TYPES, REACTION_CONTENT_TYPES };
export type { ReactionType, ReactionContentType };

/**
 * Every one of the known reaction types (12 stored values) present at 0 — main-app renders
 * all 8 buttons regardless of counts, so every reactionCounts response
 * (create/list/get) uses this shape rather than a sparse object the client
 * would have to fill gaps in itself.
 */
export const EMPTY_REACTION_COUNTS: Readonly<Record<ReactionType, number>> = Object.freeze(
  Object.fromEntries(REACTION_TYPES.map((t) => [t, 0])) as Record<ReactionType, number>,
);

function freshCounts(): Record<ReactionType, number> {
  return { ...EMPTY_REACTION_COUNTS };
}

// -----------------------------------------------------------------------------
// Write — PUT /reactions/:contentType/:contentId
// -----------------------------------------------------------------------------

export interface SetReactionResult {
  /** The caller's previous reaction on this content item, or null if they hadn't reacted before. */
  previousReactionType: ReactionType | null;
  newReactionType: ReactionType;
}

/**
 * A single upsert: `INSERT ... ON CONFLICT (content_type, content_id,
 * user_id) DO UPDATE`, depending on the migration's UNIQUE constraint to
 * make "one slot per user" an actual guarantee. Also returns the PREVIOUS
 * reaction_type (or null) via a non-modifying `previous` CTE alongside the
 * modifying `upserted` CTE — both CTEs in a single WITH query see the same
 * pre-statement snapshot (standard Postgres CTE semantics), so `previous`
 * reliably reflects the value before this call's own write, letting the
 * caller (src/reactionsRegistry.ts) decide whether this is a genuinely new
 * reaction (fire a notification) versus a switch to the identical value
 * (a no-op tap) without a second round trip or a separate lock.
 */
export async function setReaction(
  contentType: ReactionContentType,
  contentId: string,
  userId: string,
  reactionType: ReactionType,
): Promise<SetReactionResult> {
  const result = await pool.query<{ previous_reaction_type: ReactionType | null; new_reaction_type: ReactionType }>(
    `WITH previous AS (
       SELECT reaction_type FROM content_reactions
       WHERE content_type = $1 AND content_id = $2 AND user_id = $3
     ),
     upserted AS (
       INSERT INTO content_reactions (content_type, content_id, user_id, reaction_type)
       VALUES ($1, $2, $3, $4)
       ON CONFLICT (content_type, content_id, user_id)
       DO UPDATE SET reaction_type = EXCLUDED.reaction_type, created_at = now()
       RETURNING reaction_type
     )
     SELECT (SELECT reaction_type FROM previous) AS previous_reaction_type,
            (SELECT reaction_type FROM upserted) AS new_reaction_type`,
    [contentType, contentId, userId, reactionType],
  );
  const row = result.rows[0];
  return { previousReactionType: row.previous_reaction_type, newReactionType: row.new_reaction_type };
}

// -----------------------------------------------------------------------------
// Write — DELETE /reactions/:contentType/:contentId
// -----------------------------------------------------------------------------

/** Plain delete, idempotent — removing a reaction that doesn't exist is not an error. */
export async function removeReaction(contentType: ReactionContentType, contentId: string, userId: string): Promise<void> {
  await pool.query(`DELETE FROM content_reactions WHERE content_type = $1 AND content_id = $2 AND user_id = $3`, [
    contentType,
    contentId,
    userId,
  ]);
}

// -----------------------------------------------------------------------------
// Read — reaction counts
// -----------------------------------------------------------------------------

export async function getReactionCounts(contentType: ReactionContentType, contentId: string): Promise<Record<ReactionType, number>> {
  const result = await pool.query<{ reaction_type: ReactionType; count: string }>(
    `SELECT reaction_type, COUNT(*)::text AS count FROM content_reactions
     WHERE content_type = $1 AND content_id = $2 GROUP BY reaction_type`,
    [contentType, contentId],
  );
  const counts = freshCounts();
  for (const row of result.rows) counts[row.reaction_type] = Number(row.count);
  return counts;
}

/** Batched version of getReactionCounts, keyed by contentId — avoids an N+1 query when listing many posts/sparks/vibes. */
export async function getReactionCountsBatch(
  contentType: ReactionContentType,
  contentIds: string[],
): Promise<Record<string, Record<ReactionType, number>>> {
  const byId: Record<string, Record<ReactionType, number>> = {};
  for (const id of contentIds) byId[id] = freshCounts();
  if (contentIds.length === 0) return byId;

  const result = await pool.query<{ content_id: string; reaction_type: ReactionType; count: string }>(
    `SELECT content_id, reaction_type, COUNT(*)::text AS count FROM content_reactions
     WHERE content_type = $1 AND content_id = ANY($2::text[]) GROUP BY content_id, reaction_type`,
    [contentType, contentIds],
  );
  for (const row of result.rows) {
    (byId[row.content_id] ??= freshCounts())[row.reaction_type] = Number(row.count);
  }
  return byId;
}

// -----------------------------------------------------------------------------
// Read — the caller's own reaction
// -----------------------------------------------------------------------------

export interface Reactor {
  userId: string;
  reactionType: ReactionType;
  createdAt: string;
}

/** Who reacted to a post/Spark/Vibe, newest first (optionally one reaction type only). */
export async function listReactors(
  contentType: ReactionContentType,
  contentId: string,
  options: { reactionType?: string; limit?: number } = {},
): Promise<Reactor[]> {
  const params: unknown[] = [contentType, contentId];
  let typeClause = "";
  if (options.reactionType) {
    params.push(options.reactionType);
    typeClause = ` AND reaction_type = $${params.length}`;
  }
  params.push(Math.min(Math.max(options.limit ?? 50, 1), 100));
  const result = await pool.query<{ user_id: string; reaction_type: ReactionType; created_at: Date | string }>(
    `SELECT user_id, reaction_type, created_at FROM content_reactions
     WHERE content_type = $1 AND content_id = $2${typeClause}
     ORDER BY created_at DESC LIMIT $${params.length}`,
    params,
  );
  return result.rows.map((r) => ({ userId: r.user_id, reactionType: r.reaction_type, createdAt: new Date(r.created_at).toISOString() }));
}

export async function getUserReaction(contentType: ReactionContentType, contentId: string, userId: string): Promise<ReactionType | null> {
  const result = await pool.query<{ reaction_type: ReactionType }>(
    `SELECT reaction_type FROM content_reactions WHERE content_type = $1 AND content_id = $2 AND user_id = $3`,
    [contentType, contentId, userId],
  );
  return result.rows[0]?.reaction_type ?? null;
}

/** Batched version of getUserReaction, keyed by contentId — avoids an N+1 query when listing many posts/sparks/vibes. */
export async function getUserReactionsBatch(
  contentType: ReactionContentType,
  contentIds: string[],
  userId: string,
): Promise<Record<string, ReactionType | null>> {
  const byId: Record<string, ReactionType | null> = {};
  for (const id of contentIds) byId[id] = null;
  if (contentIds.length === 0) return byId;

  const result = await pool.query<{ content_id: string; reaction_type: ReactionType }>(
    `SELECT content_id, reaction_type FROM content_reactions
     WHERE content_type = $1 AND content_id = ANY($2::text[]) AND user_id = $3`,
    [contentType, contentIds, userId],
  );
  for (const row of result.rows) byId[row.content_id] = row.reaction_type;
  return byId;
}
