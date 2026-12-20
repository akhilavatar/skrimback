// -----------------------------------------------------------------------------
// src/jyotishExtrasRegistry.ts — Jyotish Mitra round 21: the missing pieces.
//
//   GET /jyotish/profiles/:id/extras[?date=&lat=&lon=&tz=]
//       lucky planets, days, colours, numbers and gemstones; job or
//       business; Rudraksha; Ishta Devata; suitable Nakshatras for marriage
//       (as groom and as bride); with a date and place, that day's lucky
//       Horas too.
//   GET /jyotish/match/nakshatra-table?nakshatra=&rashi=&side=
//       Ashtakoota points of one Nakshatra against all 36 Nakshatra-sign
//       pairs, for people without a saved profile.
//   GET /jyotish/vastu/facing?dir=[&profileId=]
//       is a house facing this way a good one, and does it suit the person?
//   GET /jyotish/profiles/:id/nadi                                 (round 24)
//       a Nadi-style reading: planets linked by sign, and this year's
//       links from Jupiter. Labelled as "Nadi-style", never as a leaf reading.
//   GET /jyotish/profiles/:id/sections                             (round 25)
//       the report sections: Ghata Chakra, Avakahada, Jaimini Karakas,
//       Arudhas, Upagrahas, Avasthas, Bhava Spashta and Chalit, Ishta and
//       Kashta Phala, Bhava Bala, Dasha support indices, Sookshma and Prana,
//       friendship and aspect tables, Shodasha Varga with Vimshopaka.
//   GET /jyotish/rules                                            (round 26)
//       the rule settings in use where the books and schools differ, with
//       the other choices (set on the server with JYOTISH_RULE_* variables).
//   GET /jyotish/places/near?lat=&lon=
//       the Indian place nearest to the device (after the person allows
//       location). Worked out on the server from the offline India Post
//       list; nothing is sent to a map company. Outside India: place null.
//
// PRIVACY: positions, places and profiles are never written to logs.
// -----------------------------------------------------------------------------
import { Router } from "express";
import type { NextFunction, Request, Response } from "express";
import { config } from "./config.js";
import { requireJwtAuth } from "./middleware/requireJwtAuth.js";
import { TokenBucketRateLimiter } from "./ratelimit/tokenBucket.js";
import { sendValidationError } from "./utils/httpResponse.js";
import { extrasQuerySchema, facingQuerySchema, nakshatraTableQuerySchema, nearPlaceQuerySchema, profileIdParamSchema } from "./validators/jyotishSchemas.js";
import { chartForProfile, getProfile } from "./services/jyotish/profileService.js";
import { houseFacing, ishtaDevata, jobOrBusiness, luckyThings, luckyTimes, marriageNakshatras, rudraksha } from "./services/jyotish/extras.js";
import { dailyPanchang } from "./services/jyotish/panchang.js";
import { nadiReading } from "./services/jyotish/nadi.js";
import { reportSections } from "./services/jyotish/reportSections.js";
import { analyseChart } from "./services/jyotish/analysis.js";
import { describeRules } from "./services/jyotish/ruleSettings.js";
import { inIndia, offlineAreaByVote } from "./services/geoService.js";

const limiter = new TokenBucketRateLimiter("http-jyotish-extras");
const placeLimiter = new TokenBucketRateLimiter("http-jyotish-places-near");

export const jyotishExtrasRouter = Router();

const tooMany = (res: Response) => res.status(429).json({ success: false, error: "Too many requests. Try again in a minute." });

jyotishExtrasRouter.get("/jyotish/rules", requireJwtAuth, (req: Request, res: Response, next: NextFunction) => {
  (async () => {
    if (!(await limiter.consume(req.authUser!.userId, config.jyotish.horoscopeRateLimit))) return tooMany(res);
    res.json({ success: true, rules: describeRules() });
  })().catch(next);
});

jyotishExtrasRouter.get("/jyotish/profiles/:id/extras", requireJwtAuth, (req: Request, res: Response, next: NextFunction) => {
  const id = profileIdParamSchema.safeParse(req.params);
  const q = extrasQuerySchema.safeParse(req.query);
  if (!id.success || !q.success) {
    sendValidationError(res, !id.success ? "Invalid profile" : (q.error?.issues[0]?.message ?? "Invalid request"));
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
    let times = null;
    const d = q.data;
    if (d.date && d.lat !== undefined && d.lon !== undefined && d.tz) {
      const day = dailyPanchang(d.date, { latitude: d.lat, longitude: d.lon, timeZone: d.tz });
      times = day.ok ? luckyTimes(chart, day.panchang) : [];
    }
    const moon = chart.grahas.find((g) => g.id === "moon")!;
    const person = { nakshatra: moon.nakshatra, rashi: moon.rashi, moonDegree: moon.degreeInRashi };
    res.json({
      success: true,
      timeAccuracy: chart.birth.timeAccuracy,
      lucky: luckyThings(chart),
      luckyTimes: times,
      career: jobOrBusiness(chart),
      rudraksha: rudraksha(chart),
      ishtaDevata: chart.lagna ? ishtaDevata(chart) : null,
      marriageNakshatras: { asGroom: marriageNakshatras(person, "groom"), asBride: marriageNakshatras(person, "bride") },
    });
  })().catch(next);
});

jyotishExtrasRouter.get("/jyotish/match/nakshatra-table", requireJwtAuth, (req: Request, res: Response, next: NextFunction) => {
  const q = nakshatraTableQuerySchema.safeParse(req.query);
  if (!q.success) {
    sendValidationError(res, q.error.issues[0]?.message ?? "Invalid request");
    return;
  }
  (async () => {
    if (!(await limiter.consume(req.authUser!.userId, config.jyotish.horoscopeRateLimit))) return tooMany(res);
    const start = (q.data.nakshatra - 1) * (360 / 27);
    const moonDegree = (Math.max(start, (q.data.rashi - 1) * 30) + Math.min(q.data.nakshatra * (360 / 27), q.data.rashi * 30)) / 2 - (q.data.rashi - 1) * 30;
    const rows = marriageNakshatras({ nakshatra: q.data.nakshatra, rashi: q.data.rashi, moonDegree }, q.data.side);
    res.set("Cache-Control", "private, max-age=86400").json({ success: true, rows });
  })().catch(next);
});

jyotishExtrasRouter.get("/jyotish/vastu/facing", requireJwtAuth, (req: Request, res: Response, next: NextFunction) => {
  const q = facingQuerySchema.safeParse(req.query);
  if (!q.success) {
    sendValidationError(res, q.error.issues[0]?.message ?? "Invalid request");
    return;
  }
  const userId = req.authUser!.userId;
  (async () => {
    let moonRashi: number | null = null;
    if (q.data.profileId) {
      const profile = await getProfile(userId, q.data.profileId);
      if (!profile) {
        res.status(404).json({ success: false, error: "We couldn't find that profile." });
        return;
      }
      moonRashi = chartForProfile(profile, config.jyotish.defaultNodeType)?.summary.moonRashi ?? null;
    }
    res.json({ success: true, facing: houseFacing(q.data.dir, moonRashi) });
  })().catch(next);
});

jyotishExtrasRouter.get("/jyotish/places/near", requireJwtAuth, (req: Request, res: Response, next: NextFunction) => {
  const q = nearPlaceQuerySchema.safeParse(req.query);
  if (!q.success) {
    sendValidationError(res, q.error.issues[0]?.message ?? "Invalid position");
    return;
  }
  (async () => {
    if (!(await placeLimiter.consume(req.authUser!.userId, config.jyotish.placesRateLimit))) return tooMany(res);
    const { lat, lon } = q.data;
    const area = inIndia(lat, lon) ? offlineAreaByVote(lat, lon) : null;
    res.json({
      success: true,
      inIndia: inIndia(lat, lon),
      place: area
        ? { name: area.village, district: area.district, state: area.state, pincode: area.pincode, latitude: lat, longitude: lon, country: "IN", timeZone: "Asia/Kolkata" }
        : null,
    });
  })().catch(next);
});

jyotishExtrasRouter.get("/jyotish/profiles/:id/nadi", requireJwtAuth, (req: Request, res: Response, next: NextFunction) => {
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
    res.json({ success: true, timeAccuracy: chart.birth.timeAccuracy, nadi: nadiReading(chart) });
  })().catch(next);
});

jyotishExtrasRouter.get("/jyotish/profiles/:id/sections", requireJwtAuth, (req: Request, res: Response, next: NextFunction) => {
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
    res.json({ success: true, timeAccuracy: chart.birth.timeAccuracy, sections: reportSections(chart, analyseChart(chart).shadbala) });
  })().catch(next);
});
