// -----------------------------------------------------------------------------
// src/jyotishOtherRegistry.ts — Jyotish Mitra round 14: other systems.
//
//   POST /jyotish/numerology { name, date, system }   birth, destiny and name
//        numbers, harmony, lucky numbers, gentle spelling suggestions
//   POST /jyotish/tarot { spread }                    a fresh draw
//   GET  /jyotish/vastu                               the Vastu direction guide
//   POST /jyotish/vastu/home { kind, cells, … }       (Jan 2027) a whole home on
//        the compass grid: score, band, findings and remedies; with a
//        profileId (round 3), also whether the home suits that person; with
//        detail (round 4), rooms drawn to scale: 16 zones and door padas
//   GET  /jyotish/profiles/:id/pancha-pakshi          the birth bird
//
// Nothing is stored; names and dates are never logged.
// -----------------------------------------------------------------------------
import { Router } from "express";
import type { NextFunction, Request, Response } from "express";
import { config } from "./config.js";
import { requireJwtAuth } from "./middleware/requireJwtAuth.js";
import { TokenBucketRateLimiter } from "./ratelimit/tokenBucket.js";
import { sendValidationError } from "./utils/httpResponse.js";
import { numerologyBodySchema, profileIdParamSchema, tarotBodySchema, vastuHomeBodySchema } from "./validators/jyotishSchemas.js";
import { numerology } from "./services/jyotish/numerology.js";
import { drawTarot } from "./services/jyotish/tarot.js";
import { DIRECTIONS, VASTU } from "./services/jyotish/vastu.js";
import { readHome } from "./services/jyotish/vastuHome.js";
import { homeFit } from "./services/jyotish/vastuFit.js";
import { drawingToLayout, readDrawing } from "./services/jyotish/vastuDetail.js";
import { birthBird } from "./services/jyotish/panchaPakshi.js";
import { chartForProfile, getProfile } from "./services/jyotish/profileService.js";

const limiter = new TokenBucketRateLimiter("http-jyotish-other");

export const jyotishOtherRouter = Router();

const tooMany = (res: Response) => res.status(429).json({ success: false, error: "Too many requests. Try again in a minute." });

jyotishOtherRouter.post("/jyotish/numerology", requireJwtAuth, (req: Request, res: Response, next: NextFunction) => {
  const b = numerologyBodySchema.safeParse(req.body);
  if (!b.success) {
    sendValidationError(res, b.error.issues[0]?.message ?? "Invalid request");
    return;
  }
  (async () => {
    if (!(await limiter.consume(req.authUser!.userId, config.jyotish.horoscopeRateLimit))) return tooMany(res);
    res.json({ success: true, numerology: numerology(b.data.name, b.data.date, b.data.system) });
  })().catch(next);
});

jyotishOtherRouter.post("/jyotish/tarot", requireJwtAuth, (req: Request, res: Response, next: NextFunction) => {
  const b = tarotBodySchema.safeParse(req.body ?? {});
  if (!b.success) {
    sendValidationError(res, b.error.issues[0]?.message ?? "Invalid request");
    return;
  }
  (async () => {
    if (!(await limiter.consume(req.authUser!.userId, config.jyotish.horoscopeRateLimit))) return tooMany(res);
    res.json({ success: true, draw: drawTarot(b.data.spread) });
  })().catch(next);
});

jyotishOtherRouter.get("/jyotish/vastu", requireJwtAuth, (_req: Request, res: Response) => {
  res.set("Cache-Control", "private, max-age=86400").json({ success: true, directions: DIRECTIONS, rooms: VASTU });
});

// Home Vastu check: the layout is read, scored and forgotten. Never logged.
jyotishOtherRouter.post("/jyotish/vastu/home", requireJwtAuth, (req: Request, res: Response, next: NextFunction) => {
  const b = vastuHomeBodySchema.safeParse(req.body);
  if (!b.success) {
    sendValidationError(res, b.error.issues[0]?.message ?? "Invalid home layout");
    return;
  }
  (async () => {
    const userId = req.authUser!.userId;
    if (!(await limiter.consume(userId, config.jyotish.horoscopeRateLimit))) return tooMany(res);
    const { profileId, detail, ...given } = b.data;
    // A drawing replaces the grid: its rooms and cuts become the grid's cells and missing boxes.
    const rest = { kind: given.kind, doorFacing: given.doorFacing, habits: given.habits, plot: given.plot, lengthFt: given.lengthFt, widthFt: given.widthFt };
    const reading = detail ? readDrawing(detail, rest) : readHome(given);
    const layout = detail ? drawingToLayout(detail, rest).layout : given;
    let fit = null;
    if (profileId) {
      const profile = await getProfile(userId, profileId);
      if (!profile) {
        res.status(404).json({ success: false, error: "We couldn't find that profile." });
        return;
      }
      const chart = chartForProfile(profile, config.jyotish.defaultNodeType);
      const moon = chart?.grahas.find((g) => g.id === "moon");
      if (chart && moon) {
        fit = homeFit({
          lagnaRashi: chart.summary.lagnaRashi,
          moonRashi: chart.summary.moonRashi,
          moonLongitude: moon.longitude,
          birthUtc: new Date(chart.birth.utc),
          birthNakshatra: chart.summary.birthNakshatra,
          name: profile.name,
          home: layout,
          atMs: Date.now(),
          aayadiOn: config.jyotish.vastuAayadi,
        });
      }
    }
    res.json({ success: true, home: reading, fit });
  })().catch(next);
});

jyotishOtherRouter.get("/jyotish/profiles/:id/pancha-pakshi", requireJwtAuth, (req: Request, res: Response, next: NextFunction) => {
  const id = profileIdParamSchema.safeParse(req.params);
  if (!id.success) {
    sendValidationError(res, "Invalid profile");
    return;
  }
  const userId = req.authUser!.userId;
  (async () => {
    if (!(await limiter.consume(userId, config.jyotish.horoscopeRateLimit))) return tooMany(res);
    const profile = await getProfile(userId, id.data.id);
    if (!profile) {
      res.status(404).json({ success: false, error: "We couldn't find that profile." });
      return;
    }
    const chart = chartForProfile(profile, config.jyotish.defaultNodeType);
    if (!chart) {
      sendValidationError(res, "This profile's birth details need checking.");
      return;
    }
    res.json({ success: true, pakshi: birthBird(chart), timeAccuracy: chart.birth.timeAccuracy });
  })().catch(next);
});
