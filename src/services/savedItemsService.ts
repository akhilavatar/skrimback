// -----------------------------------------------------------------------------
// src/services/savedItemsService.ts
//
// Real data logic behind src/savedItemsRegistry.ts's REST routes
// (migration 1734200000000_saved-items.cjs: saved_items). See that
// migration's doc comment for the schema design rationale.
//
// This table stores only the (user_id, content_type, content_id) pointer —
// NEVER the client-supplied `postObj` blob main-app's real
// `savePost(postId, postObj?)` call sends. `listSavedItems` re-hydrates
// each pointer from its real content table (pulse_posts/sparks/vibes,
// Phase 0b) on every read instead of trusting/caching that blob — the
// real content is the source of truth, and a cached copy would drift
// stale the moment the original post/spark/vibe is edited or reacted to.
// A saved pointer whose underlying content has since been deleted is
// silently dropped from the list (no automatic saved_items row cleanup —
// same "a pointer can reference content that's since been deleted, the
// resolving side handles it" posture repostsService.ts's own module doc
// comment already accepts for reposts).
// -----------------------------------------------------------------------------

import { pool } from "../db/pool.js";
import { getPulsePost } from "./pulsePostsService.js";
import { getSpark } from "./sparksService.js";
import { getVibe } from "./vibesService.js";
import type { ReshareContentType } from "../types/repost.types.js";

const DEFAULT_LIST_LIMIT = 50;
const MAX_LIST_LIMIT = 100;

interface SavedItemDbRow {
  content_type: ReshareContentType;
  content_id: string;
  created_at: string;
}

/**
 * Re-hydrates one saved pointer from its real content table, tagging the
 * result with `contentType` so a mixed-type list (pulse posts, sparks,
 * vibes together) is still distinguishable client-side — matches this
 * repo's established polymorphic-content-resolution pattern
 * (resolveContentAuthor in contentRegistry.ts/repostsRegistry.ts), just
 * returning the full hydrated object here instead of only the author.
 * `callerUserId` (not null) so the hydrated object carries the real
 * `reactionCounts`/`myReaction`/`commentCount` for this caller, same as
 * every other real content read in this repo. Returns null if the
 * underlying content no longer exists — the caller drops it from the
 * list rather than surfacing a broken/partial entry.
 */
async function hydrateSavedItem(
  contentType: ReshareContentType,
  contentId: string,
  callerUserId: string,
): Promise<(Record<string, unknown> & { contentType: ReshareContentType }) | null> {
  switch (contentType) {
    case "pulse_post": {
      const result = await getPulsePost(contentId, callerUserId);
      return result.outcome === "found" ? { ...result.post, contentType } : null;
    }
    case "spark": {
      const result = await getSpark(contentId, callerUserId);
      return result.outcome === "found" ? { ...result.spark, contentType } : null;
    }
    case "vibe": {
      const result = await getVibe(contentId, callerUserId);
      return result.outcome === "found" ? { ...result.vibe, contentType } : null;
    }
  }
}

export interface ListSavedItemsResult {
  savedPosts: string[];
  savedFullPosts: Array<Record<string, unknown>>;
  /** Improvements round 6 (PUL-P-I08): content id → folder name, only for items in a folder. */
  collections: Record<string, string>;
}

/**
 * Newest-saved-first, lenient-clamped limit/offset (same convention as
 * every other list function in this repo). A higher default/max than the
 * usual 20/50 content-feed convention (50/100) — this is a personal,
 * caller-scoped list (like GET /reposts/me), not a public feed, so a
 * larger single page is reasonable and main-app's real
 * `GET /skrimchat-saved-items` call never sends limit/offset at all today
 * (see savedItemsRegistry.ts's module doc comment) — it expects the whole
 * list back in one call.
 */
export async function listSavedItems(userId: string, options: { limit?: number; offset?: number } = {}): Promise<ListSavedItemsResult> {
  const limit = Math.min(Math.max(options.limit ?? DEFAULT_LIST_LIMIT, 1), MAX_LIST_LIMIT);
  const offset = Math.max(options.offset ?? 0, 0);

  const result = await pool.query<SavedItemDbRow>(
    `SELECT content_type, content_id, created_at, collection FROM saved_items WHERE user_id = $1 ORDER BY created_at DESC LIMIT $2 OFFSET $3`,
    [userId, limit, offset],
  );

  const hydrated = await Promise.all(result.rows.map((row) => hydrateSavedItem(row.content_type, row.content_id, userId)));

  const savedPosts: string[] = [];
  const savedFullPosts: Array<Record<string, unknown>> = [];
  const collections: Record<string, string> = {};
  result.rows.forEach((row, i) => {
    const full = hydrated[i];
    if (full) {
      savedPosts.push(row.content_id);
      savedFullPosts.push(full);
      const folder = (row as { collection?: string | null }).collection;
      if (folder) collections[row.content_id] = folder;
    }
  });

  return { savedPosts, savedFullPosts, collections };
}

export type SaveItemOutcome = { outcome: "saved"; isNew: boolean };

/**
 * Idempotent — saving an already-saved item is a 200 with `isNew: false`,
 * not a duplicate row (the migration's UNIQUE (user_id, content_type,
 * content_id) constraint plus this single-statement `ON CONFLICT DO
 * NOTHING` upsert makes that a real DB guarantee, same pattern
 * content_reactions/reposts already use in this repo). Existence
 * validation (does this contentId actually exist in its content table)
 * happens in src/savedItemsRegistry.ts, before this function is ever
 * called — mirrors repostsRegistry.ts's own POST /reposts, which
 * resolves+validates the target in the registry layer before calling
 * createRepost.
 */
export async function saveItem(userId: string, contentType: ReshareContentType, contentId: string, collection?: string): Promise<SaveItemOutcome> {
  const folder = collection === undefined ? null : collection.trim().slice(0, 40);
  const result = await pool.query(
    `INSERT INTO saved_items (user_id, content_type, content_id, collection) VALUES ($1, $2, $3, NULLIF($4, ''))
     ON CONFLICT (user_id, content_type, content_id) DO NOTHING RETURNING id`,
    [userId, contentType, contentId, folder ?? ""],
  );
  const isNew = (result.rowCount ?? 0) > 0;
  // Improvements round 6 (PUL-P-I08): saving something already saved, with a folder, moves it there.
  if (!isNew && folder !== null) await moveSavedItem(userId, contentId, folder);
  return { outcome: "saved", isNew };
}

/** PUL-P-I08: put a saved item in a folder ("" = no folder). False when it isn't saved. */
export async function moveSavedItem(userId: string, contentId: string, collection: string): Promise<boolean> {
  const r = await pool.query(
    `UPDATE saved_items SET collection = NULLIF($3, '') WHERE user_id = $1 AND content_id = $2`,
    [userId, contentId, collection.trim().slice(0, 40)],
  );
  return (r.rowCount ?? 0) > 0;
}

/**
 * Idempotent — unsaving an item that isn't saved is a safe no-op 200,
 * same convention as removeFollow/cancelJoinRequest elsewhere in this
 * repo. Matches main-app's real `unsavePost(postId)` call shape exactly
 * (no `contentType` sent — see savedItemSchemas.ts's doc comment): deletes
 * by `(user_id, content_id)` alone, not the full unique-constraint triple.
 * A cross-content-type id collision (a pulse_post and a spark independently
 * generating the identical uuid) is not something a real gen_random_uuid()
 * value can practically produce, so this is a safe simplification, not a
 * correctness gap in practice.
 */
export async function unsaveItem(userId: string, contentId: string): Promise<void> {
  await pool.query(`DELETE FROM saved_items WHERE user_id = $1 AND content_id = $2`, [userId, contentId]);
}
