// -----------------------------------------------------------------------------
// src/reactionsRegistry.ts
//
// Phase 1 (Reactions) — real reaction backend for Phase 0b's three content
// types (pulse posts, sparks, vibes), replacing the hardcoded
// `reactionCounts: {}` placeholder src/contentRegistry.ts's list/get
// responses returned before this phase. See
// src/services/reactionsService.ts's module doc comment for the data-layer
// design, and migration 1733600000000_content-reactions.cjs's doc comment
// for the schema/model design — confirmed against main-app's
// PulseScreen.tsx `handleReact` before building: a fixed 8-value reaction
// set, one slot per user per content item, toggle/replace (not
// multiple-simultaneous-reactions-per-user).
//
// A separate router file from src/contentRegistry.ts, not folded into
// it — reactions are a cross-content-type resource keyed by
// (contentType, contentId), not a fifth route on any one of the three
// content types.
//
// Routes (both requireJwtAuth — accessToken-only, same single checkpoint
// every other authenticated route in this repo uses):
//   PUT    /reactions/:contentType/:contentId — body: {reactionType}.
//     Sets (or replaces) the caller's own reaction on this content item.
//     On a genuinely new reaction (previous reaction was null or a
//     different type) fires a notification to the content's author via
//     notificationsService.ts's createNotification, which already
//     self-skips when the author IS the reactor (Phase 0a's existing
//     recipientUserId===actorUserId guard — not reimplemented here). A
//     same-value re-tap (already reacted with this exact type) is a
//     no-op: still 200, no duplicate notification.
//   DELETE /reactions/:contentType/:contentId — removes the caller's own
//     reaction (the toggle-off case). Idempotent; no notification.
//
// `contentType` is validated against the 3 known literal values (400 on
// anything else — see reactionSchemas.ts) since, unlike Phase 0a's
// internal-only createNotification calls, this is a URL param a client
// controls directly.
// -----------------------------------------------------------------------------

import { Router } from "express";
import type { NextFunction, Request, Response } from "express";
import { config } from "./config.js";
import { requireJwtAuth } from "./middleware/requireJwtAuth.js";
import { TokenBucketRateLimiter } from "./ratelimit/tokenBucket.js";
import { logInfo, logWarn, logAudit } from "./logger.js";
import { sendValidationError } from "./utils/httpResponse.js";
import { reactionParamsSchema, setReactionSchema } from "./validators/reactionSchemas.js";
import { setReaction, removeReaction, getReactionCounts, listReactors } from "./services/reactionsService.js";
import { areBlockedEitherDirection } from "./services/privacyService.js";
import { getPulsePost } from "./services/pulsePostsService.js";
import { getSpark } from "./services/sparksService.js";
import { getVibe } from "./services/vibesService.js";
import { createNotification, getPreferences, isReactionMilestone } from "./services/notificationsService.js";
import { awardPulseScore } from "./services/userStatsService.js";
import { reactionsRequestsTotal } from "./metrics/definitions.js";
import type { ReactionContentType } from "./types/reaction.types.js";

const writeLimiter = new TokenBucketRateLimiter("http-reactions-write");
const readLimiter = new TokenBucketRateLimiter("http-reactions-read");
const WRITE_RATE_LIMIT = config.reactionRateLimits.write;

const reactionsRouter = Router();

function rateLimited(res: Response, action: "set" | "remove"): void {
  reactionsRequestsTotal.inc({ action, outcome: "rate_limited" });
  res.status(429).json({ success: false, error: "Too many requests. Try again later." });
}

/**
 * Resolves a content item's real author_user_id for (contentType,
 * contentId), or null if it doesn't exist. Dispatches directly to the
 * three Phase 0b services rather than adding a generic lookup to
 * reactionsService.ts — keeps that module polymorphic/content-agnostic
 * (no FK, no coupling to the three content tables), matching
 * content_reactions' own deliberate no-FK schema design.
 */
async function resolveContentAuthor(contentType: ReactionContentType, contentId: string): Promise<string | null> {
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

reactionsRouter.put("/reactions/:contentType/:contentId", requireJwtAuth, (req: Request, res: Response, next: NextFunction) => {
  const paramsParsed = reactionParamsSchema.safeParse(req.params);
  if (!paramsParsed.success) {
    sendValidationError(res, paramsParsed.error.issues[0]?.message ?? "Invalid contentType or contentId");
    return;
  }
  const bodyParsed = setReactionSchema.safeParse(req.body);
  if (!bodyParsed.success) {
    sendValidationError(res, bodyParsed.error.issues[0]?.message ?? "Invalid reactionType");
    return;
  }
  const { contentType, contentId } = paramsParsed.data;
  const { reactionType } = bodyParsed.data;
  const userId = req.authUser!.userId;

  (async () => {
    const allowed = await writeLimiter.consume(userId, WRITE_RATE_LIMIT);
    if (!allowed) {
      logWarn("Reaction set rate limited", { contentType, contentId, userId });
      rateLimited(res, "set");
      return;
    }

    const authorUserId = await resolveContentAuthor(contentType, contentId);
    if (authorUserId === null) {
      reactionsRequestsTotal.inc({ action: "set", outcome: "not_found" });
      res.status(404).json({ success: false, error: "Content not found." });
      return;
    }

    const { previousReactionType } = await setReaction(contentType, contentId, userId, reactionType);

    // A genuinely new reaction (previous was null, or a different type) —
    // notify the author. A same-value re-tap is a no-op, no duplicate
    // notification. createNotification's own recipientUserId===actorUserId
    // guard (Phase 0a) already covers "reacted to your own content" —
    // deliberately not reimplemented here.
    // "Only milestone likes": the author then hears only at 1, 10, 50, 100, …
    let notifyAuthor = true;
    if (previousReactionType !== reactionType && previousReactionType === null && authorUserId !== userId) {
      const prefs = await getPreferences(authorUserId);
      if (prefs.reactionMilestonesOnly) {
        const counts = await getReactionCounts(contentType, contentId);
        const total = Object.values(counts).reduce((a, b) => a + (Number(b) || 0), 0);
        notifyAuthor = isReactionMilestone(total);
      }
    }
    if (previousReactionType !== reactionType) {
      if (notifyAuthor) {
        await createNotification({
          recipientUserId: authorUserId,
          actorUserId: userId,
          type: "reaction",
          contentType,
          contentId,
          metadata: { reactionType },
        });
      }

      // Engagement stats: the RECIPIENT (content author), not the
      // reactor, is who gets credit for a reaction received — this is
      // what bumps the 'get_10_reactions' daily mission (see
      // userStatsService.ts's MISSION_KEY_BY_REASON doc comment).
      await awardPulseScore(authorUserId, "reaction_received");
    }

    const reactionCounts = await getReactionCounts(contentType, contentId);
    logInfo("Reaction set", { contentType, contentId, userId, reactionType });
    logAudit("reaction_set", { contentType, contentId, actorUserId: userId, reactionType }, true);
    reactionsRequestsTotal.inc({ action: "set", outcome: "success" });
    res.status(200).json({ success: true, reactionCounts, myReaction: reactionType });
  })().catch(next);
});

reactionsRouter.delete("/reactions/:contentType/:contentId", requireJwtAuth, (req: Request, res: Response, next: NextFunction) => {
  const paramsParsed = reactionParamsSchema.safeParse(req.params);
  if (!paramsParsed.success) {
    sendValidationError(res, paramsParsed.error.issues[0]?.message ?? "Invalid contentType or contentId");
    return;
  }
  const { contentType, contentId } = paramsParsed.data;
  const userId = req.authUser!.userId;

  (async () => {
    const allowed = await writeLimiter.consume(userId, WRITE_RATE_LIMIT);
    if (!allowed) {
      logWarn("Reaction remove rate limited", { contentType, contentId, userId });
      rateLimited(res, "remove");
      return;
    }

    await removeReaction(contentType, contentId, userId);
    const reactionCounts = await getReactionCounts(contentType, contentId);
    logInfo("Reaction removed", { contentType, contentId, userId });
    logAudit("reaction_removed", { contentType, contentId, actorUserId: userId }, true);
    reactionsRequestsTotal.inc({ action: "remove", outcome: "success" });
    res.status(200).json({ success: true, reactionCounts, myReaction: null });
  })().catch(next);
});

/**
 * GET /reactions/:contentType/:contentId/users[?type=blaze] — who reacted
 * (newest first, max 100). Powers the "who reacted" list on posts; people
 * you've blocked (or who blocked you) are left out.
 */
reactionsRouter.get("/reactions/:contentType/:contentId/users", requireJwtAuth, (req: Request, res: Response, next: NextFunction) => {
  const paramsParsed = reactionParamsSchema.safeParse(req.params);
  if (!paramsParsed.success) {
    sendValidationError(res, paramsParsed.error.issues[0]?.message ?? "Invalid contentType or contentId");
    return;
  }
  const { contentType, contentId } = paramsParsed.data;
  const userId = req.authUser!.userId;
  const type = typeof req.query.type === "string" && /^[a-z_]{1,32}$/.test(req.query.type) ? req.query.type : undefined;

  (async () => {
    const allowed = await readLimiter.consume(userId, WRITE_RATE_LIMIT);
    if (!allowed) {
      reactionsRequestsTotal.inc({ action: "list", outcome: "rate_limited" });
      res.status(429).json({ success: false, error: "Too many requests. Try again later." });
      return;
    }
    if (!(await resolveContentAuthor(contentType, contentId))) {
      res.status(404).json({ success: false, error: "Content not found." });
      return;
    }
    const rows = await listReactors(contentType, contentId, { reactionType: type, limit: 100 });
    const visible = [];
    for (const r of rows) {
      if (r.userId !== userId && (await areBlockedEitherDirection(userId, r.userId))) continue;
      visible.push(r);
    }
    reactionsRequestsTotal.inc({ action: "list", outcome: "success" });
    res.status(200).json({ success: true, reactors: visible });
  })().catch(next);
});

export { reactionsRouter };
