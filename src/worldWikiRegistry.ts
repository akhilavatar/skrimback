// -----------------------------------------------------------------------------
// src/worldWikiRegistry.ts
//
// Phase 17a — Worlds v1 wiki backend. Real REST routes behind main-app's
// AboutTab (WorldDetailScreen.tsx), which today reads `world.wikiText`
// but has no field anywhere that ever populates it, and no edit UI at
// all — confirmed by the Phase 17 scoping pass before this task started.
// This is a new build, not a fix to an existing wire contract.
//
// Routes (both requireJwtAuth — accessToken-only, same single checkpoint
// every other authenticated route in this repo uses):
//   GET /worlds/:worldId/wiki — membership-gated read (must be a real
//     world_members row, consistent with world_posts' list/get). A world
//     with no wiki content yet returns 200 with empty content, not a 404.
//   PUT /worlds/:worldId/wiki — owner/admin-gated write (excludes
//     moderator — see worldWikiService.ts's module doc comment for why:
//     the only real UI precedent, the "World Guidelines" rules editor on
//     the same AboutTab, gates on exactly this cutoff). Last-write-wins
//     upsert, no merge/conflict logic — see updateWikiPage's doc comment.
// -----------------------------------------------------------------------------

import { Router } from "express";
import type { NextFunction, Request, Response } from "express";
import { config } from "./config.js";
import { requireJwtAuth } from "./middleware/requireJwtAuth.js";
import { TokenBucketRateLimiter } from "./ratelimit/tokenBucket.js";
import { logInfo, logWarn, logAudit } from "./logger.js";
import { sendValidationError } from "./utils/httpResponse.js";
import { worldIdParamSchema, updateWikiSchema } from "./validators/worldWikiSchemas.js";
import { getWikiPage, updateWikiPage } from "./services/worldWikiService.js";
import { worldWikiRequestsTotal } from "./metrics/definitions.js";

const readLimiter = new TokenBucketRateLimiter("http-world-wiki-read");
const writeLimiter = new TokenBucketRateLimiter("http-world-wiki-write");
const READ_RATE_LIMIT = config.worldWikiRateLimits.read;
const WRITE_RATE_LIMIT = config.worldWikiRateLimits.write;

const worldWikiRouter = Router();

function rateLimited(res: Response, action: string): void {
  worldWikiRequestsTotal.inc({ action, outcome: "rate_limited" });
  res.status(429).json({ success: false, error: "Too many requests. Try again later." });
}

worldWikiRouter.get("/worlds/:worldId/wiki", requireJwtAuth, (req: Request, res: Response, next: NextFunction) => {
  const paramsParsed = worldIdParamSchema.safeParse(req.params);
  if (!paramsParsed.success) {
    sendValidationError(res, "Invalid worldId");
    return;
  }
  const { worldId } = paramsParsed.data;
  const callerUserId = req.authUser!.userId;

  (async () => {
    const allowed = await readLimiter.consume(callerUserId, READ_RATE_LIMIT);
    if (!allowed) {
      logWarn("World wiki get rate limited", { worldId, callerUserId });
      rateLimited(res, "get");
      return;
    }

    const result = await getWikiPage(worldId, callerUserId);
    switch (result.outcome) {
      case "world_not_found":
        worldWikiRequestsTotal.inc({ action: "get", outcome: "not_found" });
        res.status(404).json({ success: false, error: `World '${worldId}' not found.` });
        return;
      case "not_a_member":
        worldWikiRequestsTotal.inc({ action: "get", outcome: "forbidden" });
        res.status(403).json({ success: false, error: "You must be a member of this world." });
        return;
      case "found":
        worldWikiRequestsTotal.inc({ action: "get", outcome: "success" });
        res.status(200).json({ success: true, wiki: result.page });
        return;
    }
  })().catch(next);
});

worldWikiRouter.put("/worlds/:worldId/wiki", requireJwtAuth, (req: Request, res: Response, next: NextFunction) => {
  const paramsParsed = worldIdParamSchema.safeParse(req.params);
  if (!paramsParsed.success) {
    sendValidationError(res, "Invalid worldId");
    return;
  }
  const bodyParsed = updateWikiSchema.safeParse(req.body);
  if (!bodyParsed.success) {
    sendValidationError(res, bodyParsed.error.issues[0]?.message ?? "Invalid request body");
    return;
  }
  const { worldId } = paramsParsed.data;
  const { content } = bodyParsed.data;
  const requesterId = req.authUser!.userId;

  (async () => {
    const allowed = await writeLimiter.consume(requesterId, WRITE_RATE_LIMIT);
    if (!allowed) {
      logWarn("World wiki update rate limited", { worldId, requesterId });
      rateLimited(res, "update");
      return;
    }

    const result = await updateWikiPage(worldId, requesterId, content);
    switch (result.outcome) {
      case "world_not_found":
        worldWikiRequestsTotal.inc({ action: "update", outcome: "not_found" });
        res.status(404).json({ success: false, error: `World '${worldId}' not found.` });
        return;
      case "forbidden":
        logWarn("Rejected world wiki update: requester is not owner/admin", { worldId, requesterId });
        worldWikiRequestsTotal.inc({ action: "update", outcome: "forbidden" });
        res.status(403).json({ success: false, error: "Only world owners/admins can edit the wiki." });
        return;
      case "updated":
        logInfo("World wiki updated", { worldId, requesterId });
        logAudit("world_wiki_updated", { worldId, actorUserId: requesterId }, true);
        worldWikiRequestsTotal.inc({ action: "update", outcome: "success" });
        res.status(200).json({ success: true, wiki: result.page });
        return;
    }
  })().catch(next);
});

export { worldWikiRouter };
