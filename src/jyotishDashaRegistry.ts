// -----------------------------------------------------------------------------
// src/jyotishDashaRegistry.ts — Jyotish Mitra round 8: Dashas and transits.
//
//   GET /jyotish/profiles/:id/dashas?at=YYYY-MM-DD
//       Vimshottari (Mahadasha with Antardashas, and the Pratyantars running
//       on `at`, today by default), Yogini, and Char (only with a birth time).
//   GET /jyotish/profiles/:id/transits?at=YYYY-MM-DD&years=5
//       where the planets are on `at` from the Moon and Lagna, Sade Sati and
//       Dhaiya across life, and Jupiter, Saturn, Rahu and Ketu sign changes.
//   GET /jyotish/profiles/:id/transits/path?from=YYYY-MM-DD&days=365&step=1
//       (3D round J5) each planet's sidereal longitude and retrograde flag,
//       one sample a day at noon India time, for the moving transits view;
//       with the birth planets' longitudes to draw under them.
//   GET /jyotish/profiles/:id/sky                               (3D round J4)
//       where each planet and the Lagna stood in the sky over the birth
//       place at birth (height above the horizon and compass direction).
//   GET /jyotish/profiles/:id/varshaphal?year=[&lat=&lon=]
//       the solar return chart for a year and its Muntha (birth place unless
//       a place is given). Round 37 adds `tajaka`: day or night year, Muntha
//       house, lord of the year, Harsha and Pancha vargeeya bala, Tajaka
//       aspects and yogas, Sahams, Mudda and Patyayini Dashas, and the twelve
//       monthly charts with their lords.
//   GET /jyotish/profiles/:id/report                              (round 10)
//       everything the full PDF report shows: chart, birth Panchang, all
//       analysis, Dashas, Sade Sati, life areas, and the text keys to fetch.
//   GET /jyotish/profiles/:id/doshas                              (round 12)
//       doshas present or absent, weak planets, and the remedy text keys.
//   GET /jyotish/profiles/:id/forecast100                         (round 15)
//       one row per year of life for 100 years.
//   GET /jyotish/profiles/:id/lal-kitab                           (round 15)
//       Lal Kitab houses, Pakka Ghar, sleeping planets and houses.
//
// Owner only: any other profile id answers 404. Birth details are never logged.
// -----------------------------------------------------------------------------
import { Router } from "express";
import type { NextFunction, Request, Response } from "express";
import { config } from "./config.js";
import { requireJwtAuth } from "./middleware/requireJwtAuth.js";
import { TokenBucketRateLimiter } from "./ratelimit/tokenBucket.js";
import { sendValidationError } from "./utils/httpResponse.js";
import { atDateQuerySchema, profileIdParamSchema, transitPathQuerySchema, varshaphalQuerySchema } from "./validators/jyotishSchemas.js";
import { transitPath } from "./services/jyotish/transitPath.js";
import { birthSky } from "./services/jyotish/birthSky.js";
import { chartForProfile, getProfile, type BirthProfile } from "./services/jyotish/profileService.js";
import { charDasha, currentVimshottari, vimshottari, yogini } from "./services/jyotish/dasha.js";
import { gocharAt, saturnSpells, slowTransits, varshaphal } from "./services/jyotish/gochar.js";
import { fullReport } from "./services/jyotish/lifeAreas.js";
import { doshaReport } from "./services/jyotish/doshas.js";
import { forecast100 } from "./services/jyotish/forecast100.js";
import { lalKitab } from "./services/jyotish/lalKitab.js";
import { tajakaYear } from "./services/jyotish/tajaka.js";
import type { BirthChart } from "./services/jyotish/chartService.js";

const limiter = new TokenBucketRateLimiter("http-jyotish-dasha");

export const jyotishDashaRouter = Router();

const tooMany = (res: Response) => res.status(429).json({ success: false, error: "Too many requests. Try again in a minute." });

/** Shared steps: check the id, the rate limit and ownership, then build the chart. */
async function loadChart(req: Request, res: Response): Promise<{ profile: BirthProfile; chart: BirthChart } | null> {
  const id = profileIdParamSchema.safeParse(req.params);
  if (!id.success) {
    sendValidationError(res, "Invalid profile");
    return null;
  }
  const userId = req.authUser!.userId;
  if (!(await limiter.consume(userId, config.jyotish.dashaRateLimit))) {
    tooMany(res);
    return null;
  }
  const profile = await getProfile(userId, id.data.id);
  if (!profile) {
    res.status(404).json({ success: false, error: "We couldn't find that profile." });
    return null;
  }
  const chart = chartForProfile(profile, config.jyotish.defaultNodeType);
  if (!chart) {
    sendValidationError(res, "This profile's birth details need checking.");
    return null;
  }
  return { profile, chart };
}

const atMs = (at: string | undefined) => (at ? Date.parse(`${at}T12:00:00Z`) : Date.now());

jyotishDashaRouter.get("/jyotish/profiles/:id/dashas", requireJwtAuth, (req: Request, res: Response, next: NextFunction) => {
  const q = atDateQuerySchema.safeParse(req.query);
  if (!q.success) {
    sendValidationError(res, q.error.issues[0]?.message ?? "Invalid date");
    return;
  }
  (async () => {
    const loaded = await loadChart(req, res);
    if (!loaded) return;
    const { chart } = loaded;
    const moon = chart.grahas.find((g) => g.id === "moon")!.longitude;
    const birth = new Date(chart.birth.utc);
    res.json({
      success: true,
      timeAccuracy: chart.birth.timeAccuracy,
      vimshottari: vimshottari(moon, birth),
      current: currentVimshottari(moon, birth, atMs(q.data.at)),
      yogini: yogini(moon, birth),
      char: charDasha(chart),
    });
  })().catch(next);
});

jyotishDashaRouter.get("/jyotish/profiles/:id/transits", requireJwtAuth, (req: Request, res: Response, next: NextFunction) => {
  const q = atDateQuerySchema.safeParse(req.query);
  if (!q.success) {
    sendValidationError(res, q.error.issues[0]?.message ?? "Invalid date");
    return;
  }
  (async () => {
    const loaded = await loadChart(req, res);
    if (!loaded) return;
    const { chart } = loaded;
    const at = atMs(q.data.at);
    const nodeType = config.jyotish.defaultNodeType;
    res.json({
      success: true,
      at: new Date(at).toISOString(),
      moonRashi: chart.summary.moonRashi,
      lagnaRashi: chart.lagna?.rashi ?? null,
      gochar: gocharAt(chart, new Date(at), nodeType),
      saturn: saturnSpells(chart),
      slow: slowTransits(chart, at - 365.25 * 86_400_000, q.data.years + 1, nodeType),
    });
  })().catch(next);
});

jyotishDashaRouter.get("/jyotish/profiles/:id/transits/path", requireJwtAuth, (req: Request, res: Response, next: NextFunction) => {
  const q = transitPathQuerySchema.safeParse(req.query);
  if (!q.success) {
    sendValidationError(res, q.error.issues[0]?.message ?? "Invalid dates");
    return;
  }
  (async () => {
    const loaded = await loadChart(req, res);
    if (!loaded) return;
    const { chart } = loaded;
    res.set("Cache-Control", "private, max-age=3600").json({
      success: true,
      path: transitPath(q.data.from, q.data.days, q.data.step, config.jyotish.defaultNodeType),
      natal: Object.fromEntries(chart.grahas.map((g) => [g.id, g.longitude])),
      lagna: chart.lagna?.longitude ?? null,
      moonRashi: chart.summary.moonRashi,
    });
  })().catch(next);
});

jyotishDashaRouter.get("/jyotish/profiles/:id/sky", requireJwtAuth, (req: Request, res: Response, next: NextFunction) => {
  (async () => {
    const loaded = await loadChart(req, res);
    if (!loaded) return;
    const { chart } = loaded;
    const node = (id: string) => chart.grahas.find((g) => g.id === id)!.longitude;
    res.set("Cache-Control", "private, max-age=3600").json({
      success: true,
      timeAccuracy: chart.birth.timeAccuracy,
      // Without a birth time the sky at noon is a guess: the app says so and shows no dome.
      needsTime: chart.birth.timeAccuracy === "unknown",
      sky: birthSky(new Date(chart.birth.utc), chart.birth.latitude, chart.birth.longitude, { rahu: node("rahu"), ketu: node("ketu"), lagna: chart.lagna?.longitude ?? null }),
    });
  })().catch(next);
});

jyotishDashaRouter.get("/jyotish/profiles/:id/varshaphal", requireJwtAuth, (req: Request, res: Response, next: NextFunction) => {
  const q = varshaphalQuerySchema.safeParse(req.query);
  if (!q.success) {
    sendValidationError(res, q.error.issues[0]?.message ?? "Invalid year");
    return;
  }
  (async () => {
    const loaded = await loadChart(req, res);
    if (!loaded) return;
    const { chart, profile } = loaded;
    const place = typeof q.data.lat === "number" && typeof q.data.lon === "number" ? { latitude: q.data.lat, longitude: q.data.lon } : { latitude: profile.latitude, longitude: profile.longitude };
    const v = varshaphal(chart, q.data.year, place, config.jyotish.defaultNodeType);
    if (!v) {
      sendValidationError(res, "Pick a year after the birth year.");
      return;
    }
    res.json({ success: true, varshaphal: v, tajaka: tajakaYear(chart, v, place, config.jyotish.defaultNodeType) });
  })().catch(next);
});

jyotishDashaRouter.get("/jyotish/profiles/:id/report", requireJwtAuth, (req: Request, res: Response, next: NextFunction) => {
  (async () => {
    const loaded = await loadChart(req, res);
    if (!loaded) return;
    const { chart, profile } = loaded;
    res.json({
      success: true,
      profile: { id: profile.id, name: profile.name, relation: profile.relation, gender: profile.gender, date: profile.date, time: profile.time, timeAccuracy: profile.timeAccuracy, placeLabel: profile.placeLabel },
      report: fullReport(chart, profile.date),
    });
  })().catch(next);
});

jyotishDashaRouter.get("/jyotish/profiles/:id/doshas", requireJwtAuth, (req: Request, res: Response, next: NextFunction) => {
  (async () => {
    const loaded = await loadChart(req, res);
    if (!loaded) return;
    res.json({ success: true, timeAccuracy: loaded.chart.birth.timeAccuracy, report: doshaReport(loaded.chart) });
  })().catch(next);
});

jyotishDashaRouter.get("/jyotish/profiles/:id/forecast100", requireJwtAuth, (req: Request, res: Response, next: NextFunction) => {
  (async () => {
    const loaded = await loadChart(req, res);
    if (!loaded) return;
    res.json({ success: true, timeAccuracy: loaded.chart.birth.timeAccuracy, years: forecast100(loaded.chart) });
  })().catch(next);
});

jyotishDashaRouter.get("/jyotish/profiles/:id/lal-kitab", requireJwtAuth, (req: Request, res: Response, next: NextFunction) => {
  (async () => {
    const loaded = await loadChart(req, res);
    if (!loaded) return;
    const report = lalKitab(loaded.chart);
    if (!report) {
      sendValidationError(res, "Lal Kitab needs the birth time.");
      return;
    }
    res.json({ success: true, timeAccuracy: loaded.chart.birth.timeAccuracy, lalKitab: report });
  })().catch(next);
});
