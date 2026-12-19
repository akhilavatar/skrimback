// -----------------------------------------------------------------------------
// src/jyotishMatchRegistry.ts — Jyotish Mitra round 11: Kundli matching.
//
//   POST /jyotish/match  { groomProfileId, brideProfileId }
//       Guna Milan (36), Nadi and Bhakoot dosha with cancellations, Manglik
//       for both with Dosha Bhanga, ten Poruthams and a short synastry.
//
// Both profiles must be the caller's own (each saved with that person's
// permission in round 3); any other id answers 404. Nothing is stored.
// -----------------------------------------------------------------------------
import { Router } from "express";
import type { NextFunction, Request, Response } from "express";
import { config } from "./config.js";
import { requireJwtAuth } from "./middleware/requireJwtAuth.js";
import { TokenBucketRateLimiter } from "./ratelimit/tokenBucket.js";
import { sendValidationError } from "./utils/httpResponse.js";
import { matchBodySchema } from "./validators/jyotishSchemas.js";
import { matchCharts } from "./services/jyotish/matching.js";
import { chartForProfile, getProfile } from "./services/jyotish/profileService.js";
import { canUse, sendPassRequired } from "./services/jyotish/passService.js";

const limiter = new TokenBucketRateLimiter("http-jyotish-match");

export const jyotishMatchRouter = Router();

jyotishMatchRouter.post("/jyotish/match", requireJwtAuth, (req: Request, res: Response, next: NextFunction) => {
  const b = matchBodySchema.safeParse(req.body);
  if (!b.success) {
    sendValidationError(res, b.error.issues[0]?.message ?? "Invalid request");
    return;
  }
  const userId = req.authUser!.userId;
  (async () => {
    if (!(await limiter.consume(userId, config.jyotish.horoscopeRateLimit))) {
      res.status(429).json({ success: false, error: "Too many requests. Try again in a minute." });
      return;
    }
    // Round 19: matching can be part of the pass.
    if (!(await canUse(userId, "match"))) return sendPassRequired(res, "match");
    const [groom, bride] = await Promise.all([getProfile(userId, b.data.groomProfileId), getProfile(userId, b.data.brideProfileId)]);
    if (!groom || !bride) {
      res.status(404).json({ success: false, error: "We couldn't find that profile." });
      return;
    }
    const gc = chartForProfile(groom, config.jyotish.defaultNodeType);
    const bc = chartForProfile(bride, config.jyotish.defaultNodeType);
    if (!gc || !bc) {
      sendValidationError(res, "A profile's birth details need checking.");
      return;
    }
    res.json({
      success: true,
      groom: { id: groom.id, name: groom.name, timeAccuracy: gc.birth.timeAccuracy },
      bride: { id: bride.id, name: bride.name, timeAccuracy: bc.birth.timeAccuracy },
      match: matchCharts(gc, bc),
    });
  })().catch(next);
});
