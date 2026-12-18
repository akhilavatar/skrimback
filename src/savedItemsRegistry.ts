// -----------------------------------------------------------------------------
// src/savedItemsRegistry.ts
//
// Real Bookmarks/Saved backend. Today, main-app's `savedStore.ts`
// (separate repo, src/store/savedStore.ts) already calls
// `GET /skrimchat-saved-items` and `POST /skrimchat-saved-items/{save,
// unsave}` first, falling back to localStorage only on failure — same
// "already tries a real endpoint first" posture Phase 0b's
// `getPostsFromApi()`/etc. were in before that phase built their backend
// — no such route existed anywhere before this file.
//
// Route/method shapes below were read directly from `savedStore.ts`
// (not guessed) before writing this file, since they deviate from this
// repo's usual REST conventions in two ways: `POST /skrimchat-saved-items
// /unsave` (not `DELETE /skrimchat-saved-items/:contentId`), and the
// client's plain-JSON `apiClient` reads response fields straight off the
// TOP LEVEL of the body (`res.savedPosts`/`res.savedFullPosts`/
// `res.repostedPosts`), not nested under a `{success, data: {...}}`
// envelope the way most other routes in this repo are consumed — so
// GET's response below carries both: a `success` field for consistency
// with every other route in this repo, AND the three fields
// `savedStore.ts` actually reads at the top level.
//
// Routes (both requireJwtAuth — accessToken-only, same single checkpoint
// every other authenticated route in this repo uses):
//   GET  /skrimchat-saved-items         — {success, savedPosts: string[],
//     savedFullPosts: object[], repostedPosts: string[]}. savedPosts/
//     savedFullPosts come from src/services/savedItemsService.ts (real
//     saved_items pointers, hydrated from pulse_posts/sparks/vibes).
//     repostedPosts reuses the EXISTING Phase 3 reposts backend
//     (src/services/repostsService.ts's listReposts) — no new table for
//     this; it's exactly the same real Reposts feature main-app's own
//     localStorage fallback already conflates into this same store (see
//     savedStore.ts's own fallback code), so a real backend for
//     `repostedPosts` is "the caller's own reposts' original content ids",
//     not a new concept.
//   POST /skrimchat-saved-items/save    — {postId, contentType?, postObj?}.
//     Idempotent. `contentType` is resolved server-side when omitted (see
//     resolveContentType below) — the real client never sends it.
//     `postObj` is accepted but never trusted/stored — see
//     savedItemsService.ts's module doc comment.
//   POST /skrimchat-saved-items/unsave  — {postId}. Idempotent.
// -----------------------------------------------------------------------------

import { Router } from "express";
import type { NextFunction, Request, Response } from "express";
import { config } from "./config.js";
import { requireJwtAuth } from "./middleware/requireJwtAuth.js";
import { TokenBucketRateLimiter } from "./ratelimit/tokenBucket.js";
import { logInfo, logWarn, logAudit } from "./logger.js";
import { sendValidationError } from "./utils/httpResponse.js";
import { moveSavedItemSchema, saveItemSchema, unsaveItemSchema } from "./validators/savedItemSchemas.js";
import { listSavedItems, moveSavedItem, saveItem, unsaveItem } from "./services/savedItemsService.js";
import { listReposts } from "./services/repostsService.js";
import { resolveVisibleContentAuthor } from "./services/contentAccessService.js";
import { savedItemsRequestsTotal } from "./metrics/definitions.js";
import type { ReshareContentType } from "./types/repost.types.js";

const readLimiter = new TokenBucketRateLimiter("http-saved-items-read");
const writeLimiter = new TokenBucketRateLimiter("http-saved-items-write");
const READ_RATE_LIMIT = config.savedItemsRateLimits.read;
const WRITE_RATE_LIMIT = config.savedItemsRateLimits.write;

/**
 * A repost's `originalContentId` is what `savedStore.ts`'s own localStorage
 * fallback maps a repost row down to (`reposts.map(r => r.originalPost?.id
 * || r.id)`) — this mirrors that exactly against the real reposts table.
 * `{limit: 50}` matches repostsService.ts's own MAX_LIST_LIMIT — this list
 * only needs to answer "is this specific post id one I've reposted"
 * client-side, not serve as a paginated feed of its own (that's
 * GET /reposts/me's job).
 */
const REPOSTED_POSTS_FETCH_LIMIT = 50;

const savedItemsRouter = Router();

function rateLimited(res: Response, action: "list" | "save" | "unsave"): void {
  savedItemsRequestsTotal.inc({ action, outcome: "rate_limited" });
  res.status(429).json({ success: false, error: "Too many requests. Try again later." });
}

/**
 * Resolves a postId's real content type, validating it actually exists.
 * When `hint` is provided (a client-supplied `contentType`), only that
 * one table is checked. When absent (the real client's actual call
 * shape — see this file's module doc comment), all three content tables
 * are probed in turn — same resolveContentAuthor-style polymorphic
 * lookup contentRegistry.ts/repostsRegistry.ts already use elsewhere in
 * this repo, extended here to return the resolved type itself rather
 * than just the author. Returns null if nothing matches.
 */
async function resolveContentType(contentId: string, viewerUserId: string, hint?: ReshareContentType): Promise<ReshareContentType | null> {
  if (hint) {
    const exists = await contentExistsForType(hint, contentId, viewerUserId);
    return exists ? hint : null;
  }
  if (await contentExistsForType("pulse_post", contentId, viewerUserId)) return "pulse_post";
  if (await contentExistsForType("spark", contentId, viewerUserId)) return "spark";
  if (await contentExistsForType("vibe", contentId, viewerUserId)) return "vibe";
  return null;
}

// Medium round 4 (PUL-B20): only content this person may see can be saved
// (not sealed, not scheduled, no block either way, not a private account
// they don't follow).
async function contentExistsForType(contentType: ReshareContentType, contentId: string, viewerUserId: string): Promise<boolean> {
  return (await resolveVisibleContentAuthor(contentType, contentId, viewerUserId)) !== null;
}

// -----------------------------------------------------------------------------
// GET /skrimchat-saved-items
// -----------------------------------------------------------------------------

savedItemsRouter.get("/skrimchat-saved-items", requireJwtAuth, (req: Request, res: Response, next: NextFunction) => {
  const callerUserId = req.authUser!.userId;

  (async () => {
    const allowed = await readLimiter.consume(callerUserId, READ_RATE_LIMIT);
    if (!allowed) {
      logWarn("Saved items list rate limited", { callerUserId });
      rateLimited(res, "list");
      return;
    }

    const [{ savedPosts, savedFullPosts, collections }, reposts] = await Promise.all([
      listSavedItems(callerUserId),
      listReposts(callerUserId, { limit: REPOSTED_POSTS_FETCH_LIMIT }),
    ]);
    const repostedPosts = reposts.map((r) => r.originalContentId);

    savedItemsRequestsTotal.inc({ action: "list", outcome: "success" });
    res.status(200).json({ success: true, savedPosts, savedFullPosts, repostedPosts, collections });
  })().catch(next);
});

// -----------------------------------------------------------------------------
// POST /skrimchat-saved-items/save
// -----------------------------------------------------------------------------

savedItemsRouter.post("/skrimchat-saved-items/save", requireJwtAuth, (req: Request, res: Response, next: NextFunction) => {
  const bodyParsed = saveItemSchema.safeParse(req.body);
  if (!bodyParsed.success) {
    sendValidationError(res, bodyParsed.error.issues[0]?.message ?? "Invalid request body");
    return;
  }
  const { postId, contentType: contentTypeHint, collection } = bodyParsed.data;
  const callerUserId = req.authUser!.userId;

  (async () => {
    const allowed = await writeLimiter.consume(callerUserId, WRITE_RATE_LIMIT);
    if (!allowed) {
      logWarn("Saved item create rate limited", { postId, callerUserId });
      rateLimited(res, "save");
      return;
    }

    const contentType = await resolveContentType(postId, callerUserId, contentTypeHint);
    if (!contentType) {
      savedItemsRequestsTotal.inc({ action: "save", outcome: "not_found" });
      res.status(404).json({ success: false, error: "Content not found." });
      return;
    }

    const result = await saveItem(callerUserId, contentType, postId, collection);
    if (result.isNew) {
      logInfo("Item saved", { postId, contentType, callerUserId });
      logAudit("saved_item_created", { postId, contentType, actorUserId: callerUserId }, true);
    }
    savedItemsRequestsTotal.inc({ action: "save", outcome: "success" });
    res.status(200).json({ success: true, saved: true, isNew: result.isNew });
  })().catch(next);
});

// -----------------------------------------------------------------------------
// POST /skrimchat-saved-items/unsave
// -----------------------------------------------------------------------------

savedItemsRouter.post("/skrimchat-saved-items/unsave", requireJwtAuth, (req: Request, res: Response, next: NextFunction) => {
  const bodyParsed = unsaveItemSchema.safeParse(req.body);
  if (!bodyParsed.success) {
    sendValidationError(res, bodyParsed.error.issues[0]?.message ?? "Invalid request body");
    return;
  }
  const { postId } = bodyParsed.data;
  const callerUserId = req.authUser!.userId;

  (async () => {
    const allowed = await writeLimiter.consume(callerUserId, WRITE_RATE_LIMIT);
    if (!allowed) {
      logWarn("Saved item delete rate limited", { postId, callerUserId });
      rateLimited(res, "unsave");
      return;
    }

    await unsaveItem(callerUserId, postId);
    logInfo("Item unsaved", { postId, callerUserId });
    logAudit("saved_item_removed", { postId, actorUserId: callerUserId }, true);
    savedItemsRequestsTotal.inc({ action: "unsave", outcome: "success" });
    res.status(200).json({ success: true, saved: false });
  })().catch(next);
});

// -----------------------------------------------------------------------------
// POST /skrimchat-saved-items/move — Improvements round 6 (PUL-P-I08)
// -----------------------------------------------------------------------------

savedItemsRouter.post("/skrimchat-saved-items/move", requireJwtAuth, (req: Request, res: Response, next: NextFunction) => {
  const bodyParsed = moveSavedItemSchema.safeParse(req.body);
  if (!bodyParsed.success) {
    sendValidationError(res, bodyParsed.error.issues[0]?.message ?? "Invalid request body");
    return;
  }
  const { postId, collection } = bodyParsed.data;
  const callerUserId = req.authUser!.userId;

  (async () => {
    if (!(await writeLimiter.consume(callerUserId, WRITE_RATE_LIMIT))) {
      rateLimited(res, "save");
      return;
    }
    const moved = await moveSavedItem(callerUserId, postId, collection);
    if (!moved) {
      res.status(404).json({ success: false, error: "That isn't saved." });
      return;
    }
    res.status(200).json({ success: true, collection: collection || null });
  })().catch(next);
});

export { savedItemsRouter };
