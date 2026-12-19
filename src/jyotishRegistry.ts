// -----------------------------------------------------------------------------
// src/jyotishRegistry.ts — Jyotish Mitra round 1: the calculation engine.
//
//   POST /jyotish/chart       birth date, time, place → Kundli basics
//                             (Lagna, Rashi, Nakshatra and Pada, the nine
//                             grahas with houses, retrograde and combust).
//   GET  /jyotish/places?q=   birth place in India by name or PIN code,
//                             with coordinates and time zone.
//   GET  /jyotish/reference   names of Rashis, Nakshatras and grahas, so the
//                             app never hard-codes them.
//
// Signed-in users only. Nothing is stored in round 1 (birth profiles come in
// round 3). PRIVACY: birth details are never logged — log lines carry only
// the caller id and the outcome.
// -----------------------------------------------------------------------------
import { Router } from "express";
import type { NextFunction, Request, Response } from "express";
import { config } from "./config.js";
import { requireJwtAuth } from "./middleware/requireJwtAuth.js";
import { TokenBucketRateLimiter } from "./ratelimit/tokenBucket.js";
import { logWarn } from "./logger.js";
import { sendValidationError } from "./utils/httpResponse.js";
import { chartRequestSchema, placeSearchQuerySchema } from "./validators/jyotishSchemas.js";
import { buildChart, GRAHA_NAMES, NAKSHATRAS, RASHIS, ENGINE_VERSION } from "./services/jyotish/chartService.js";
import { searchIndiaPlaces } from "./services/geoService.js";

const chartLimiter = new TokenBucketRateLimiter("http-jyotish-chart");
const placesLimiter = new TokenBucketRateLimiter("http-jyotish-places");

const PLACE_RESULTS = 20;

export const jyotishRouter = Router();

function tooMany(res: Response): void {
  res.status(429).json({ success: false, error: "Too many requests. Try again in a minute." });
}

jyotishRouter.post("/jyotish/chart", requireJwtAuth, (req: Request, res: Response, next: NextFunction) => {
  const parsed = chartRequestSchema.safeParse(req.body);
  if (!parsed.success) {
    sendValidationError(res, parsed.error.issues[0]?.message ?? "Invalid birth details");
    return;
  }
  const callerUserId = req.authUser!.userId;
  (async () => {
    if (!(await chartLimiter.consume(callerUserId, config.jyotish.chartRateLimit))) {
      logWarn("Jyotish chart rate limited", { callerUserId });
      tooMany(res);
      return;
    }
    const b = parsed.data;
    const result = buildChart({
      date: b.date,
      time: b.time,
      timeAccuracy: b.timeAccuracy,
      timeWindowMinutes: b.timeWindowMinutes,
      latitude: b.latitude,
      longitude: b.longitude,
      timeZone: b.timeZone,
      utcOffsetMinutes: b.utcOffsetMinutes,
      nodeType: b.nodeType ?? config.jyotish.defaultNodeType,
    });
    if (!result.ok) {
      sendValidationError(res, result.error === "bad_place" ? "Check the birth place." : "Check the birth date, time and time zone.");
      return;
    }
    res.status(200).json({ success: true, chart: result.chart });
  })().catch(next);
});

jyotishRouter.get("/jyotish/places", requireJwtAuth, (req: Request, res: Response, next: NextFunction) => {
  const parsed = placeSearchQuerySchema.safeParse(req.query);
  if (!parsed.success) {
    sendValidationError(res, parsed.error.issues[0]?.message ?? "Invalid search");
    return;
  }
  const callerUserId = req.authUser!.userId;
  (async () => {
    if (!(await placesLimiter.consume(callerUserId, config.jyotish.placesRateLimit))) {
      tooMany(res);
      return;
    }
    const places = searchIndiaPlaces(parsed.data.q, PLACE_RESULTS).map((p) => ({ ...p, country: "IN", timeZone: "Asia/Kolkata" }));
    res.set("Cache-Control", "private, max-age=3600").json({ success: true, places });
  })().catch(next);
});

jyotishRouter.get("/jyotish/reference", requireJwtAuth, (_req: Request, res: Response) => {
  res.set("Cache-Control", "private, max-age=86400").json({
    success: true,
    engine: ENGINE_VERSION,
    rashis: RASHIS,
    nakshatras: NAKSHATRAS,
    grahas: GRAHA_NAMES,
  });
});
