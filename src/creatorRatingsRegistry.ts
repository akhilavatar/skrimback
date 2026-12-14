// -----------------------------------------------------------------------------
// src/creatorRatingsRegistry.ts
//
// Phase 8B follow-up — real "rate a creator" feature. user_stats.
// vibe_rating_sum/vibe_rating_count (migration 1734600000000_engagement-
// stats.cjs) were persisted but had no real trigger — that migration's own
// doc comment says so explicitly: "there is NO 'rate a user' action
// anywhere in the app today... wired so it activates automatically once a
// future phase adds a real rating trigger." This is that trigger.
//
// A separate router file, not folded into userStatsRegistry.ts — same
// reasoning as reactionsRegistry.ts/commentsRegistry.ts's own separation
// from contentRegistry.ts: ratings are a cross-cutting resource keyed by
// a (rater, ratee) USER pair, not a route on the engagement-stats
// "current caller's own stats" resource. See
// src/services/creatorRatingsService.ts's module doc comment for the data
// layer, and src/services/userStatsService.ts's recomputeVibeRating for
// how a rating write keeps user_stats' cached aggregate (and the 'loved'
// badge check) in sync.
//
// Routes (all requireJwtAuth — accessToken-only, same single checkpoint
// every other authenticated route in this repo uses):
//   POST   /creator-ratings/:userId — {rating: 1-5}. Upsert (rating again
//     just updates your existing rating of this person). 400 on a
//     self-rating attempt.
//   GET    /creator-ratings/:userId — {averageRating, totalRatings,
//     myRating}. averageRating is null (never a fabricated number) when
//     totalRatings is 0.
//   DELETE /creator-ratings/:userId — removes the caller's own rating of
//     this user. Idempotent — no prior rating is still a 200.
// -----------------------------------------------------------------------------

import { Router } from "express";
import type { NextFunction, Request, Response } from "express";
import { config } from "./config.js";
import { requireJwtAuth } from "./middleware/requireJwtAuth.js";
import { TokenBucketRateLimiter } from "./ratelimit/tokenBucket.js";
import { logInfo, logWarn, logAudit } from "./logger.js";
import { sendValidationError } from "./utils/httpResponse.js";
import { ratingUserIdParamSchema, submitRatingSchema } from "./validators/creatorRatingsSchemas.js";
import { upsertRating, removeRating, getRatingSummary } from "./services/creatorRatingsService.js";
import { creatorRatingsRequestsTotal } from "./metrics/definitions.js";

const readLimiter = new TokenBucketRateLimiter("http-creator-ratings-read");
const writeLimiter = new TokenBucketRateLimiter("http-creator-ratings-write");
const READ_RATE_LIMIT = config.creatorRatingsRateLimits.read;
const WRITE_RATE_LIMIT = config.creatorRatingsRateLimits.write;

const creatorRatingsRouter = Router();

function rateLimited(res: Response, action: "rate" | "unrate" | "get"): void {
  creatorRatingsRequestsTotal.inc({ action, outcome: "rate_limited" });
  res.status(429).json({ success: false, error: "Too many requests. Try again later." });
}

creatorRatingsRouter.post("/creator-ratings/:userId", requireJwtAuth, (req: Request, res: Response, next: NextFunction) => {
  const paramsParsed = ratingUserIdParamSchema.safeParse(req.params);
  if (!paramsParsed.success) {
    sendValidationError(res, "Invalid userId");
    return;
  }
  const bodyParsed = submitRatingSchema.safeParse(req.body);
  if (!bodyParsed.success) {
    sendValidationError(res, bodyParsed.error.issues[0]?.message ?? "Invalid request body");
    return;
  }
  const { userId: rateeUserId } = paramsParsed.data;
  const { rating } = bodyParsed.data;
  const raterUserId = req.authUser!.userId;

  if (rateeUserId === raterUserId) {
    creatorRatingsRequestsTotal.inc({ action: "rate", outcome: "invalid" });
    res.status(400).json({ success: false, error: "You cannot rate yourself." });
    return;
  }

  (async () => {
    const allowed = await writeLimiter.consume(raterUserId, WRITE_RATE_LIMIT);
    if (!allowed) {
      logWarn("Creator rating rate limited", { rateeUserId, raterUserId });
      rateLimited(res, "rate");
      return;
    }

    const summary = await upsertRating(raterUserId, rateeUserId, rating);
    logInfo("Creator rated", { rateeUserId, raterUserId, rating });
    logAudit("creator_rated", { actorUserId: raterUserId, rateeUserId, rating }, true);
    creatorRatingsRequestsTotal.inc({ action: "rate", outcome: "success" });
    res.status(200).json({ success: true, ...summary });
  })().catch(next);
});

creatorRatingsRouter.get("/creator-ratings/:userId", requireJwtAuth, (req: Request, res: Response, next: NextFunction) => {
  const paramsParsed = ratingUserIdParamSchema.safeParse(req.params);
  if (!paramsParsed.success) {
    sendValidationError(res, "Invalid userId");
    return;
  }
  const { userId: targetUserId } = paramsParsed.data;
  const callerUserId = req.authUser!.userId;

  (async () => {
    const allowed = await readLimiter.consume(callerUserId, READ_RATE_LIMIT);
    if (!allowed) {
      logWarn("Creator ratings read rate limited", { targetUserId, callerUserId });
      rateLimited(res, "get");
      return;
    }

    const summary = await getRatingSummary(targetUserId, callerUserId);
    creatorRatingsRequestsTotal.inc({ action: "get", outcome: "success" });
    res.status(200).json({ success: true, ...summary });
  })().catch(next);
});

creatorRatingsRouter.delete("/creator-ratings/:userId", requireJwtAuth, (req: Request, res: Response, next: NextFunction) => {
  const paramsParsed = ratingUserIdParamSchema.safeParse(req.params);
  if (!paramsParsed.success) {
    sendValidationError(res, "Invalid userId");
    return;
  }
  const { userId: rateeUserId } = paramsParsed.data;
  const raterUserId = req.authUser!.userId;

  (async () => {
    const allowed = await writeLimiter.consume(raterUserId, WRITE_RATE_LIMIT);
    if (!allowed) {
      logWarn("Creator rating removal rate limited", { rateeUserId, raterUserId });
      rateLimited(res, "unrate");
      return;
    }

    const summary = await removeRating(raterUserId, rateeUserId);
    logInfo("Creator rating removed", { rateeUserId, raterUserId });
    logAudit("creator_rating_removed", { actorUserId: raterUserId, rateeUserId }, true);
    creatorRatingsRequestsTotal.inc({ action: "unrate", outcome: "success" });
    res.status(200).json({ success: true, ...summary });
  })().catch(next);
});

export { creatorRatingsRouter };
