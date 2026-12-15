// -----------------------------------------------------------------------------
// src/services/contentAccessService.ts
//
// Medium round 4 (PUL-B05, PUL-B20): one shared "can this viewer interact
// with this item?" lookup for reactions, comments, comment lists and saves.
// Before this, those routes looked the item up with no viewer at all, so a
// sealed Time Capsule, a scheduled post that isn't live yet, a private
// account you don't follow, or someone who blocked you (or whom you
// blocked) could still be reacted to, commented on and saved.
//
// Returns the item's author when the viewer may see it, otherwise null —
// the same "doesn't exist for you" answer the feeds and GET-by-id give.
// -----------------------------------------------------------------------------

import { pool } from "../db/pool.js";
import { getSpark } from "./sparksService.js";
import { getVibe } from "./vibesService.js";
import { canViewerSeeAuthorContent } from "./privacyService.js";

export type InteractiveContentType = "pulse_post" | "spark" | "vibe";

export async function resolveVisibleContentAuthor(
  contentType: InteractiveContentType,
  contentId: string,
  viewerUserId: string,
): Promise<string | null> {
  switch (contentType) {
    case "pulse_post": {
      const result = await pool.query<{ author_user_id: string; created_at: Date | string; unlock_at: Date | string | null }>(
        `SELECT author_user_id, created_at, unlock_at FROM pulse_posts WHERE id = $1`,
        [contentId],
      );
      const row = result.rows[0];
      if (!row) return null;
      if (row.author_user_id === viewerUserId) return row.author_user_id;
      const now = Date.now();
      // Scheduled post that isn't live yet.
      if (new Date(row.created_at).getTime() > now) return null;
      // Sealed Time Capsule.
      if (row.unlock_at && new Date(row.unlock_at).getTime() > now) return null;
      if (!(await canViewerSeeAuthorContent(viewerUserId, row.author_user_id))) return null;
      return row.author_user_id;
    }
    case "spark": {
      // getSpark with a viewer already applies expiry, "who can see",
      // blocks and private accounts.
      const result = await getSpark(contentId, viewerUserId);
      return result.outcome === "found" ? result.spark.authorUserId : null;
    }
    case "vibe": {
      const result = await getVibe(contentId, viewerUserId);
      return result.outcome === "found" ? result.vibe.authorUserId : null;
    }
  }
}

// -----------------------------------------------------------------------------
// Medium round 5 (SPK-B23): re-sharing someone else's content as a new
// Spark or Vibe. The source must be visible to the person re-sharing, and,
// unless it's their own, open to everyone (a public account and, for a
// Spark, "Everyone"), because a re-share is shown to the re-sharer's whole
// audience. Otherwise a followers-only or close-friends item would leak to
// people its author never chose.
// -----------------------------------------------------------------------------

export type ReshareSourceCheck =
  | { ok: true; authorUserId: string }
  | { ok: false; reason: "not_found" | "not_public" };

export async function checkReshareSource(
  contentType: InteractiveContentType,
  contentId: string,
  resharerUserId: string,
): Promise<ReshareSourceCheck> {
  const authorUserId = await resolveVisibleContentAuthor(contentType, contentId, resharerUserId);
  if (!authorUserId) return { ok: false, reason: "not_found" };
  if (authorUserId === resharerUserId) return { ok: true, authorUserId };
  const priv = await pool.query<{ is_private: boolean }>(`SELECT is_private FROM users WHERE user_id = $1`, [authorUserId]);
  if (priv.rows[0]?.is_private === true) return { ok: false, reason: "not_public" };
  if (contentType === "spark") {
    const vis = await pool.query<{ visibility: string }>(`SELECT visibility FROM sparks WHERE id = $1`, [contentId]);
    if ((vis.rows[0]?.visibility ?? "everyone") !== "everyone") return { ok: false, reason: "not_public" };
  }
  return { ok: true, authorUserId };
}
