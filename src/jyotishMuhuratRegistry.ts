// -----------------------------------------------------------------------------
// src/jyotishMuhuratRegistry.ts — Jyotish Mitra round 13: Muhurat and Prashna.
//
//   POST /jyotish/muhurat { event, from, days, latitude, longitude, timeZone, profileIds? }
//       good time windows for an event over up to 60 days; with up to two of
//       the caller's own profiles, their Tarabala and Chandrabala must be good.
//   POST /jyotish/prashna { topic, latitude, longitude }
//       a question chart for this moment and its classical lean.
//
// Nothing is stored; places are never logged.
// -----------------------------------------------------------------------------
import { Router } from "express";
import type { NextFunction, Request, Response } from "express";
import { config } from "./config.js";
import { requireJwtAuth } from "./middleware/requireJwtAuth.js";
import { TokenBucketRateLimiter } from "./ratelimit/tokenBucket.js";
import { sendValidationError } from "./utils/httpResponse.js";
import { muhuratBodySchema, prashnaBodySchema } from "./validators/jyotishSchemas.js";
import { findMuhurat } from "./services/jyotish/muhurat.js";
import { prashna } from "./services/jyotish/prashna.js";
import { chartForProfile, getProfile } from "./services/jyotish/profileService.js";
import type { BirthChart } from "./services/jyotish/chartService.js";

const muhuratLimiter = new TokenBucketRateLimiter("http-jyotish-muhurat");
const prashnaLimiter = new TokenBucketRateLimiter("http-jyotish-prashna");

export const jyotishMuhuratRouter = Router();

const tooMany = (res: Response) => res.status(429).json({ success: false, error: "Too many requests. Try again in a minute." });

jyotishMuhuratRouter.post("/jyotish/muhurat", requireJwtAuth, (req: Request, res: Response, next: NextFunction) => {
  const b = muhuratBodySchema.safeParse(req.body);
  if (!b.success) {
    sendValidationError(res, b.error.issues[0]?.message ?? "Invalid request");
    return;
  }
  const userId = req.authUser!.userId;
  (async () => {
    if (!(await muhuratLimiter.consume(userId, config.jyotish.muhuratRateLimit))) return tooMany(res);
    const people: BirthChart[] = [];
    for (const id of b.data.profileIds) {
      const p = await getProfile(userId, id);
      if (!p) {
        res.status(404).json({ success: false, error: "We couldn't find that profile." });
        return;
      }
      const c = chartForProfile(p, config.jyotish.defaultNodeType);
      if (c) people.push(c);
    }
    const result = findMuhurat(b.data.event, b.data.from, b.data.days, { latitude: b.data.latitude, longitude: b.data.longitude, timeZone: b.data.timeZone }, people);
    res.json({ success: true, muhurat: result });
  })().catch(next);
});

jyotishMuhuratRouter.post("/jyotish/prashna", requireJwtAuth, (req: Request, res: Response, next: NextFunction) => {
  const b = prashnaBodySchema.safeParse(req.body);
  if (!b.success) {
    sendValidationError(res, b.error.issues[0]?.message ?? "Invalid request");
    return;
  }
  (async () => {
    if (!(await prashnaLimiter.consume(req.authUser!.userId, config.jyotish.horoscopeRateLimit))) return tooMany(res);
    const r = prashna(b.data.topic, new Date(), { latitude: b.data.latitude, longitude: b.data.longitude });
    if (!r) {
      sendValidationError(res, "Couldn't cast the question chart here.");
      return;
    }
    res.json({ success: true, prashna: r });
  })().catch(next);
});
