// -----------------------------------------------------------------------------
// src/contentRegistry.ts
//
// Phase 0b, Part 1 — Content persistence backend: Pulse posts, Sparks,
// Vibes. Real REST routes behind main-app's mockData.ts, which today has
// zero real persistence for any of these three content types —
// `getPostsFromApi()`/`getSparksFromApi()`/`getVibesFromApi()` (same
// file) already try a real endpoint first and only fall back to a bundled
// mock array on failure/404, so this is filling in routes behind an
// interface that already expects them, not designing a new contract from
// scratch. See src/services/pulsePostsService.ts,
// src/services/sparksService.ts, and src/services/vibesService.ts's own
// doc comments for the per-content-type schema/field design rationale.
//
// One shared router file for all three content types (rather than three
// near-identical ones) — deliberate: the CRUD shape (create/list/get/
// delete, all requireJwtAuth, all author-gated for delete) is genuinely
// identical across pulse posts/sparks/vibes, and three copies would only
// be repetition to keep in sync later. Sparks additionally gets one extra
// route, collab-respond, with no equivalent on the other two types — see
// its own handler below.
//
// Routes (all requireJwtAuth — accessToken-only, same single checkpoint
// every other authenticated route in this repo uses):
//   POST   /content/:contentType/:contentId/view — Creator Dashboard, Part
//     1: records a real view (see contentViewsService.ts's module doc
//     comment for the 24h-per-viewer dedup design). Self-views (the
//     content's own author viewing it) are never recorded. Rate-limited
//     generously (contentRateLimits.view) since this fires on every real
//     content render, not just an explicit user action.
//   POST   /posts               — create a Pulse post.
//   GET    /posts                — list, newest-first, paginated.
//   GET    /posts/:id            — get a single post.
//   DELETE /posts/:id            — delete. Author-only.
//   POST   /sparks               — create a Spark (always expires 24h
//     from creation). Accepts an optional `visibility`
//     ('everyone'|'followers'|'close_friends', default 'everyone' — Feature:
//     real Spark "Who can see").
//   GET    /sparks                — list NON-EXPIRED-or-highlighted sparks
//     (see the highlight routes below), newest-first, paginated, with an
//     optional `?mood=` exact-match filter (Feature: real mood filtering)
//     and real `visibility` enforcement against the caller.
//   GET    /sparks/:id            — get a single (non-expired) spark.
//   DELETE /sparks/:id            — delete. Author-only.
//   POST   /sparks/:id/collab-respond — {accept: boolean}. The invited
//     collab partner accepts/declines a pending collab spark. On accept,
//     notifies the spark's author (see sparksService.ts's
//     respondToCollab doc comment).
//   GET    /sparks/:id/viewers   — real "seen by" list + total view count
//     (Feature: real views + seen-by, reuses Creator Dashboard Part 1's
//     content_views table). Author-only, 403 otherwise.
//   POST   /sparks/:id/highlight — real "Add to Highlights" (Feature: real
//     Add to Highlights). Author-only; exempts the spark from the normal
//     24h expiry filter (see sparksService.ts's
//     NOT_EXPIRED_OR_HIGHLIGHTED_CONDITION doc comment).
//   DELETE /sparks/:id/highlight — un-highlight. Author-only.
//   GET    /users/:userId/highlights — a user's highlighted sparks,
//     respecting the same Real Spark "Who can see" visibility rules as
//     GET /sparks/GET /sparks/:id (see sparksService.ts's
//     appendVisibilityCondition doc comment) plus Private Account gating.
//   POST   /vibes                — create a Vibe.
//   GET    /vibes                 — list, newest-first, paginated.
//   GET    /vibes/:id             — get a single vibe.
//   DELETE /vibes/:id             — delete. Author-only.
//
// Every list/get response includes real `reactionCounts`/`myReaction`
// (Phase 1) and `commentCount` (Phase 2) fields — both were honest
// placeholders (`{}`/`0`) when this phase first shipped, filled in for
// real by those two later phases of this same interaction-layer effort.
// Media handling (real upload/S3) is explicitly OUT OF SCOPE for this
// phase — `mediaUrl`/`videoUrl`/`thumbnailUrl` are accepted as plain text,
// exactly as the client already has them.
//
// Phase 3 (Reshare), mechanism #2: POST /sparks and POST /vibes now also
// accept optional `resharedFromContentType`/`resharedFromContentId`
// (persisted as-is, no server-side content copy — see
// sparksService.ts's/vibesService.ts's own doc comments) and, when
// present, fire a `spark_reshare`/`vibe_reshare` notification to the
// ORIGINAL content's author. Mechanism #1 (pure-pointer reposts) is a
// separate resource entirely — see src/repostsRegistry.ts.
//
// Real "Following" tab filtering: GET /posts, GET /sparks, GET /vibes all
// accept an optional `?authorIds=id1,id2,...` query param (see
// contentSchemas.ts's authorIdsQuerySchema doc comment), threaded straight
// into listPulsePosts/listSparks/listVibes's own WHERE clause — no
// separate route, just an optional filter on the existing list query. The
// client fetches its own following list via Phase 1's
// GET /users/:userId/following first, then passes those ids here.
//
// Phase 17B — real ad delivery: GET /posts and GET /sparks (the two real
// feed-assembly routes this repo has) each splice in at most one real,
// targeting-matched ad (src/services/promoteService.ts's
// `selectAdForUser`) via the shared `withPossibleAdInjection` helper below
// — see that helper's own doc comment for exactly when this applies (a
// general/unfiltered, first-page request only) and
// src/services/promoteService.ts's `selectAdForUser` doc comment for the
// real matching/frequency-cap logic. An injected item is `isAd: true`
// (src/services/promoteService.ts's `PublicAdView`) so a client can render
// it distinctly from a real `PulsePostView`/`SparkView`; GET /vibes has no
// ad injection (no `spark_stories`/`pulse_feed`-analogous placement was
// requested for Vibes).
// -----------------------------------------------------------------------------

import { Router } from "express";
import { z } from "zod";
import { pool } from "./db/pool.js";
import type { NextFunction, Request, Response } from "express";
import { config } from "./config.js";
import type { AdPlacement } from "./config.js";
import { requireJwtAuth } from "./middleware/requireJwtAuth.js";
import { TokenBucketRateLimiter } from "./ratelimit/tokenBucket.js";
import { logInfo, logWarn, logAudit } from "./logger.js";
import { resolveVisibleContentAuthor, checkReshareSource } from "./services/contentAccessService.js";
import { isAppMediaUrl } from "./services/mediaUrl.js";
import { areBlockedEitherDirection } from "./services/privacyService.js";
import { sendValidationError } from "./utils/httpResponse.js";
import {
  contentIdParamSchema,
  contentViewParamsSchema,
  listContentQuerySchema,
  listSparksQuerySchema,
  listViewersQuerySchema,
  createPulsePostSchema,
  updatePulsePostSchema,
  createSparkSchema,
  addHighlightBodySchema,
  highlightCollectionParamSchema,
  updateHighlightCollectionSchema,
  respondToCollabSchema,
  createVibeSchema,
} from "./validators/contentSchemas.js";
import { userIdParamSchema } from "./validators/userProfileSchemas.js";
import {
  createSpark,
  listSparks,
  listArchivedSparks,
  getSpark,
  deleteSpark,
  respondToCollab,
  addHighlight,
  updateHighlightCollection,
  deleteHighlightCollection,
  removeHighlight,
  listHighlights,
} from "./services/sparksService.js";
import { createPulsePost, listPulsePosts, getPulsePost, deletePulsePost, updatePulsePostCaption, getMoodWeather, votePulsePoll } from "./services/pulsePostsService.js";
import { createVibe, listVibes, getVibe, deleteVibe } from "./services/vibesService.js";
import { createNotification } from "./services/notificationsService.js";
import { awardPulseScore } from "./services/userStatsService.js";
import { recordView, listViewers } from "./services/contentViewsService.js";
import { isPrivateAndLockedForViewer } from "./services/privacyService.js";
import { selectAdForUser } from "./services/promoteService.js";
import type { PublicAdView } from "./services/promoteService.js";
import { contentRequestsTotal } from "./metrics/definitions.js";
import type { ReshareContentType } from "./types/repost.types.js";
import { getBook, addChapter, notifyNewChapter } from "./services/booksService.js";

const readLimiter = new TokenBucketRateLimiter("http-content-read");
const writeLimiter = new TokenBucketRateLimiter("http-content-write");
const viewLimiter = new TokenBucketRateLimiter("http-content-view");
// Medium round 5 (SPK-B23): at most 3 re-shares of the same item per person per hour.
const reshareSourceLimiter = new TokenBucketRateLimiter("http-content-reshare-source");
const RESHARE_SOURCE_LIMIT = { max: 3, windowMs: 60 * 60 * 1000 };

/**
 * Medium round 5 (SPK-B23): shared re-share checks for POST /sparks and
 * POST /vibes. Sends the error response itself and returns false when the
 * re-share isn't allowed.
 */
async function guardReshareSource(
  res: Response,
  userId: string,
  type: ReshareContentType | undefined,
  id: string | undefined,
): Promise<boolean> {
  if (!type || !id) return true;
  const check = await checkReshareSource(type, id, userId);
  if (!check.ok) {
    if (check.reason === "not_found") {
      res.status(404).json({ success: false, error: "That content isn't available to re-share." });
    } else {
      res.status(403).json({ success: false, error: "Only public content can be re-shared." });
    }
    return false;
  }
  const allowed = await reshareSourceLimiter.consume(`${userId}:${type}:${id}`, RESHARE_SOURCE_LIMIT);
  if (!allowed) {
    res.status(429).json({ success: false, error: "You've re-shared this a few times already. Try again later." });
    return false;
  }
  return true;
}
const READ_RATE_LIMIT = config.contentRateLimits.read;
const WRITE_RATE_LIMIT = config.contentRateLimits.write;
const VIEW_RATE_LIMIT = config.contentRateLimits.view;

const contentRouter = Router();

function rateLimited(res: Response, contentType: "pulse_post" | "spark" | "vibe", action: string): void {
  contentRequestsTotal.inc({ contentType, action, outcome: "rate_limited" });
  res.status(429).json({ success: false, error: "Too many requests. Try again later." });
}

/**
 * Phase 3 (Reshare) — resolves a content item's real author_user_id for
 * (contentType, contentId), or null if it doesn't exist. Duplicated from
 * commentsRegistry.ts's/reactionsRegistry.ts's own private
 * resolveContentAuthor rather than shared — same "no shared coupling
 * beyond what's needed" posture those files' own doc comments establish.
 * Used here to notify the ORIGINAL content's author when a new Spark/Vibe
 * is created as a reshare of it (mechanism #2 — see
 * src/repostsRegistry.ts's module doc comment for mechanism #1, the plain
 * repost pointer, which lives in its own router).
 */
async function resolveContentAuthor(contentType: ReshareContentType, contentId: string): Promise<string | null> {
  switch (contentType) {
    case "pulse_post": {
      const result = await getPulsePost(contentId, null);
      return result.outcome === "found" ? result.post.authorUserId : null;
    }
    case "spark": {
      const result = await getSpark(contentId, null);
      return result.outcome === "found" ? result.spark.authorUserId : null;
    }
    case "vibe": {
      const result = await getVibe(contentId, null);
      return result.outcome === "found" ? result.vibe.authorUserId : null;
    }
  }
}

/**
 * Real Privacy & Safety backend — Private Account gating for GET
 * /posts, /sparks, /vibes when filtered to exactly ONE author (e.g.
 * viewing a specific profile's content grid via `?authorIds=<id>`). Only
 * meaningful for a single-author query — a multi-author "Following" tab
 * query is never locked this way (see privacyService.ts's
 * resolveContentAuthorFilter doc comment), so this deliberately returns
 * false for any other authorIds shape. When true, the caller should
 * return `{success: true, <items>: [], isPrivateAndLocked: true}` WITHOUT
 * calling the underlying list function at all — the list function would
 * already return an empty array in this case (resolveContentAuthorFilter
 * filters the locked author out), but skipping the call avoids a wasted
 * query and keeps the "why is this empty" reason explicit in one place.
 */
async function checkSingleAuthorPrivateLock(authorIds: string[] | undefined, callerUserId: string): Promise<boolean> {
  if (!authorIds || authorIds.length !== 1) return false;
  return isPrivateAndLockedForViewer(authorIds[0], callerUserId);
}

/**
 * Phase 17B — real ad delivery. Splices at most one real, targeting-matched
 * ad (src/services/promoteService.ts's `selectAdForUser`) into a feed
 * response, `isAd: true`-flagged so the client can render it distinctly
 * from a real post/spark.
 *
 * Deliberately scoped to a genuinely GENERAL, UNFILTERED, FIRST-PAGE feed
 * request only — a judgment call, not explicitly requested, documented
 * here rather than silently assumed:
 *  - `authorIds` present (a single-author profile grid, OR a
 *    "Following"-filtered feed) never gets an ad spliced in — an ad
 *    belongs in the main, undirected feed a viewer scrolls, the same way
 *    it never appears inside one specific creator's profile grid on a
 *    real platform.
 *  - Only the FIRST page (`offset` absent or `0`) is eligible — this API
 *    is offset/limit-paginated, not an infinite cursor stream, so "after
 *    every N organic items" is only a coherent concept within one page's
 *    own results; repeatedly re-selecting (and re-recording an impression
 *    for) every subsequent page would also make the real frequency cap
 *    far too easy to exhaust from ordinary pagination alone.
 *
 * `insertAfterOrganicItems` (config.adFeedInjection, default 5) is where
 * the ad is spliced in — clamped to the real item count so a page with
 * fewer organic items than that still gets the ad appended at the end
 * rather than silently dropped.
 */
async function withPossibleAdInjection<T>(
  items: T[],
  options: { authorIds?: string[]; offset?: number; taggedUserId?: string; hashtag?: string },
  callerUserId: string,
  placement: AdPlacement,
): Promise<Array<T | PublicAdView>> {
  if (options.authorIds && options.authorIds.length > 0) return items;
  if (options.taggedUserId || options.hashtag) return items;
  if (options.offset) return items;

  const ad = await selectAdForUser(callerUserId, placement);
  if (!ad) return items;

  const withAd: Array<T | PublicAdView> = [...items];
  withAd.splice(Math.min(config.adFeedInjection.insertAfterOrganicItems, items.length), 0, ad);
  return withAd;
}

// -----------------------------------------------------------------------------
// Creator Dashboard, Part 1 — view tracking
// -----------------------------------------------------------------------------

contentRouter.post(
  "/content/:contentType/:contentId/view",
  requireJwtAuth,
  (req: Request, res: Response, next: NextFunction) => {
    const paramsParsed = contentViewParamsSchema.safeParse(req.params);
    if (!paramsParsed.success) {
      sendValidationError(res, paramsParsed.error.issues[0]?.message ?? "Invalid contentType or contentId");
      return;
    }
    const { contentType, contentId } = paramsParsed.data;
    const viewerUserId = req.authUser!.userId;

    (async () => {
      const allowed = await viewLimiter.consume(viewerUserId, VIEW_RATE_LIMIT);
      if (!allowed) {
        // Deliberately no logWarn here (unlike every other rate-limited
        // route in this file) — this endpoint "fires often" by design
        // (this task's own instruction), so a legitimate, fast-scrolling
        // client hitting this bucket is an expected, routine occurrence,
        // not something worth a log line per event.
        contentRequestsTotal.inc({ contentType, action: "view", outcome: "rate_limited" });
        res.status(429).json({ success: false, error: "Too many requests. Try again later." });
        return;
      }

      // Medium round 5 (SPK-B15): only someone who can see the item can
      // count a view, so a hidden Spark answers the same as a missing one.
      const authorUserId = await resolveVisibleContentAuthor(contentType, contentId, viewerUserId);
      if (authorUserId === null) {
        contentRequestsTotal.inc({ contentType, action: "view", outcome: "not_found" });
        res.status(404).json({ success: false, error: "Content not found." });
        return;
      }

      // Self-views are never recorded at all — a creator dashboard's
      // "views"/"reach" should reflect real audience reach, not the
      // creator's own visits to their own content (e.g. while editing or
      // checking on it). Judgment call, not requested explicitly by this
      // task, but a real-view-count metric that counted the author's own
      // views would be misleading for the exact dashboard this feature
      // exists to make honest.
      if (authorUserId === viewerUserId) {
        contentRequestsTotal.inc({ contentType, action: "view", outcome: "self_view" });
        res.status(200).json({ success: true, counted: false });
        return;
      }

      const { counted } = await recordView(contentType, contentId, viewerUserId);
      contentRequestsTotal.inc({ contentType, action: "view", outcome: counted ? "success" : "deduped" });
      res.status(200).json({ success: true, counted });
    })().catch(next);
  },
);

// -----------------------------------------------------------------------------
// Pulse posts
// -----------------------------------------------------------------------------

contentRouter.post("/posts", requireJwtAuth, (req: Request, res: Response, next: NextFunction) => {
  const bodyParsed = createPulsePostSchema.safeParse(req.body);
  if (!bodyParsed.success) {
    sendValidationError(res, bodyParsed.error.issues[0]?.message ?? "Invalid request body");
    return;
  }
  const authorUserId = req.authUser!.userId;

  (async () => {
    const allowed = await writeLimiter.consume(authorUserId, WRITE_RATE_LIMIT);
    if (!allowed) {
      logWarn("Pulse post creation rate limited", { authorUserId });
      rateLimited(res, "pulse_post", "create");
      return;
    }

    // Posting straight into a book: check it's yours (and an article) first.
    const { bookId } = bodyParsed.data;
    if (bookId) {
      const book = await getBook(bookId);
      if (!book) { res.status(404).json({ success: false, error: "Book not found." }); return; }
      if (book.authorUserId !== authorUserId) { res.status(403).json({ success: false, error: "You can only add chapters to your own books." }); return; }
      if (bodyParsed.data.kind !== "article") { sendValidationError(res, "Only articles can be added to a book."); return; }
    }
    const post = await createPulsePost(authorUserId, bodyParsed.data);
    if (bookId) {
      const added = await addChapter(bookId, post.id, authorUserId);
      if (added.outcome === "ok") {
        post.book = { id: bookId, title: added.book.bookTitle, chapterNumber: added.book.chapterNumber };
        void notifyNewChapter({ authorUserId, bookId, bookTitle: added.book.bookTitle, postId: post.id, chapterNumber: added.book.chapterNumber }).catch(() => {});
      }
    }
    logInfo("Pulse post created", { postId: post.id, authorUserId });
    logAudit("pulse_post_created", { postId: post.id, actorUserId: authorUserId }, true);
    contentRequestsTotal.inc({ contentType: "pulse_post", action: "create", outcome: "success" });

    // Engagement stats: posting content is a real, genuine action —
    // see userStatsService.ts's PULSE_SCORE_POINTS/MISSION_KEY_BY_REASON
    // doc comments for the exact point value and which daily mission this
    // bumps ('post_content').
    await awardPulseScore(authorUserId, "post_content");

    res.status(201).json({ success: true, post });
  })().catch(next);
});

contentRouter.get("/posts", requireJwtAuth, (req: Request, res: Response, next: NextFunction) => {
  const queryParsed = listContentQuerySchema.safeParse(req.query);
  if (!queryParsed.success) {
    // Medium round 4 (PUL-B40): say what was actually wrong.
    sendValidationError(res, queryParsed.error.issues[0]?.message ?? "Invalid limit/offset");
    return;
  }
  const callerUserId = req.authUser!.userId;

  (async () => {
    const allowed = await readLimiter.consume(callerUserId, READ_RATE_LIMIT);
    if (!allowed) {
      logWarn("Pulse posts list rate limited", { callerUserId });
      rateLimited(res, "pulse_post", "list");
      return;
    }

    if (await checkSingleAuthorPrivateLock(queryParsed.data.authorIds, callerUserId)) {
      contentRequestsTotal.inc({ contentType: "pulse_post", action: "list", outcome: "success" });
      res.status(200).json({ success: true, posts: [], isPrivateAndLocked: true });
      return;
    }

    const posts = await listPulsePosts(queryParsed.data, callerUserId);
    const postsWithAd = await withPossibleAdInjection(posts, queryParsed.data, callerUserId, "pulse_feed");
    contentRequestsTotal.inc({ contentType: "pulse_post", action: "list", outcome: "success" });
    res.status(200).json({ success: true, posts: postsWithAd, isPrivateAndLocked: false });
  })().catch(next);
});

/** GET /posts/moods — Mood Weather: how the community feels right now. Must be registered before /posts/:id. */
contentRouter.get("/posts/moods", requireJwtAuth, (req: Request, res: Response, next: NextFunction) => {
  const callerUserId = req.authUser!.userId;
  (async () => {
    const allowed = await readLimiter.consume(callerUserId, READ_RATE_LIMIT);
    if (!allowed) {
      rateLimited(res, "pulse_post", "moods");
      return;
    }
    const weather = await getMoodWeather();
    contentRequestsTotal.inc({ contentType: "pulse_post", action: "moods", outcome: "success" });
    res.status(200).json({ success: true, ...weather });
  })().catch(next);
});

// Medium round 4 (PUL-B09): the author's own scheduled posts, so the
// "N scheduled" list works again, plus move / post now. Cancel = delete.
contentRouter.get("/posts/scheduled/mine", requireJwtAuth, (req: Request, res: Response, next: NextFunction) => {
  const userId = req.authUser!.userId;
  (async () => {
    if (!(await readLimiter.consume(userId, READ_RATE_LIMIT))) {
      rateLimited(res, "pulse_post", "list");
      return;
    }
    const ids = await pool.query<{ id: string }>(
      `SELECT id FROM pulse_posts WHERE author_user_id = $1 AND created_at > now() ORDER BY created_at ASC LIMIT 50`,
      [userId],
    );
    const posts = [];
    for (const { id } of ids.rows) {
      const found = await getPulsePost(id, userId);
      if (found.outcome === "found") posts.push(found.post);
    }
    res.status(200).json({ success: true, posts });
  })().catch(next);
});

const rescheduleSchema = z.object({ scheduledFor: z.string().datetime({ offset: true }).nullable() }).strict();
contentRouter.patch("/posts/:id/schedule", requireJwtAuth, (req: Request, res: Response, next: NextFunction) => {
  const paramsParsed = contentIdParamSchema.safeParse(req.params);
  const bodyParsed = rescheduleSchema.safeParse(req.body);
  if (!paramsParsed.success || !bodyParsed.success) {
    sendValidationError(res, "Invalid schedule");
    return;
  }
  const userId = req.authUser!.userId;
  const when = bodyParsed.data.scheduledFor;
  if (when !== null && (Date.parse(when) <= Date.now() + 30_000 || Date.parse(when) > Date.now() + 366 * 86_400_000)) {
    sendValidationError(res, "Pick a time in the future (at most a year ahead).");
    return;
  }
  (async () => {
    if (!(await writeLimiter.consume(userId, WRITE_RATE_LIMIT))) {
      rateLimited(res, "pulse_post", "update");
      return;
    }
    const r = await pool.query<{ author_user_id: string; created_at: Date; unlock_at: Date | null }>(
      `SELECT author_user_id, created_at, unlock_at FROM pulse_posts WHERE id = $1`,
      [paramsParsed.data.id],
    );
    const row = r.rows[0];
    if (!row) { res.status(404).json({ success: false, error: "Post not found." }); return; }
    if (row.author_user_id !== userId) { res.status(403).json({ success: false, error: "Only the post's author can change its time." }); return; }
    if (new Date(row.created_at).getTime() <= Date.now()) { res.status(409).json({ success: false, error: "This post is already live." }); return; }
    const newTime = when === null ? new Date() : new Date(when);
    if (row.unlock_at && newTime.getTime() >= new Date(row.unlock_at).getTime()) {
      sendValidationError(res, "The new time must be before the capsule opens.");
      return;
    }
    await pool.query(`UPDATE pulse_posts SET created_at = $2 WHERE id = $1`, [paramsParsed.data.id, newTime]);
    logAudit("pulse_post_rescheduled", { actorUserId: userId, postId: paramsParsed.data.id, postedNow: when === null }, true);
    const found = await getPulsePost(paramsParsed.data.id, userId);
    res.status(200).json({ success: true, post: found.outcome === "found" ? found.post : null });
  })().catch(next);
});

contentRouter.get("/posts/:id", requireJwtAuth, (req: Request, res: Response, next: NextFunction) => {
  const paramsParsed = contentIdParamSchema.safeParse(req.params);
  if (!paramsParsed.success) {
    sendValidationError(res, "Invalid id");
    return;
  }
  const callerUserId = req.authUser!.userId;

  (async () => {
    const allowed = await readLimiter.consume(callerUserId, READ_RATE_LIMIT);
    if (!allowed) {
      logWarn("Pulse post get rate limited", { id: paramsParsed.data.id, callerUserId });
      rateLimited(res, "pulse_post", "get");
      return;
    }

    const result = await getPulsePost(paramsParsed.data.id, callerUserId);
    if (result.outcome === "not_found") {
      contentRequestsTotal.inc({ contentType: "pulse_post", action: "get", outcome: "not_found" });
      res.status(404).json({ success: false, error: "Post not found." });
      return;
    }
    contentRequestsTotal.inc({ contentType: "pulse_post", action: "get", outcome: "success" });
    res.status(200).json({ success: true, post: result.post });
  })().catch(next);
});

// POST /posts/:id/poll-vote {optionId: string | null} — one vote per person
// (voting again changes it, null removes it). Returns the fresh poll.
// Medium round 4 (PUL-B23): body checked with zod like the other routes.
const pollVoteSchema = z.object({ optionId: z.string().regex(/^o[0-9]{1,2}$/).nullable() }).strict();
contentRouter.post("/posts/:id/poll-vote", requireJwtAuth, (req: Request, res: Response, next: NextFunction) => {
  const paramsParsed = contentIdParamSchema.safeParse(req.params);
  const bodyParsed = pollVoteSchema.safeParse(req.body);
  if (!paramsParsed.success || !bodyParsed.success) {
    sendValidationError(res, "Invalid poll vote");
    return;
  }
  const optionId = bodyParsed.data.optionId;
  const userId = req.authUser!.userId;
  (async () => {
    if (!(await writeLimiter.consume(userId, WRITE_RATE_LIMIT))) {
      rateLimited(res, "pulse_post", "poll_vote");
      return;
    }
    // Medium round 4 (PUL-B05/B20): no voting on a sealed, scheduled,
    // blocked or private-and-not-followed post.
    if (!(await resolveVisibleContentAuthor("pulse_post", paramsParsed.data.id, userId))) {
      res.status(404).json({ success: false, error: "Poll not found." });
      return;
    }
    const out = await votePulsePoll(paramsParsed.data.id, userId, optionId);
    if (out.outcome === "not_found") { res.status(404).json({ success: false, error: "Poll not found." }); return; }
    if (out.outcome === "invalid") { sendValidationError(res, "That option isn't part of this poll."); return; }
    logAudit("poll_vote", { actorUserId: userId, postId: paramsParsed.data.id, removed: optionId === null }, true);
    res.status(200).json({ success: true, poll: out.poll });
  })().catch(next);
});

contentRouter.patch("/posts/:id", requireJwtAuth, (req: Request, res: Response, next: NextFunction) => {
  const paramsParsed = contentIdParamSchema.safeParse(req.params);
  if (!paramsParsed.success) {
    sendValidationError(res, "Invalid id");
    return;
  }
  const bodyParsed = updatePulsePostSchema.safeParse(req.body);
  if (!bodyParsed.success) {
    sendValidationError(res, bodyParsed.error.issues[0]?.message ?? "Invalid request body");
    return;
  }
  const requesterId = req.authUser!.userId;

  (async () => {
    const allowed = await writeLimiter.consume(requesterId, WRITE_RATE_LIMIT);
    if (!allowed) {
      rateLimited(res, "pulse_post", "update");
      return;
    }
    const result = await updatePulsePostCaption(paramsParsed.data.id, requesterId, bodyParsed.data.caption, {
      title: bodyParsed.data.title,
      cover: bodyParsed.data.cover,
    }, bodyParsed.data.frame3d);
    switch (result.outcome) {
      case "not_found":
        contentRequestsTotal.inc({ contentType: "pulse_post", action: "update", outcome: "not_found" });
        res.status(404).json({ success: false, error: "Post not found." });
        return;
      case "forbidden":
        logWarn("Rejected pulse post edit: requester is not the author", { id: paramsParsed.data.id, requesterId });
        contentRequestsTotal.inc({ contentType: "pulse_post", action: "update", outcome: "forbidden" });
        res.status(403).json({ success: false, error: "Only the post's author can edit it." });
        return;
      case "empty":
        sendValidationError(res, "A post needs at least a caption or a mediaUrl.");
        return;
      case "too_long":
        sendValidationError(res, "A post's text can be at most 4000 characters (articles can be longer).");
        return;
      case "updated":
        logInfo("Pulse post edited", { id: paramsParsed.data.id, requesterId });
        logAudit("pulse_post_edited", { actorUserId: requesterId, postId: paramsParsed.data.id }, true);
        contentRequestsTotal.inc({ contentType: "pulse_post", action: "update", outcome: "success" });
        res.status(200).json({ success: true, post: result.post });
        return;
    }
  })().catch(next);
});

contentRouter.delete("/posts/:id", requireJwtAuth, (req: Request, res: Response, next: NextFunction) => {
  const paramsParsed = contentIdParamSchema.safeParse(req.params);
  if (!paramsParsed.success) {
    sendValidationError(res, "Invalid id");
    return;
  }
  const requesterId = req.authUser!.userId;

  (async () => {
    const allowed = await writeLimiter.consume(requesterId, WRITE_RATE_LIMIT);
    if (!allowed) {
      logWarn("Pulse post delete rate limited", { id: paramsParsed.data.id, requesterId });
      rateLimited(res, "pulse_post", "delete");
      return;
    }

    const result = await deletePulsePost(paramsParsed.data.id, requesterId);
    switch (result.outcome) {
      case "not_found":
        contentRequestsTotal.inc({ contentType: "pulse_post", action: "delete", outcome: "not_found" });
        res.status(404).json({ success: false, error: "Post not found." });
        return;
      case "forbidden":
        logWarn("Rejected pulse post delete: requester is not the author", { id: paramsParsed.data.id, requesterId });
        contentRequestsTotal.inc({ contentType: "pulse_post", action: "delete", outcome: "forbidden" });
        res.status(403).json({ success: false, error: "Only the post's author can delete it." });
        return;
      case "deleted":
        logInfo("Pulse post deleted", { id: paramsParsed.data.id, requesterId });
        logAudit("pulse_post_deleted", { postId: paramsParsed.data.id, actorUserId: requesterId }, true);
        contentRequestsTotal.inc({ contentType: "pulse_post", action: "delete", outcome: "success" });
        res.status(200).json({ success: true });
        return;
    }
  })().catch(next);
});

// -----------------------------------------------------------------------------
// Sparks
// -----------------------------------------------------------------------------

contentRouter.post("/sparks", requireJwtAuth, (req: Request, res: Response, next: NextFunction) => {
  const bodyParsed = createSparkSchema.safeParse(req.body);
  if (!bodyParsed.success) {
    sendValidationError(res, bodyParsed.error.issues[0]?.message ?? "Invalid request body");
    return;
  }
  const authorUserId = req.authUser!.userId;

  (async () => {
    const allowed = await writeLimiter.consume(authorUserId, WRITE_RATE_LIMIT);
    if (!allowed) {
      logWarn("Spark creation rate limited", { authorUserId });
      rateLimited(res, "spark", "create");
      return;
    }
    const input = bodyParsed.data;

    // Medium round 5 (SPK-B05): media must come from SkrimChat's own storage.
    if (input.mediaUrl && !isAppMediaUrl(input.mediaUrl)) {
      sendValidationError(res, "That photo or video isn't from SkrimChat's storage. Upload it again.");
      return;
    }

    // Medium round 5 (SPK-B06): the collab partner must be a real, other
    // person who hasn't blocked (or been blocked by) the author, and must
    // be allowed to see the Spark.
    if (input.collabPartnerUserId) {
      const partner = input.collabPartnerUserId;
      if (partner === authorUserId) {
        sendValidationError(res, "You can't invite yourself to a collab.");
        return;
      }
      const exists = await pool.query(`SELECT 1 FROM users WHERE user_id = $1`, [partner]);
      if (exists.rowCount === 0 || (await areBlockedEitherDirection(authorUserId, partner))) {
        res.status(404).json({ success: false, error: "We couldn't find that person." });
        return;
      }
      if (input.visibility === "close_friends") {
        const cf = await pool.query(`SELECT 1 FROM close_friends WHERE user_id = $1 AND friend_user_id = $2`, [authorUserId, partner]);
        if (cf.rowCount === 0) {
          sendValidationError(res, "Your collab partner needs to be on your Close Friends list for a Close Friends Spark.");
          return;
        }
      }
      if (input.visibility === "followers") {
        const fol = await pool.query(`SELECT 1 FROM follows WHERE follower_id = $1 AND followee_id = $2`, [partner, authorUserId]);
        if (fol.rowCount === 0) {
          sendValidationError(res, "Your collab partner needs to follow you for a Followers-only Spark.");
          return;
        }
      }
    }

    if (!(await guardReshareSource(res, authorUserId, input.resharedFromContentType, input.resharedFromContentId))) return;

    const spark = await createSpark(authorUserId, input);
    logInfo("Spark created", { sparkId: spark.id, authorUserId, isCollab: spark.collabStatus !== null });
    logAudit("spark_created", { sparkId: spark.id, actorUserId: authorUserId }, true);
    contentRequestsTotal.inc({ contentType: "spark", action: "create", outcome: "success" });

    // Engagement stats: a Spark is content creation too — same
    // 'post_content' reason/mission as a Pulse post (see this file's own
    // POST /vibes handler below for why Vibes get the separate
    // 'share_a_vibe' reason instead).
    await awardPulseScore(authorUserId, "post_content");

    // Phase 3 (Reshare), mechanism #2 — notify the ORIGINAL content's
    // author that their content was reshared as a new Spark. This is the
    // real-backend replacement for a currently-missing notification (Spark
    // reshare notifies nobody today) — see the prior scoping session's own
    // framing. Skip-self via createNotification's existing
    // recipientUserId===actorUserId guard (reposting/resharing your own
    // content fires nothing).
    if (spark.resharedFromContentType && spark.resharedFromContentId) {
      const originalAuthorUserId = await resolveContentAuthor(spark.resharedFromContentType, spark.resharedFromContentId);
      if (originalAuthorUserId) {
        await createNotification({
          recipientUserId: originalAuthorUserId,
          actorUserId: authorUserId,
          type: "spark_reshare",
          contentType: spark.resharedFromContentType,
          contentId: spark.resharedFromContentId,
          metadata: { newSparkId: spark.id },
        });
      }
    }

    res.status(201).json({ success: true, spark });
  })().catch(next);
});

contentRouter.get("/sparks", requireJwtAuth, (req: Request, res: Response, next: NextFunction) => {
  const queryParsed = listSparksQuerySchema.safeParse(req.query);
  if (!queryParsed.success) {
    sendValidationError(res, "Invalid limit/offset/mood");
    return;
  }
  const callerUserId = req.authUser!.userId;

  (async () => {
    const allowed = await readLimiter.consume(callerUserId, READ_RATE_LIMIT);
    if (!allowed) {
      logWarn("Sparks list rate limited", { callerUserId });
      rateLimited(res, "spark", "list");
      return;
    }

    if (await checkSingleAuthorPrivateLock(queryParsed.data.authorIds, callerUserId)) {
      contentRequestsTotal.inc({ contentType: "spark", action: "list", outcome: "success" });
      res.status(200).json({ success: true, sparks: [], isPrivateAndLocked: true });
      return;
    }

    const sparks = await listSparks(queryParsed.data, callerUserId);
    const sparksWithAd = await withPossibleAdInjection(sparks, queryParsed.data, callerUserId, "spark_stories");
    contentRequestsTotal.inc({ contentType: "spark", action: "list", outcome: "success" });
    res.status(200).json({ success: true, sparks: sparksWithAd, isPrivateAndLocked: false });
  })().catch(next);
});

// Identity fix — your own expired Sparks (the Archive). Must stay above /sparks/:id.
contentRouter.get("/sparks/archived", requireJwtAuth, (req: Request, res: Response, next: NextFunction) => {
  const callerUserId = req.authUser!.userId;
  (async () => {
    const allowed = await readLimiter.consume(callerUserId, READ_RATE_LIMIT);
    if (!allowed) {
      rateLimited(res, "spark", "list");
      return;
    }
    const sparks = await listArchivedSparks(callerUserId);
    res.status(200).json({ success: true, sparks });
  })().catch(next);
});

contentRouter.get("/sparks/:id", requireJwtAuth, (req: Request, res: Response, next: NextFunction) => {
  const paramsParsed = contentIdParamSchema.safeParse(req.params);
  if (!paramsParsed.success) {
    sendValidationError(res, "Invalid id");
    return;
  }
  const callerUserId = req.authUser!.userId;

  (async () => {
    const allowed = await readLimiter.consume(callerUserId, READ_RATE_LIMIT);
    if (!allowed) {
      logWarn("Spark get rate limited", { id: paramsParsed.data.id, callerUserId });
      rateLimited(res, "spark", "get");
      return;
    }

    const result = await getSpark(paramsParsed.data.id, callerUserId);
    if (result.outcome === "not_found") {
      contentRequestsTotal.inc({ contentType: "spark", action: "get", outcome: "not_found" });
      res.status(404).json({ success: false, error: "Spark not found or has expired." });
      return;
    }
    contentRequestsTotal.inc({ contentType: "spark", action: "get", outcome: "success" });
    res.status(200).json({ success: true, spark: result.spark });
  })().catch(next);
});

contentRouter.delete("/sparks/:id", requireJwtAuth, (req: Request, res: Response, next: NextFunction) => {
  const paramsParsed = contentIdParamSchema.safeParse(req.params);
  if (!paramsParsed.success) {
    sendValidationError(res, "Invalid id");
    return;
  }
  const requesterId = req.authUser!.userId;

  (async () => {
    const allowed = await writeLimiter.consume(requesterId, WRITE_RATE_LIMIT);
    if (!allowed) {
      logWarn("Spark delete rate limited", { id: paramsParsed.data.id, requesterId });
      rateLimited(res, "spark", "delete");
      return;
    }

    const result = await deleteSpark(paramsParsed.data.id, requesterId);
    switch (result.outcome) {
      case "not_found":
        contentRequestsTotal.inc({ contentType: "spark", action: "delete", outcome: "not_found" });
        res.status(404).json({ success: false, error: "Spark not found." });
        return;
      case "forbidden":
        logWarn("Rejected spark delete: requester is not the author", { id: paramsParsed.data.id, requesterId });
        contentRequestsTotal.inc({ contentType: "spark", action: "delete", outcome: "forbidden" });
        res.status(403).json({ success: false, error: "Only the spark's author can delete it." });
        return;
      case "deleted":
        logInfo("Spark deleted", { id: paramsParsed.data.id, requesterId });
        logAudit("spark_deleted", { sparkId: paramsParsed.data.id, actorUserId: requesterId }, true);
        contentRequestsTotal.inc({ contentType: "spark", action: "delete", outcome: "success" });
        res.status(200).json({ success: true });
        return;
    }
  })().catch(next);
});

contentRouter.post("/sparks/:id/collab-respond", requireJwtAuth, (req: Request, res: Response, next: NextFunction) => {
  const paramsParsed = contentIdParamSchema.safeParse(req.params);
  if (!paramsParsed.success) {
    sendValidationError(res, "Invalid id");
    return;
  }
  const bodyParsed = respondToCollabSchema.safeParse(req.body);
  if (!bodyParsed.success) {
    sendValidationError(res, bodyParsed.error.issues[0]?.message ?? "Invalid request body");
    return;
  }
  const responderId = req.authUser!.userId;
  const { accept } = bodyParsed.data;

  (async () => {
    const allowed = await writeLimiter.consume(responderId, WRITE_RATE_LIMIT);
    if (!allowed) {
      logWarn("Spark collab-respond rate limited", { id: paramsParsed.data.id, responderId });
      rateLimited(res, "spark", "collab_respond");
      return;
    }

    const result = await respondToCollab(paramsParsed.data.id, responderId, accept);
    switch (result.outcome) {
      case "not_found":
        contentRequestsTotal.inc({ contentType: "spark", action: "collab_respond", outcome: "not_found" });
        res.status(404).json({ success: false, error: "Spark not found." });
        return;
      case "not_a_collab":
        contentRequestsTotal.inc({ contentType: "spark", action: "collab_respond", outcome: "invalid" });
        res.status(400).json({ success: false, error: "This spark is not a collab invite." });
        return;
      case "forbidden":
        logWarn("Rejected spark collab-respond: responder is not the invited partner", { id: paramsParsed.data.id, responderId });
        contentRequestsTotal.inc({ contentType: "spark", action: "collab_respond", outcome: "forbidden" });
        res.status(403).json({ success: false, error: "Only the invited collab partner can respond to this invite." });
        return;
      case "already_responded":
        contentRequestsTotal.inc({ contentType: "spark", action: "collab_respond", outcome: "invalid" });
        res.status(409).json({ success: false, error: "This collab invite has already been responded to." });
        return;
      case "updated":
        logInfo("Spark collab responded", { id: paramsParsed.data.id, responderId, accept });
        logAudit("spark_collab_responded", { sparkId: paramsParsed.data.id, actorUserId: responderId, accept }, true);
        contentRequestsTotal.inc({ contentType: "spark", action: "collab_respond", outcome: "success" });
        res.status(200).json({ success: true, spark: result.spark });
        return;
    }
  })().catch(next);
});

// -----------------------------------------------------------------------------
// Feature: real views + seen-by — GET /sparks/:id/viewers
// -----------------------------------------------------------------------------

contentRouter.get("/sparks/:id/viewers", requireJwtAuth, (req: Request, res: Response, next: NextFunction) => {
  const paramsParsed = contentIdParamSchema.safeParse(req.params);
  if (!paramsParsed.success) {
    sendValidationError(res, "Invalid id");
    return;
  }
  const queryParsed = listViewersQuerySchema.safeParse(req.query);
  if (!queryParsed.success) {
    sendValidationError(res, "Invalid limit/offset");
    return;
  }
  const requesterId = req.authUser!.userId;

  (async () => {
    const allowed = await readLimiter.consume(requesterId, READ_RATE_LIMIT);
    if (!allowed) {
      logWarn("Spark viewers list rate limited", { id: paramsParsed.data.id, requesterId });
      rateLimited(res, "spark", "list_viewers");
      return;
    }

    // Author-only — "seen by" is private to the content owner. Fetched as
    // the requester's own view (getSpark(id, requesterId)) so the
    // visibility check trivially passes for the true author (see
    // sparksService.ts's appendVisibilityCondition — author_user_id
    // always matches) without a separate, redundant raw-row query.
    const sparkResult = await getSpark(paramsParsed.data.id, requesterId);
    if (sparkResult.outcome === "not_found") {
      contentRequestsTotal.inc({ contentType: "spark", action: "list_viewers", outcome: "not_found" });
      res.status(404).json({ success: false, error: "Spark not found or has expired." });
      return;
    }
    if (sparkResult.spark.authorUserId !== requesterId) {
      logWarn("Rejected spark viewers list: requester is not the author", { id: paramsParsed.data.id, requesterId });
      contentRequestsTotal.inc({ contentType: "spark", action: "list_viewers", outcome: "forbidden" });
      res.status(403).json({ success: false, error: "Only the spark's author can see who's viewed it." });
      return;
    }

    const { viewers, totalCount } = await listViewers("spark", paramsParsed.data.id, queryParsed.data);
    contentRequestsTotal.inc({ contentType: "spark", action: "list_viewers", outcome: "success" });
    res.status(200).json({ success: true, viewers, totalCount });
  })().catch(next);
});

// -----------------------------------------------------------------------------
// Feature: real "Add to Highlights" — POST/DELETE /sparks/:id/highlight,
// GET /users/:userId/highlights
// -----------------------------------------------------------------------------

contentRouter.post("/sparks/:id/highlight", requireJwtAuth, (req: Request, res: Response, next: NextFunction) => {
  const paramsParsed = contentIdParamSchema.safeParse(req.params);
  if (!paramsParsed.success) {
    sendValidationError(res, "Invalid id");
    return;
  }
  const requesterId = req.authUser!.userId;

  (async () => {
    const allowed = await writeLimiter.consume(requesterId, WRITE_RATE_LIMIT);
    if (!allowed) {
      logWarn("Spark highlight rate limited", { id: paramsParsed.data.id, requesterId });
      rateLimited(res, "spark", "highlight");
      return;
    }

    const bodyParsed = addHighlightBodySchema.safeParse(req.body ?? {});
    if (!bodyParsed.success) {
      sendValidationError(res, bodyParsed.error.issues[0]?.message ?? "Invalid request body");
      return;
    }
    const result = await addHighlight(paramsParsed.data.id, requesterId, bodyParsed.data);
    switch (result.outcome) {
      case "not_found":
        contentRequestsTotal.inc({ contentType: "spark", action: "highlight", outcome: "not_found" });
        res.status(404).json({ success: false, error: "Spark not found." });
        return;
      case "forbidden":
        logWarn("Rejected spark highlight: requester is not the author", { id: paramsParsed.data.id, requesterId });
        contentRequestsTotal.inc({ contentType: "spark", action: "highlight", outcome: "forbidden" });
        res.status(403).json({ success: false, error: "Only the spark's author can highlight it." });
        return;
      case "too_many":
        res.status(400).json({ success: false, error: "too_many", message: "You can keep up to 100 Sparks in Highlights. Remove one to add another." });
        return;
      case "too_many_collections":
        res.status(400).json({ success: false, error: "too_many_collections", message: "You can have up to 20 Highlight collections. Add this to an existing one." });
        return;
      case "added":
        logInfo("Spark highlighted", { id: paramsParsed.data.id, requesterId, isNew: result.isNew });
        logAudit("spark_highlighted", { sparkId: paramsParsed.data.id, actorUserId: requesterId, isNew: result.isNew }, true);
        contentRequestsTotal.inc({ contentType: "spark", action: "highlight", outcome: "success" });
        res.status(200).json({ success: true, isNew: result.isNew });
        return;
    }
  })().catch(next);
});

contentRouter.delete("/sparks/:id/highlight", requireJwtAuth, (req: Request, res: Response, next: NextFunction) => {
  const paramsParsed = contentIdParamSchema.safeParse(req.params);
  if (!paramsParsed.success) {
    sendValidationError(res, "Invalid id");
    return;
  }
  const requesterId = req.authUser!.userId;

  (async () => {
    const allowed = await writeLimiter.consume(requesterId, WRITE_RATE_LIMIT);
    if (!allowed) {
      logWarn("Spark unhighlight rate limited", { id: paramsParsed.data.id, requesterId });
      rateLimited(res, "spark", "unhighlight");
      return;
    }

    const result = await removeHighlight(paramsParsed.data.id, requesterId);
    switch (result.outcome) {
      case "not_found":
        contentRequestsTotal.inc({ contentType: "spark", action: "unhighlight", outcome: "not_found" });
        res.status(404).json({ success: false, error: "Spark not found." });
        return;
      case "forbidden":
        logWarn("Rejected spark unhighlight: requester is not the author", { id: paramsParsed.data.id, requesterId });
        contentRequestsTotal.inc({ contentType: "spark", action: "unhighlight", outcome: "forbidden" });
        res.status(403).json({ success: false, error: "Only the spark's author can unhighlight it." });
        return;
      case "removed":
        logInfo("Spark unhighlighted", { id: paramsParsed.data.id, requesterId });
        logAudit("spark_unhighlighted", { sparkId: paramsParsed.data.id, actorUserId: requesterId }, true);
        contentRequestsTotal.inc({ contentType: "spark", action: "unhighlight", outcome: "success" });
        res.status(200).json({ success: true });
        return;
    }
  })().catch(next);
});

// Rename / delete one of YOUR Highlight collections.
contentRouter.patch("/highlight-collections/:collectionId", requireJwtAuth, (req: Request, res: Response, next: NextFunction) => {
  const p = highlightCollectionParamSchema.safeParse(req.params);
  const b = updateHighlightCollectionSchema.safeParse(req.body ?? {});
  if (!p.success || !b.success) {
    sendValidationError(res, (!p.success ? p.error : b.error!).issues[0]?.message ?? "Invalid request");
    return;
  }
  const userId = req.authUser!.userId;
  (async () => {
    if (!(await writeLimiter.consume(userId, WRITE_RATE_LIMIT))) {
      rateLimited(res, "spark", "highlight");
      return;
    }
    const n = await updateHighlightCollection(userId, p.data.collectionId, b.data);
    if (n === 0) {
      res.status(404).json({ success: false, error: "Highlight not found." });
      return;
    }
    res.status(200).json({ success: true });
  })().catch(next);
});

contentRouter.delete("/highlight-collections/:collectionId", requireJwtAuth, (req: Request, res: Response, next: NextFunction) => {
  const p = highlightCollectionParamSchema.safeParse(req.params);
  if (!p.success) {
    sendValidationError(res, p.error.issues[0]?.message ?? "Invalid collection id");
    return;
  }
  const userId = req.authUser!.userId;
  (async () => {
    if (!(await writeLimiter.consume(userId, WRITE_RATE_LIMIT))) {
      rateLimited(res, "spark", "unhighlight");
      return;
    }
    const n = await deleteHighlightCollection(userId, p.data.collectionId);
    if (n === 0) {
      res.status(404).json({ success: false, error: "Highlight not found." });
      return;
    }
    res.status(200).json({ success: true });
  })().catch(next);
});

contentRouter.get("/users/:userId/highlights", requireJwtAuth, (req: Request, res: Response, next: NextFunction) => {
  const paramsParsed = userIdParamSchema.safeParse(req.params);
  if (!paramsParsed.success) {
    sendValidationError(res, "Invalid userId");
    return;
  }
  const { userId: targetUserId } = paramsParsed.data;
  const viewerUserId = req.authUser!.userId;

  (async () => {
    const allowed = await readLimiter.consume(viewerUserId, READ_RATE_LIMIT);
    if (!allowed) {
      logWarn("User highlights list rate limited", { targetUserId, viewerUserId });
      rateLimited(res, "spark", "list_highlights");
      return;
    }

    // Private Account gating — same layering as checkSingleAuthorPrivateLock
    // above for GET /sparks?authorIds=<one id>: this function only checks
    // whether the caller may see the target's content AT ALL; the
    // per-spark visibility rules (Part 2) are separately enforced inside
    // listHighlights itself.
    if (await isPrivateAndLockedForViewer(targetUserId, viewerUserId)) {
      contentRequestsTotal.inc({ contentType: "spark", action: "list_highlights", outcome: "success" });
      res.status(200).json({ success: true, highlights: [], isPrivateAndLocked: true });
      return;
    }

    const highlights = await listHighlights(targetUserId, viewerUserId);
    contentRequestsTotal.inc({ contentType: "spark", action: "list_highlights", outcome: "success" });
    res.status(200).json({ success: true, highlights, isPrivateAndLocked: false });
  })().catch(next);
});

// -----------------------------------------------------------------------------
// Vibes
// -----------------------------------------------------------------------------

contentRouter.post("/vibes", requireJwtAuth, (req: Request, res: Response, next: NextFunction) => {
  const bodyParsed = createVibeSchema.safeParse(req.body);
  if (!bodyParsed.success) {
    sendValidationError(res, bodyParsed.error.issues[0]?.message ?? "Invalid request body");
    return;
  }
  const authorUserId = req.authUser!.userId;

  (async () => {
    const allowed = await writeLimiter.consume(authorUserId, WRITE_RATE_LIMIT);
    if (!allowed) {
      logWarn("Vibe creation rate limited", { authorUserId });
      rateLimited(res, "vibe", "create");
      return;
    }

    if (!(await guardReshareSource(res, authorUserId, bodyParsed.data.resharedFromContentType, bodyParsed.data.resharedFromContentId))) return;

    const vibe = await createVibe(authorUserId, bodyParsed.data);
    logInfo("Vibe created", { vibeId: vibe.id, authorUserId });
    logAudit("vibe_created", { vibeId: vibe.id, actorUserId: authorUserId }, true);
    contentRequestsTotal.inc({ contentType: "vibe", action: "create", outcome: "success" });

    // Engagement stats: creating a Vibe IS the real action behind the
    // "Share a Vibe" daily mission (main-app's achievementEngine.ts, m4) —
    // a separate reason/mission from plain 'post_content' (see
    // userStatsService.ts's PULSE_SCORE_POINTS doc comment).
    await awardPulseScore(authorUserId, "share_a_vibe");

    // Phase 3 (Reshare), mechanism #2 — notify the ORIGINAL content's
    // author that their content was reshared as a new Vibe. This is the
    // real-backend replacement for Vibe reshare's currently-local-only
    // client Signal-store notification (the prior scoping session's own
    // "dual-write" finding) — the dual write itself (a second `reposts`
    // pointer row alongside this new Vibe) is deliberately NOT reproduced
    // here, per that session's explicit decision; only the notification
    // side is real now. Skip-self via createNotification's existing guard.
    if (vibe.resharedFromContentType && vibe.resharedFromContentId) {
      const originalAuthorUserId = await resolveContentAuthor(vibe.resharedFromContentType, vibe.resharedFromContentId);
      if (originalAuthorUserId) {
        await createNotification({
          recipientUserId: originalAuthorUserId,
          actorUserId: authorUserId,
          type: "vibe_reshare",
          contentType: vibe.resharedFromContentType,
          contentId: vibe.resharedFromContentId,
          metadata: { newVibeId: vibe.id },
        });
      }
    }

    res.status(201).json({ success: true, vibe });
  })().catch(next);
});

contentRouter.get("/vibes", requireJwtAuth, (req: Request, res: Response, next: NextFunction) => {
  const queryParsed = listContentQuerySchema.safeParse(req.query);
  if (!queryParsed.success) {
    sendValidationError(res, "Invalid limit/offset");
    return;
  }
  const callerUserId = req.authUser!.userId;

  (async () => {
    const allowed = await readLimiter.consume(callerUserId, READ_RATE_LIMIT);
    if (!allowed) {
      logWarn("Vibes list rate limited", { callerUserId });
      rateLimited(res, "vibe", "list");
      return;
    }

    if (await checkSingleAuthorPrivateLock(queryParsed.data.authorIds, callerUserId)) {
      contentRequestsTotal.inc({ contentType: "vibe", action: "list", outcome: "success" });
      res.status(200).json({ success: true, vibes: [], isPrivateAndLocked: true });
      return;
    }

    const vibes = await listVibes(queryParsed.data, callerUserId);
    contentRequestsTotal.inc({ contentType: "vibe", action: "list", outcome: "success" });
    res.status(200).json({ success: true, vibes, isPrivateAndLocked: false });
  })().catch(next);
});

contentRouter.get("/vibes/:id", requireJwtAuth, (req: Request, res: Response, next: NextFunction) => {
  const paramsParsed = contentIdParamSchema.safeParse(req.params);
  if (!paramsParsed.success) {
    sendValidationError(res, "Invalid id");
    return;
  }
  const callerUserId = req.authUser!.userId;

  (async () => {
    const allowed = await readLimiter.consume(callerUserId, READ_RATE_LIMIT);
    if (!allowed) {
      logWarn("Vibe get rate limited", { id: paramsParsed.data.id, callerUserId });
      rateLimited(res, "vibe", "get");
      return;
    }

    const result = await getVibe(paramsParsed.data.id, callerUserId);
    if (result.outcome === "not_found") {
      contentRequestsTotal.inc({ contentType: "vibe", action: "get", outcome: "not_found" });
      res.status(404).json({ success: false, error: "Vibe not found." });
      return;
    }
    contentRequestsTotal.inc({ contentType: "vibe", action: "get", outcome: "success" });
    res.status(200).json({ success: true, vibe: result.vibe });
  })().catch(next);
});

contentRouter.delete("/vibes/:id", requireJwtAuth, (req: Request, res: Response, next: NextFunction) => {
  const paramsParsed = contentIdParamSchema.safeParse(req.params);
  if (!paramsParsed.success) {
    sendValidationError(res, "Invalid id");
    return;
  }
  const requesterId = req.authUser!.userId;

  (async () => {
    const allowed = await writeLimiter.consume(requesterId, WRITE_RATE_LIMIT);
    if (!allowed) {
      logWarn("Vibe delete rate limited", { id: paramsParsed.data.id, requesterId });
      rateLimited(res, "vibe", "delete");
      return;
    }

    const result = await deleteVibe(paramsParsed.data.id, requesterId);
    switch (result.outcome) {
      case "not_found":
        contentRequestsTotal.inc({ contentType: "vibe", action: "delete", outcome: "not_found" });
        res.status(404).json({ success: false, error: "Vibe not found." });
        return;
      case "forbidden":
        logWarn("Rejected vibe delete: requester is not the author", { id: paramsParsed.data.id, requesterId });
        contentRequestsTotal.inc({ contentType: "vibe", action: "delete", outcome: "forbidden" });
        res.status(403).json({ success: false, error: "Only the vibe's author can delete it." });
        return;
      case "deleted":
        logInfo("Vibe deleted", { id: paramsParsed.data.id, requesterId });
        logAudit("vibe_deleted", { vibeId: paramsParsed.data.id, actorUserId: requesterId }, true);
        contentRequestsTotal.inc({ contentType: "vibe", action: "delete", outcome: "success" });
        res.status(200).json({ success: true });
        return;
    }
  })().catch(next);
});

export { contentRouter };
