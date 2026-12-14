// -----------------------------------------------------------------------------
// src/services/worldWikiService.ts
//
// Phase 17a — Worlds v1 wiki backend. Real data/authorization logic behind
// src/worldWikiRegistry.ts's REST routes (migration
// 1732800000000_world-wiki-pages.cjs: world_wiki_pages). See that
// migration's doc comment for the schema design rationale (single
// last-write-wins row per world, no history/versioning).
//
// Confirmed during Phase 17 scoping, not assumed: main-app's
// WorldDetailScreen.tsx reads `world.wikiText` but nothing anywhere
// writes it — this is a new read AND write path, not a fix to an
// existing one.
//
// Reuses worldsService.ts's existing `getWorld`/`getMember`/
// `isWorldManager` rather than re-deriving world-existence or
// owner/admin-role checks a second time — `isWorldManager` is the exact
// owner/admin (not moderator) cutoff this task calls for, already
// established by the "World Guidelines" (member_rules/admin_rules)
// editing gate on the same AboutTab (`isAdmin = level === "admin"`,
// Phase 14's mapRoleToLevel), the only real UI precedent for "who edits
// shared world content" this app has.
// -----------------------------------------------------------------------------

import { pool } from "../db/pool.js";
import { getWorld, getMember, isWorldManager } from "./worldsService.js";

export interface WorldWikiPage {
  worldId: string;
  content: string;
  lastEditedBy: string | null;
  lastEditedAt: string | null;
}

interface WorldWikiPageDbRow {
  world_id: string;
  content: string;
  last_edited_by: string;
  last_edited_at: string;
}

// -----------------------------------------------------------------------------
// Read — GET /worlds/:worldId/wiki
// -----------------------------------------------------------------------------

export type GetWikiOutcome = { outcome: "found"; page: WorldWikiPage } | { outcome: "world_not_found" } | { outcome: "not_a_member" };

/**
 * Membership-gated (must be a real world_members row) — same posture as
 * every other world sub-resource read (world_posts' listPosts/getPost,
 * the roster in worldsService.ts's listMembers's callers). A world with
 * no wiki content yet returns a 200 with empty content, not a 404 —
 * "nobody has written this world's wiki" is a normal state, not an
 * error, matching listPosts' own "no posts yet" -> `[]` precedent rather
 * than treating an absent row as missing.
 */
export async function getWikiPage(worldId: string, callerUserId: string): Promise<GetWikiOutcome> {
  const world = await getWorld(worldId);
  if (!world) return { outcome: "world_not_found" };

  const member = await getMember(worldId, callerUserId);
  if (!member) return { outcome: "not_a_member" };

  const result = await pool.query<WorldWikiPageDbRow>(
    "SELECT world_id, content, last_edited_by, last_edited_at FROM world_wiki_pages WHERE world_id = $1",
    [worldId],
  );
  const row = result.rows[0];
  if (!row) {
    return { outcome: "found", page: { worldId, content: "", lastEditedBy: null, lastEditedAt: null } };
  }
  return {
    outcome: "found",
    page: { worldId: row.world_id, content: row.content, lastEditedBy: row.last_edited_by, lastEditedAt: row.last_edited_at },
  };
}

// -----------------------------------------------------------------------------
// Write — PUT /worlds/:worldId/wiki
// -----------------------------------------------------------------------------

export type UpdateWikiOutcome = { outcome: "updated"; page: WorldWikiPage } | { outcome: "world_not_found" } | { outcome: "forbidden" };

/**
 * owner/admin only (`isWorldManager` — excludes moderator, per this
 * task's confirmed scope). Re-derives the caller's role from a real
 * world_members row on every call, never trusted from the client, same
 * discipline as `requireManager`'s callers in worldsService.ts.
 *
 * Last-write-wins by construction: a single `INSERT ... ON CONFLICT
 * (world_id) DO UPDATE` — no read-modify-write, no merge/conflict logic,
 * no version check. Whichever write reaches Postgres last simply
 * overwrites `content`/`last_edited_by`/`last_edited_at` in place. This is
 * a deliberate simplification (confirmed by the Phase 17 scoping pass: no
 * concurrent-editing UX exists anywhere in the app), not an oversight.
 */
export async function updateWikiPage(worldId: string, requesterId: string, content: string): Promise<UpdateWikiOutcome> {
  const world = await getWorld(worldId);
  if (!world) return { outcome: "world_not_found" };
  if (!(await isWorldManager(worldId, requesterId))) return { outcome: "forbidden" };

  const result = await pool.query<WorldWikiPageDbRow>(
    `INSERT INTO world_wiki_pages (world_id, content, last_edited_by, last_edited_at)
     VALUES ($1, $2, $3, now())
     ON CONFLICT (world_id) DO UPDATE SET content = $2, last_edited_by = $3, last_edited_at = now()
     RETURNING world_id, content, last_edited_by, last_edited_at`,
    [worldId, content, requesterId],
  );
  const row = result.rows[0];
  return {
    outcome: "updated",
    page: { worldId: row.world_id, content: row.content, lastEditedBy: row.last_edited_by, lastEditedAt: row.last_edited_at },
  };
}
