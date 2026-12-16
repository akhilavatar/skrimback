// -----------------------------------------------------------------------------
// src/services/repostsService.ts
//
// Phase 3 — Reshare, mechanism #1: REPOST (pure pointer). Real data layer
// behind src/repostsRegistry.ts's POST/GET/DELETE /reposts routes
// (migration 1733800000000_reposts.cjs: reposts). See that migration's
// doc comment for the schema design rationale.
//
// Deliberately content-agnostic/polymorphic — same posture as
// reactionsService.ts/commentsService.ts: this module never imports
// pulsePostsService.ts/sparksService.ts/vibesService.ts, only ever takes
// a `contentType` discriminator + `contentId` string. Resolving a
// specific content item's real author (for notification purposes) is
// src/repostsRegistry.ts's job, not this module's.
//
// -----------------------------------------------------------------------------
// Hydration decision (this phase's own explicit decision point, stated
// here rather than left ambiguous): listReposts returns BARE POINTER ROWS
// (id, originalContentType, originalContentId, quoteText, createdAt), NOT
// server-side-hydrated with the referenced content.
//
// Reasoning: (1) matches this repo's established polymorphic-content
// posture — reactionsService.ts/commentsService.ts never import the three
// Phase 0b content services either, and hydrating here would break that
// isolation for this module specifically. (2) A repost pointer can
// reference content that's since expired (a reposted Spark past its 24h
// TTL) or been deleted — main-app's own existing listPosts/getSpark/
// getVibe calls already encode the correct "not found"/expiry handling
// for each content type; duplicating that logic here (or worse, silently
// returning stale/partial hydrated data for an expired Spark) would be a
// second, likely-to-drift copy of behavior main-app can get for free by
// resolving each pointer itself. (3) The prior scoping session's own
// framing ("IdentityScreen fetches pointers then resolves them") already
// anticipated a client-resolved shape. If a future pass finds this is a
// real N+1-request problem for main-app, server-side batch hydration can
// be added as a distinct follow-up without breaking this endpoint's
// existing bare-pointer contract (an additive `?hydrate=true` query flag,
// e.g.) — not something to speculatively build now.
// -----------------------------------------------------------------------------

import { pool } from "../db/pool.js";
import type { ReshareContentType } from "../types/repost.types.js";

const PG_UNIQUE_VIOLATION = "23505";

function isUniqueViolation(err: unknown): boolean {
  return typeof err === "object" && err !== null && "code" in err && (err as { code?: unknown }).code === PG_UNIQUE_VIOLATION;
}

export interface RepostView {
  id: string;
  reposterUserId: string;
  originalContentType: ReshareContentType;
  originalContentId: string;
  quoteText: string | null;
  createdAt: string;
}

interface RepostDbRow {
  id: string;
  reposter_user_id: string;
  original_content_type: ReshareContentType;
  original_content_id: string;
  quote_text: string | null;
  created_at: string;
}

function mapRow(row: RepostDbRow): RepostView {
  return {
    id: row.id,
    reposterUserId: row.reposter_user_id,
    originalContentType: row.original_content_type,
    originalContentId: row.original_content_id,
    quoteText: row.quote_text,
    createdAt: row.created_at,
  };
}

// -----------------------------------------------------------------------------
// Create — POST /reposts
// -----------------------------------------------------------------------------

export type CreateRepostOutcome = { outcome: "created"; repost: RepostView } | { outcome: "conflict" };

/**
 * A conflict discriminator (not a thrown error) on the unique-constraint
 * violation — matches main-app's existing "already reposted" UX rather
 * than silently no-op'ing or surfacing a raw 500. Same
 * catch-and-report convention as worldsService.ts's createWorld/
 * groupChatService.ts's createGroupChat (isUniqueViolation above).
 */
export async function createRepost(
  reposterUserId: string,
  originalContentType: ReshareContentType,
  originalContentId: string,
  quoteText?: string,
): Promise<CreateRepostOutcome> {
  try {
    const result = await pool.query<RepostDbRow>(
      `INSERT INTO reposts (reposter_user_id, original_content_type, original_content_id, quote_text)
       VALUES ($1, $2, $3, $4)
       RETURNING *`,
      [reposterUserId, originalContentType, originalContentId, quoteText ?? null],
    );
    return { outcome: "created", repost: mapRow(result.rows[0]) };
  } catch (err) {
    if (isUniqueViolation(err)) return { outcome: "conflict" };
    throw err;
  }
}

// -----------------------------------------------------------------------------
// Read — GET /reposts
// -----------------------------------------------------------------------------

const DEFAULT_LIST_LIMIT = 20;
const MAX_LIST_LIMIT = 50;

/**
 * Newest-first, lenient-clamped limit/offset — same convention as every
 * other list function in this repo (notificationsService.ts/
 * commentsService.ts/etc.). See this module's own doc comment above for
 * why this returns bare pointer rows, not hydrated content.
 */
export async function listReposts(reposterUserId: string, options: { limit?: number; offset?: number } = {}): Promise<RepostView[]> {
  const limit = Math.min(Math.max(options.limit ?? DEFAULT_LIST_LIMIT, 1), MAX_LIST_LIMIT);
  const offset = Math.max(options.offset ?? 0, 0);

  const result = await pool.query<RepostDbRow>(
    `SELECT * FROM reposts WHERE reposter_user_id = $1 ORDER BY created_at DESC LIMIT $2 OFFSET $3`,
    [reposterUserId, limit, offset],
  );
  return result.rows.map(mapRow);
}

/**
 * Pulse feed: Pulse-post reposts (plain and quote) made by the caller and the
 * people they follow, newest first — what followers should see in their
 * feed. Reposters the caller has blocked (or who blocked them) are left out.
 */
export async function listFeedReposts(callerUserId: string, options: { limit?: number; offset?: number; type?: "pulse_post" | "vibe" } = {}): Promise<RepostView[]> {
  const limit = Math.min(Math.max(options.limit ?? DEFAULT_LIST_LIMIT, 1), MAX_LIST_LIMIT);
  const offset = Math.max(options.offset ?? 0, 0);
  const result = await pool.query<RepostDbRow>(
    `SELECT r.* FROM reposts r
      WHERE r.original_content_type = $4
        AND NOT EXISTS (SELECT 1 FROM hidden_items hi WHERE hi.user_id = $1 AND hi.content_type = r.original_content_type AND hi.content_id = r.original_content_id)
        AND (r.reposter_user_id = $1 OR r.reposter_user_id IN (SELECT followee_id FROM follows WHERE follower_id = $1))
        AND NOT EXISTS (
          SELECT 1 FROM blocked_users b
           WHERE (b.blocker_id = $1 AND b.blocked_id = r.reposter_user_id) OR (b.blocker_id = r.reposter_user_id AND b.blocked_id = $1))
      ORDER BY r.created_at DESC LIMIT $2 OFFSET $3`,
    [callerUserId, limit, offset, options.type ?? "pulse_post"],
  );
  return result.rows.map(mapRow);
}

// -----------------------------------------------------------------------------
/**
 * Low round 6 (PUL-B36, VIB-B04): the real repost count of each item and
 * whether the caller reposted it, so the counter and the green button are
 * the same after a reload and on every device.
 */
export async function withRepostInfo<T extends { id: string; repostCount?: number; repostedByMe?: boolean }>(
  items: T[],
  contentType: "pulse_post" | "vibe",
  callerUserId: string | null,
): Promise<T[]> {
  if (items.length === 0) return items;
  const ids = items.map((i) => i.id);
  const r = await pool.query<{ id: string; n: string; mine: boolean }>(
    `SELECT original_content_id AS id, count(*)::text AS n, bool_or(reposter_user_id = $3) AS mine
       FROM reposts WHERE original_content_type = $1 AND original_content_id = ANY($2) GROUP BY original_content_id`,
    [contentType, ids, callerUserId ?? ""],
  );
  const by = new Map(r.rows.map((x) => [x.id, x]));
  for (const i of items) {
    const row = by.get(i.id);
    i.repostCount = row ? Number(row.n) : 0;
    i.repostedByMe = !!row?.mine;
  }
  return items;
}

/** VIB-B04: undo my reshare of one item, however old it is. Returns how many were removed. */
export async function deleteMyRepostsOf(requesterUserId: string, contentType: ReshareContentType, contentId: string): Promise<number> {
  const r = await pool.query(
    `DELETE FROM reposts WHERE reposter_user_id = $1 AND original_content_type = $2 AND original_content_id = $3 AND quote_text IS NULL`,
    [requesterUserId, contentType, contentId],
  );
  return r.rowCount ?? 0;
}

// Delete — DELETE /reposts/:id
// -----------------------------------------------------------------------------

export type DeleteRepostOutcome = { outcome: "deleted" } | { outcome: "not_found" } | { outcome: "forbidden" };

/** Reposter-only — same posture as pulsePostsService.ts's deletePulsePost/commentsService.ts's deleteComment. Re-derives the real reposter from the row, never trusts a client-supplied claim. */
export async function deleteRepost(repostId: string, requesterUserId: string): Promise<DeleteRepostOutcome> {
  const result = await pool.query<RepostDbRow>(`SELECT * FROM reposts WHERE id = $1`, [repostId]);
  const row = result.rows[0];
  if (!row) return { outcome: "not_found" };
  if (row.reposter_user_id !== requesterUserId) return { outcome: "forbidden" };

  await pool.query(`DELETE FROM reposts WHERE id = $1`, [repostId]);
  return { outcome: "deleted" };
}
