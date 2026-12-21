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
//   GET /jyotish/profiles/:id/chakras[?date=]                  (round 34)
//       Sarvatobhadra vedhas on the birth points, Sudarshana chakra and
//       this year's Sudarshana dasa, Kota chakra.
//   GET /jyotish/profiles/:id/basics                           (round 35)
//       functional planets and Yogakaraka, Badhaka, sign aspects, planet
//       Arudhas and Sree Lagna.
//   GET /jyotish/profiles/:id/sign-dashas                      (round 36)
//       Narayana, Lagna Kendradi, Sudasa and Drig Dashas with sub-periods,
//       and (round 39) Kalachakra Dasha from the Moon's Nakshatra pada.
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
//   GET /jyotish/profiles/:id/book-extras                         (round 27)
//       Ashtakavarga reductions and Shodhya Pinda, Argala, Nabhasa Yogas,
//       Bhava/Hora/Ghati Lagna, Ashtottari Dasha, and KP extras (sub-sub
//       lords, retrograde star lords, Rahu and Ketu as agents, marriage
//       promise, ruling planets at birth).
//   GET /jyotish/profiles/:id/kp-time-check?lat=&lon=             (round 27)
//       are the birth Lagna's star and sub lords among the ruling planets
//       now, where the person is?
//   GET /jyotish/kp/horary?number=&lat=&lon=                      (round 27)
//       KP horary chart from a number 1 to 249, for now and here.
//   GET /jyotish/kp/transits?planet=&days=[&star=&sub=]            (round 29)
//       every change of sign, star or sub-lord for one planet from now, or
//       (with star, and sub if given) only the moments it enters them.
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
import { chakraDateQuerySchema, extrasQuerySchema, facingQuerySchema, kpHoraryQuerySchema, kpTimeCheckQuerySchema, kpTransitQuerySchema, nakshatraTableQuerySchema, nearPlaceQuerySchema, profileIdParamSchema } from "./validators/jyotishSchemas.js";
import { bookExtras, kpBirthTimeCheck, kpHorary } from "./services/jyotish/bookExtras.js";
import { kpEntries, kpTransits, MAX_DAYS } from "./services/jyotish/kpTransit.js";
import { chartForProfile, getProfile } from "./services/jyotish/profileService.js";
import { houseFacing, ishtaDevata, jobOrBusiness, luckyThings, luckyTimes, marriageNakshatras, rudraksha } from "./services/jyotish/extras.js";
import { favourables } from "./services/jyotish/favourables.js";
import { chakras } from "./services/jyotish/chakras.js";
import { chartBasics } from "./services/jyotish/chartBasics.js";
import { signDashas } from "./services/jyotish/signDashas.js";
import { kalachakraDasha } from "./services/jyotish/kalachakra.js";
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

/** Loads the signed-in person's profile chart, or answers 404/400 and returns null. */
async function profileChart(req: Request, res: Response, id: string) {
  const profile = await getProfile(req.authUser!.userId, id);
  if (!profile) {
    res.status(404).json({ success: false, error: "We couldn't find that profile." });
    return null;
  }
  const chart = chartForProfile(profile, config.jyotish.defaultNodeType);
  if (!chart) {
    sendValidationError(res, "This profile's birth details need checking.");
    return null;
  }
  return chart;
}

jyotishExtrasRouter.get("/jyotish/profiles/:id/book-extras", requireJwtAuth, (req: Request, res: Response, next: NextFunction) => {
  const id = profileIdParamSchema.safeParse(req.params);
  if (!id.success) {
    sendValidationError(res, "Invalid profile");
    return;
  }
  (async () => {
    if (!(await limiter.consume(req.authUser!.userId, config.jyotish.horoscopeRateLimit))) return tooMany(res);
    const chart = await profileChart(req, res, id.data.id);
    if (!chart) return;
    res.json({ success: true, timeAccuracy: chart.birth.timeAccuracy, extras: bookExtras(chart, analyseChart(chart).ashtakavarga) });
  })().catch(next);
});

jyotishExtrasRouter.get("/jyotish/profiles/:id/kp-time-check", requireJwtAuth, (req: Request, res: Response, next: NextFunction) => {
  const id = profileIdParamSchema.safeParse(req.params);
  const q = kpTimeCheckQuerySchema.safeParse(req.query);
  if (!id.success || !q.success) {
    sendValidationError(res, !id.success ? "Invalid profile" : (q.error?.issues[0]?.message ?? "Invalid request"));
    return;
  }
  (async () => {
    if (!(await limiter.consume(req.authUser!.userId, config.jyotish.horoscopeRateLimit))) return tooMany(res);
    const chart = await profileChart(req, res, id.data.id);
    if (!chart) return;
    const check = kpBirthTimeCheck(chart, new Date(), q.data.lat, q.data.lon);
    if (!check) {
      sendValidationError(res, "This needs the birth time.");
      return;
    }
    res.json({ success: true, check });
  })().catch(next);
});

jyotishExtrasRouter.get("/jyotish/kp/horary", requireJwtAuth, (req: Request, res: Response, next: NextFunction) => {
  const q = kpHoraryQuerySchema.safeParse(req.query);
  if (!q.success) {
    sendValidationError(res, q.error.issues[0]?.message ?? "Invalid request");
    return;
  }
  (async () => {
    if (!(await limiter.consume(req.authUser!.userId, config.jyotish.horoscopeRateLimit))) return tooMany(res);
    const chart = kpHorary(q.data.number, new Date(), q.data.lat, q.data.lon, config.jyotish.defaultNodeType);
    if (!chart) {
      sendValidationError(res, "Pick a number from 1 to 249");
      return;
    }
    res.json({ success: true, horary: chart });
  })().catch(next);
});

jyotishExtrasRouter.get("/jyotish/kp/transits", requireJwtAuth, (req: Request, res: Response, next: NextFunction) => {
  const q = kpTransitQuerySchema.safeParse(req.query);
  if (!q.success) {
    sendValidationError(res, q.error.issues[0]?.message ?? "Invalid request");
    return;
  }
  (async () => {
    if (!(await limiter.consume(req.authUser!.userId, config.jyotish.horoscopeRateLimit))) return tooMany(res);
    const { planet, days, star, sub } = q.data;
    const window = Math.min(days, MAX_DAYS[planet]);
    const now = new Date();
    if (star) {
      const r = kpEntries(planet, now, window, star, sub ?? null, config.jyotish.defaultNodeType);
      res.json({ success: true, planet, days: window, ...r });
      return;
    }
    res.json({ success: true, planet, days: window, changes: kpTransits(planet, now, window, config.jyotish.defaultNodeType) });
  })().catch(next);
});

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
      // Round 33: favourable and unfavourable days, colours, numbers, directions, metals and gods.
      favourables: favourables(chart),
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

/** Round 34: Sarvatobhadra, Sudarshana and Kota chakras for a profile, on a day (noon UTC; today by default). */
jyotishExtrasRouter.get("/jyotish/profiles/:id/chakras", requireJwtAuth, (req: Request, res: Response, next: NextFunction) => {
  const id = profileIdParamSchema.safeParse(req.params);
  const q = chakraDateQuerySchema.safeParse(req.query);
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
    const at = q.data.date ? new Date(`${q.data.date}T06:30:00Z`) : new Date();
    if (Number.isNaN(at.getTime()) || at.getTime() < Date.parse(chart.birth.utc)) {
      sendValidationError(res, "Pick a day after the birth date.");
      return;
    }
    res.json({ success: true, timeAccuracy: chart.birth.timeAccuracy, ...chakras(chart, at, config.jyotish.defaultNodeType) });
  })().catch(next);
});

/** Round 35: chart-reading basics from the textbook. */
jyotishExtrasRouter.get("/jyotish/profiles/:id/basics", requireJwtAuth, (req: Request, res: Response, next: NextFunction) => {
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
    res.json({ success: true, timeAccuracy: chart.birth.timeAccuracy, ...chartBasics(chart) });
  })().catch(next);
});

/** Round 36: sign-based Dashas (they need the Lagna, so an exact or approximate birth time). */
jyotishExtrasRouter.get("/jyotish/profiles/:id/sign-dashas", requireJwtAuth, (req: Request, res: Response, next: NextFunction) => {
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
    res.json({ success: true, timeAccuracy: chart.birth.timeAccuracy, dashas: signDashas(chart), kalachakra: kalachakraDasha(chart) });
  })().catch(next);
});
