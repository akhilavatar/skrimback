/**
 * Per-post comment settings and profile pins (server-side; these used to
 * live only on the author's device, so nobody else was affected by them).
 *
 *   GET   /posts/:id/comment-settings   → {commentsDisabled, filteredWords?}
 *         (filtered words only for the author)
 *   PATCH /posts/:id/comment-settings   (author) {commentsDisabled?, filteredWords?}
 *   GET   /users/:userId/pinned-posts   → {postIds}
 *   PUT   /users/me/pinned-posts        {postIds} — your own posts, max 3, in order
 *
 * Enforcement: commentsRegistry.ts calls checkCommentAllowed() before
 * creating a comment on a Pulse post.
 */
import { Router } from "express";
import type { NextFunction, Request, Response } from "express";
import { z } from "zod";
import { requireJwtAuth } from "./middleware/requireJwtAuth.js";
import { sendValidationError } from "./utils/httpResponse.js";
import { pool } from "./db/pool.js";
import { TokenBucketRateLimiter } from "./ratelimit/tokenBucket.js";
import { logAudit } from "./logger.js";
import { canViewerSeeAuthorContent } from "./services/privacyService.js";

// Medium round 4 (PUL-B22/B23): these routes now have rate limits and
// audit rows like the rest of Pulse.
const readLimiter = new TokenBucketRateLimiter("http-post-settings-read");
const writeLimiter = new TokenBucketRateLimiter("http-post-settings-write");
const READ_LIMIT = { max: 120, windowMs: 60 * 1000 };
const WRITE_LIMIT = { max: 30, windowMs: 60 * 1000 };
const USER_ID = z.string().regex(/^[A-Za-z0-9_.:@-]{1,128}$/);
function tooMany(res: Response): void {
  res.status(429).json({ success: false, error: "Too many requests. Try again later." });
}

const router = Router();
const UUID = z.string().uuid();
const MAX_PINS = 3;
const MAX_WORDS = 50;

const settingsPatch = z
  .object({
    commentsDisabled: z.boolean().optional(),
    filteredWords: z.array(z.string().trim().min(1).max(40)).max(MAX_WORDS).optional(),
  })
  .refine((v) => v.commentsDisabled !== undefined || v.filteredWords !== undefined, "Nothing to update");

/** Whether a new comment may be posted on a Pulse post. */
export async function checkCommentAllowed(postId: string, commenterId: string, text: string): Promise<{ ok: true } | { ok: false; code: string; error: string }> {
  const r = await pool.query<{ author_user_id: string; comments_disabled: boolean; comment_filter_words: string[] }>(
    `SELECT author_user_id, comments_disabled, comment_filter_words FROM pulse_posts WHERE id::text = $1`,
    [postId],
  );
  const row = r.rows[0];
  if (!row || row.author_user_id === commenterId) return { ok: true }; // authors can always reply on their own post
  if (row.comments_disabled) return { ok: false, code: "COMMENTS_OFF", error: "The author turned off comments on this post." };
  const t = text.toLowerCase();
  if ((row.comment_filter_words || []).some((w) => w && t.includes(w.toLowerCase()))) {
    return { ok: false, code: "COMMENT_FILTERED", error: "Your comment couldn't be posted on this post." };
  }
  return { ok: true };
}

router.get("/posts/:id/comment-settings", requireJwtAuth, (req: Request, res: Response, next: NextFunction) => {
  const id = UUID.safeParse(req.params.id);
  if (!id.success) { sendValidationError(res, "Invalid post id"); return; }
  const me = req.authUser!.userId;
  (async () => {
    const r = await pool.query(`SELECT author_user_id, comments_disabled, comment_filter_words FROM pulse_posts WHERE id = $1`, [id.data]);
    const row = r.rows[0];
    if (!row) { res.status(404).json({ success: false, error: "Post not found." }); return; }
    res.status(200).json({
      success: true,
      commentsDisabled: !!row.comments_disabled,
      ...(row.author_user_id === me ? { filteredWords: row.comment_filter_words || [] } : {}),
    });
  })().catch(next);
});

router.patch("/posts/:id/comment-settings", requireJwtAuth, (req: Request, res: Response, next: NextFunction) => {
  const id = UUID.safeParse(req.params.id);
  const body = settingsPatch.safeParse(req.body);
  if (!id.success) { sendValidationError(res, "Invalid post id"); return; }
  if (!body.success) { sendValidationError(res, body.error.issues[0]?.message ?? "Invalid settings"); return; }
  const me = req.authUser!.userId;
  (async () => {
    if (!(await writeLimiter.consume(me, WRITE_LIMIT))) { tooMany(res); return; }
    const r = await pool.query(`SELECT author_user_id FROM pulse_posts WHERE id = $1`, [id.data]);
    if (!r.rows[0]) { res.status(404).json({ success: false, error: "Post not found." }); return; }
    if (r.rows[0].author_user_id !== me) { res.status(403).json({ success: false, error: "Only the author can change comment settings." }); return; }
    const words = body.data.filteredWords ? Array.from(new Set(body.data.filteredWords.map((w) => w.toLowerCase()))) : null;
    const u = await pool.query(
      `UPDATE pulse_posts SET
         comments_disabled = COALESCE($2, comments_disabled),
         comment_filter_words = COALESCE($3, comment_filter_words)
       WHERE id = $1 RETURNING comments_disabled, comment_filter_words`,
      [id.data, body.data.commentsDisabled ?? null, words],
    );
    logAudit("post_comment_settings_changed", { actorUserId: me, postId: id.data, commentsDisabled: u.rows[0].comments_disabled }, true);
    res.status(200).json({ success: true, commentsDisabled: u.rows[0].comments_disabled, filteredWords: u.rows[0].comment_filter_words });
  })().catch(next);
});

router.get("/users/:userId/pinned-posts", requireJwtAuth, (req: Request, res: Response, next: NextFunction) => {
  const parsed = USER_ID.safeParse(req.params.userId);
  if (!parsed.success) { sendValidationError(res, "Invalid user id"); return; }
  const userId = parsed.data;
  const me = req.authUser!.userId;
  (async () => {
    if (!(await readLimiter.consume(me, READ_LIMIT))) { tooMany(res); return; }
    // Medium round 4 (PUL-B22): a private account you don't follow, or
    // someone who blocked you (or whom you blocked), shows no pins.
    if (!(await canViewerSeeAuthorContent(me, userId))) {
      res.status(200).json({ success: true, postIds: [] });
      return;
    }
    const r = await pool.query<{ pinned_post_ids: string[] }>(`SELECT pinned_post_ids FROM users WHERE user_id = $1`, [userId]);
    const ids = r.rows[0]?.pinned_post_ids || [];
    // Only pins that still exist.
    const alive = ids.length ? (await pool.query<{ id: string }>(`SELECT id::text AS id FROM pulse_posts WHERE id::text = ANY($1)`, [ids])).rows.map((x) => x.id) : [];
    res.status(200).json({ success: true, postIds: ids.filter((x) => alive.includes(x)) });
  })().catch(next);
});

router.put("/users/me/pinned-posts", requireJwtAuth, (req: Request, res: Response, next: NextFunction) => {
  const body = z.object({ postIds: z.array(UUID).max(MAX_PINS) }).safeParse(req.body);
  if (!body.success) { sendValidationError(res, `You can pin up to ${MAX_PINS} of your own posts.`); return; }
  const me = req.authUser!.userId;
  (async () => {
    if (!(await writeLimiter.consume(me, WRITE_LIMIT))) { tooMany(res); return; }
    const ids = Array.from(new Set(body.data.postIds));
    if (ids.length) {
      const own = await pool.query(`SELECT id::text AS id FROM pulse_posts WHERE id::text = ANY($1) AND author_user_id = $2`, [ids, me]);
      if (own.rowCount !== ids.length) { res.status(403).json({ success: false, error: "You can only pin your own posts." }); return; }
    }
    const u = await pool.query(`UPDATE users SET pinned_post_ids = $2 WHERE user_id = $1 RETURNING pinned_post_ids`, [me, ids]);
    if (!u.rows[0]) { res.status(409).json({ success: false, error: "Set up your profile first." }); return; }
    logAudit("pinned_posts_changed", { actorUserId: me, count: ids.length }, true);
    res.status(200).json({ success: true, postIds: u.rows[0].pinned_post_ids });
  })().catch(next);
});

export { router as postSettingsRouter };
