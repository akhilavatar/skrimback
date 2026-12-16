// -----------------------------------------------------------------------------
// src/repostsRegistry.ts
//
// Phase 3 — Reshare, mechanism #1: REPOST (pure pointer). Real backend for
// resharing a Pulse post or Vibe within its own feed — never becomes its
// own content row; every reaction/comment on a repost resolves to the
// ORIGINAL content's real reactions/comments (unaffected by this router,
// which carries no reaction/comment relationship of its own). See
// src/services/repostsService.ts's module doc comment for the schema/
// hydration design (including why GET /reposts/me returns bare pointer
// rows, not server-side-hydrated content), and migration
// 1733800000000_reposts.cjs's doc comment for the schema itself.
//
// Mechanism #2 (resharing AS a new Spark/Vibe — real content duplication)
// is NOT this router — see src/contentRegistry.ts's POST /sparks / POST
// /vibes (the `resharedFromContentType`/`resharedFromContentId` fields),
// which now also fire a `spark_reshare`/`vibe_reshare` notification.
//
// Routes (all requireJwtAuth — accessToken-only, same single checkpoint
// every other authenticated route in this repo uses):
//   POST   /reposts       — body: {originalContentType, originalContentId,
//     quoteText?}. Creates a repost pointer. 404 if the original content
//     doesn't exist; 409 on the unique-constraint conflict (already
//     reposted this content — matches main-app's existing client-side
//     dedupe check, now a real DB guarantee). On success, fires a
//     notification to the ORIGINAL content's author — `quote_repost` if
//     `quoteText` was provided, `repost` otherwise — skipped entirely if
//     the reposter is the original author (createNotification's existing
//     recipientUserId===actorUserId guard).
//   GET    /reposts/me    — paginated list of the CALLER's own reposts,
//     newest-first. Scoped to the caller only (no cross-user browsing) —
//     same "self-only list" posture as GET /notifications, and simpler
//     than a `?userId=` query param that would need its own
//     visibility-policy decision this task never asked for.
//   DELETE /reposts/:id   — reposter-only (403 otherwise).
//
// `originalContentType` is validated against the 3 known literal values
// (400 on anything else), same as reactionsRegistry.ts/commentsRegistry.ts/
// contentRegistry.ts.
// -----------------------------------------------------------------------------

import { Router } from "express";
import type { NextFunction, Request, Response } from "express";
import { config } from "./config.js";
import { requireJwtAuth } from "./middleware/requireJwtAuth.js";
import { TokenBucketRateLimiter } from "./ratelimit/tokenBucket.js";
import { logInfo, logWarn, logAudit } from "./logger.js";
import { sendValidationError } from "./utils/httpResponse.js";
import { createRepostSchema, listRepostsQuerySchema, repostIdParamSchema } from "./validators/repostSchemas.js";
import { createRepost, listReposts, deleteRepost, listFeedReposts, deleteMyRepostsOf } from "./services/repostsService.js";
import { HIDEABLE_TYPES, hideItem, unhideItem, listHiddenIds, type HideableType } from "./services/hiddenItemsService.js";
import { RESHARE_CONTENT_TYPES, type ReshareContentType } from "./types/repost.types.js";
import { getPulsePost } from "./services/pulsePostsService.js";
import { areBlockedEitherDirection, getContentFeedExclusionIds } from "./services/privacyService.js";
import { getSpark } from "./services/sparksService.js";
import { getVibe } from "./services/vibesService.js";
import { createNotification } from "./services/notificationsService.js";
import { repostsRequestsTotal } from "./metrics/definitions.js";

const createLimiter = new TokenBucketRateLimiter("http-reposts-create");
const interactLimiter = new TokenBucketRateLimiter("http-reposts-interact");
const CREATE_RATE_LIMIT = config.repostRateLimits.create;
const INTERACT_RATE_LIMIT = config.repostRateLimits.interact;

const repostsRouter = Router();

function rateLimited(res: Response, action: "create" | "list" | "delete"): void {
  repostsRequestsTotal.inc({ action, outcome: "rate_limited" });
  res.status(429).json({ success: false, error: "Too many requests. Try again later." });
}

/**
 * Resolves a content item's real author_user_id for (contentType,
 * contentId), or null if it doesn't exist. Duplicated from
 * commentsRegistry.ts's/reactionsRegistry.ts's own private
 * resolveContentAuthor rather than shared — same "no shared coupling
 * beyond what's needed" posture those files' own doc comments establish.
 */
async function resolveContentAuthor(contentType: ReshareContentType, contentId: string, viewerUserId: string): Promise<string | null> {
  // Fix round 1 (PUL-B19): look the item up AS the reposter, so content
  // they can't see (blocked either way, private and not followed,
  // scheduled, a Spark not shared with them) is "not found" and can't be
  // reposted, and its author is never notified by someone they blocked.
  switch (contentType) {
    case "pulse_post": {
      const result = await getPulsePost(contentId, viewerUserId);
      return result.outcome === "found" ? result.post.authorUserId : null;
    }
    case "spark": {
      const result = await getSpark(contentId, viewerUserId);
      return result.outcome === "found" ? result.spark.authorUserId : null;
    }
    case "vibe": {
      const result = await getVibe(contentId, viewerUserId);
      return result.outcome === "found" ? result.vibe.authorUserId : null;
    }
  }
}

repostsRouter.post("/reposts", requireJwtAuth, (req: Request, res: Response, next: NextFunction) => {
  const bodyParsed = createRepostSchema.safeParse(req.body);
  if (!bodyParsed.success) {
    sendValidationError(res, bodyParsed.error.issues[0]?.message ?? "Invalid request body");
    return;
  }
  const { originalContentType, originalContentId, quoteText } = bodyParsed.data;
  const reposterUserId = req.authUser!.userId;

  (async () => {
    const allowed = await createLimiter.consume(reposterUserId, CREATE_RATE_LIMIT);
    if (!allowed) {
      logWarn("Repost creation rate limited", { originalContentType, originalContentId, reposterUserId });
      rateLimited(res, "create");
      return;
    }

    const originalAuthorUserId = await resolveContentAuthor(originalContentType, originalContentId, reposterUserId);
    if (originalAuthorUserId === null) {
      repostsRequestsTotal.inc({ action: "create", outcome: "not_found" });
      res.status(404).json({ success: false, error: "Content not found." });
      return;
    }

    const result = await createRepost(reposterUserId, originalContentType, originalContentId, quoteText);
    if (result.outcome === "conflict") {
      repostsRequestsTotal.inc({ action: "create", outcome: "conflict" });
      res.status(409).json({ success: false, error: "You've already reposted this." });
      return;
    }

    await createNotification({
      recipientUserId: originalAuthorUserId,
      actorUserId: reposterUserId,
      type: quoteText ? "quote_repost" : "repost",
      contentType: originalContentType,
      contentId: originalContentId,
      metadata: quoteText ? { quoteText } : {},
    });

    logInfo("Repost created", { repostId: result.repost.id, originalContentType, originalContentId, reposterUserId });
    logAudit("repost_created", { repostId: result.repost.id, contentType: originalContentType, contentId: originalContentId, actorUserId: reposterUserId }, true);
    repostsRequestsTotal.inc({ action: "create", outcome: "success" });
    res.status(201).json({ success: true, repost: result.repost });
  })().catch(next);
});

repostsRouter.get("/reposts/me", requireJwtAuth, (req: Request, res: Response, next: NextFunction) => {
  const queryParsed = listRepostsQuerySchema.safeParse(req.query);
  if (!queryParsed.success) {
    sendValidationError(res, "Invalid limit/offset");
    return;
  }
  const reposterUserId = req.authUser!.userId;

  (async () => {
    const allowed = await interactLimiter.consume(reposterUserId, INTERACT_RATE_LIMIT);
    if (!allowed) {
      logWarn("Repost list rate limited", { reposterUserId });
      rateLimited(res, "list");
      return;
    }

    const reposts = await listReposts(reposterUserId, queryParsed.data);
    repostsRequestsTotal.inc({ action: "list", outcome: "success" });
    res.status(200).json({ success: true, reposts });
  })().catch(next);
});

/**
 * GET /reposts/feed — Pulse-post reposts (plain + quote) by you and the
 * people you follow, each with the original post as the caller may see it
 * (sealed Time Capsules stay sealed; unavailable originals are left out).
 * This is what makes a repost actually reach your followers' feeds.
 */
repostsRouter.get("/reposts/feed", requireJwtAuth, (req: Request, res: Response, next: NextFunction) => {
  const queryParsed = listRepostsQuerySchema.safeParse(req.query);
  if (!queryParsed.success) {
    sendValidationError(res, "Invalid limit/offset");
    return;
  }
  const callerUserId = req.authUser!.userId;
  (async () => {
    if (!(await interactLimiter.consume(callerUserId, INTERACT_RATE_LIMIT))) {
      rateLimited(res, "list");
      return;
    }
    // ?type=vibe → Vibe reshares (Vibes feed); default Pulse-post reposts.
    const type = req.query.type === "vibe" ? "vibe" : "pulse_post";
    const reposts = await listFeedReposts(callerUserId, { ...queryParsed.data, type });
    // Same rule as the main feed: nothing from people you've muted or
    // blocked (or who blocked you) — not even via someone else's repost.
    const hidden = new Set(await getContentFeedExclusionIds(callerUserId, { includeMuted: true }));
    const items: Array<Record<string, unknown>> = [];
    for (const repost of reposts) {
      if (hidden.has(repost.reposterUserId)) continue;
      if (type === "vibe") {
        const v = await getVibe(repost.originalContentId, callerUserId);
        if (v.outcome !== "found") continue;
        if (hidden.has(v.vibe.authorUserId) || (await areBlockedEitherDirection(callerUserId, v.vibe.authorUserId))) continue;
        items.push({ repost, vibe: v.vibe });
        continue;
      }
      const found = await getPulsePost(repost.originalContentId, callerUserId);
      if (found.outcome !== "found") continue;
      if (hidden.has(found.post.authorUserId) || (await areBlockedEitherDirection(callerUserId, found.post.authorUserId))) continue;
      items.push({ repost, post: found.post });
    }
    repostsRequestsTotal.inc({ action: "list", outcome: "success" });
    res.status(200).json({ success: true, items });
  })().catch(next);
});

// Low round 6 (VIB-B04): DELETE /reposts/of/:contentType/:contentId undoes my
// plain reshare of that item (quote reposts stay; they have their own words).
repostsRouter.delete("/reposts/of/:contentType/:contentId", requireJwtAuth, (req: Request, res: Response, next: NextFunction) => {
  const type = String(req.params.contentType);
  const contentId = String(req.params.contentId);
  if (!(RESHARE_CONTENT_TYPES as readonly string[]).includes(type) || !/^[A-Za-z0-9_-]{1,128}$/.test(contentId)) {
    sendValidationError(res, "Invalid content");
    return;
  }
  const requesterId = req.authUser!.userId;
  (async () => {
    if (!(await interactLimiter.consume(requesterId, INTERACT_RATE_LIMIT))) {
      rateLimited(res, "delete");
      return;
    }
    const removed = await deleteMyRepostsOf(requesterId, type as ReshareContentType, contentId);
    if (removed > 0) logAudit("repost_deleted", { contentType: type, contentId, actorUserId: requesterId, removed }, true);
    repostsRequestsTotal.inc({ action: "delete", outcome: removed ? "success" : "not_found" });
    res.status(200).json({ success: true, removed });
  })().catch(next);
});

// Low round 6 (PUL-B31): "Hide this post" per account.
//   GET    /hidden-items?type=pulse_post|vibe — ids I hid
//   POST   /hidden-items { contentType, contentId }
//   DELETE /hidden-items/:contentType/:contentId — undo
function parseHidden(type: unknown, id: unknown): { type: HideableType; id: string } | null {
  const t = String(type ?? "");
  const i = String(id ?? "");
  if (!(HIDEABLE_TYPES as readonly string[]).includes(t) || !/^[A-Za-z0-9_-]{1,128}$/.test(i)) return null;
  return { type: t as HideableType, id: i };
}

repostsRouter.get("/hidden-items", requireJwtAuth, (req: Request, res: Response, next: NextFunction) => {
  const t = String(req.query.type ?? "pulse_post");
  if (!(HIDEABLE_TYPES as readonly string[]).includes(t)) {
    sendValidationError(res, "Invalid type");
    return;
  }
  const requesterId = req.authUser!.userId;
  (async () => {
    const ids = await listHiddenIds(requesterId, t as HideableType);
    res.status(200).json({ success: true, ids });
  })().catch(next);
});

repostsRouter.post("/hidden-items", requireJwtAuth, (req: Request, res: Response, next: NextFunction) => {
  const parsed = parseHidden(req.body?.contentType, req.body?.contentId);
  if (!parsed) {
    sendValidationError(res, "Invalid content");
    return;
  }
  const requesterId = req.authUser!.userId;
  (async () => {
    if (!(await interactLimiter.consume(requesterId, INTERACT_RATE_LIMIT))) {
      rateLimited(res, "create");
      return;
    }
    await hideItem(requesterId, parsed.type, parsed.id);
    logAudit("content_hidden", { contentType: parsed.type, contentId: parsed.id, actorUserId: requesterId }, true);
    res.status(200).json({ success: true });
  })().catch(next);
});

repostsRouter.delete("/hidden-items/:contentType/:contentId", requireJwtAuth, (req: Request, res: Response, next: NextFunction) => {
  const parsed = parseHidden(req.params.contentType, req.params.contentId);
  if (!parsed) {
    sendValidationError(res, "Invalid content");
    return;
  }
  const requesterId = req.authUser!.userId;
  (async () => {
    if (!(await interactLimiter.consume(requesterId, INTERACT_RATE_LIMIT))) {
      rateLimited(res, "delete");
      return;
    }
    const removed = await unhideItem(requesterId, parsed.type, parsed.id);
    if (removed) logAudit("content_unhidden", { contentType: parsed.type, contentId: parsed.id, actorUserId: requesterId }, true);
    res.status(200).json({ success: true, removed });
  })().catch(next);
});

repostsRouter.delete("/reposts/:id", requireJwtAuth, (req: Request, res: Response, next: NextFunction) => {
  const paramsParsed = repostIdParamSchema.safeParse(req.params);
  if (!paramsParsed.success) {
    sendValidationError(res, "Invalid id");
    return;
  }
  const requesterId = req.authUser!.userId;

  (async () => {
    const allowed = await interactLimiter.consume(requesterId, INTERACT_RATE_LIMIT);
    if (!allowed) {
      logWarn("Repost delete rate limited", { id: paramsParsed.data.id, requesterId });
      rateLimited(res, "delete");
      return;
    }

    const result = await deleteRepost(paramsParsed.data.id, requesterId);
    switch (result.outcome) {
      case "not_found":
        repostsRequestsTotal.inc({ action: "delete", outcome: "not_found" });
        res.status(404).json({ success: false, error: "Repost not found." });
        return;
      case "forbidden":
        logWarn("Rejected repost delete: requester is not the reposter", { id: paramsParsed.data.id, requesterId });
        repostsRequestsTotal.inc({ action: "delete", outcome: "forbidden" });
        res.status(403).json({ success: false, error: "Only the reposter can delete this repost." });
        return;
      case "deleted":
        logInfo("Repost deleted", { id: paramsParsed.data.id, requesterId });
        logAudit("repost_deleted", { repostId: paramsParsed.data.id, actorUserId: requesterId }, true);
        repostsRequestsTotal.inc({ action: "delete", outcome: "success" });
        res.status(200).json({ success: true });
        return;
    }
  })().catch(next);
});

export { repostsRouter };
