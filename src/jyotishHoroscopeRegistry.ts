// -----------------------------------------------------------------------------
// src/jyotishHoroscopeRegistry.ts — Jyotish Mitra round 9: horoscopes.
//
//   GET /jyotish/horoscope?period=day|week|month|year&date=&tz=
//       Rashifal for all twelve Moon signs: which house each planet passes
//       through from the sign, the text key for it, and lucky items.
//   GET /jyotish/profiles/:id/day-score?date=&lat=&lon=&tz=
//       the person's day score with what it is made of.
//   GET /jyotish/profiles/:id/month-scores?year=&month=&lat=&lon=&tz=
//       a score for every day of a month (good and bad days).
//   GET /jyotish/settings, PUT /jyotish/settings
//       the daily horoscope notification: on or off, whose, what time.
// -----------------------------------------------------------------------------
import { Router } from "express";
import type { NextFunction, Request, Response } from "express";
import { config } from "./config.js";
import { requireJwtAuth } from "./middleware/requireJwtAuth.js";
import { TokenBucketRateLimiter } from "./ratelimit/tokenBucket.js";
import { logAudit } from "./logger.js";
import { sendValidationError } from "./utils/httpResponse.js";
import { dayScoreQuerySchema, horoscopeQuerySchema, monthScoresQuerySchema, profileIdParamSchema, settingsBodySchema } from "./validators/jyotishSchemas.js";
import { dayScore, monthScores, rashifal } from "./services/jyotish/horoscope.js";
import { chartForProfile, getProfile } from "./services/jyotish/profileService.js";
import { getSettings, saveSettings } from "./services/jyotish/settingsService.js";
import { canUse, sendPassRequired } from "./services/jyotish/passService.js";

const limiter = new TokenBucketRateLimiter("http-jyotish-horoscope");
const heavyLimiter = new TokenBucketRateLimiter("http-jyotish-month-scores");

export const jyotishHoroscopeRouter = Router();

const tooMany = (res: Response) => res.status(429).json({ success: false, error: "Too many requests. Try again in a minute." });
const notFound = (res: Response) => res.status(404).json({ success: false, error: "We couldn't find that profile." });

jyotishHoroscopeRouter.get("/jyotish/horoscope", requireJwtAuth, (req: Request, res: Response, next: NextFunction) => {
  const q = horoscopeQuerySchema.safeParse(req.query);
  if (!q.success) {
    sendValidationError(res, q.error.issues[0]?.message ?? "Invalid request");
    return;
  }
  (async () => {
    if (!(await limiter.consume(req.authUser!.userId, config.jyotish.horoscopeRateLimit))) return tooMany(res);
    const r = rashifal(q.data.period, q.data.date, q.data.tz, config.jyotish.defaultNodeType);
    if (!r) {
      sendValidationError(res, "Check the date and time zone.");
      return;
    }
    res.set("Cache-Control", "private, max-age=1800").json({ success: true, rashifal: r });
  })().catch(next);
});

jyotishHoroscopeRouter.get("/jyotish/profiles/:id/day-score", requireJwtAuth, (req: Request, res: Response, next: NextFunction) => {
  const id = profileIdParamSchema.safeParse(req.params);
  const q = dayScoreQuerySchema.safeParse(req.query);
  if (!id.success || !q.success) {
    sendValidationError(res, (!q.success && q.error.issues[0]?.message) || "Invalid request");
    return;
  }
  const userId = req.authUser!.userId;
  (async () => {
    if (!(await limiter.consume(userId, config.jyotish.horoscopeRateLimit))) return tooMany(res);
    // Round 19: the personal horoscope can be part of the pass.
    if (!(await canUse(userId, "personal_horoscope"))) return sendPassRequired(res, "personal_horoscope");
    const profile = await getProfile(userId, id.data.id);
    if (!profile) return notFound(res);
    const chart = chartForProfile(profile, config.jyotish.defaultNodeType);
    const s = chart && dayScore(chart, q.data.date, { latitude: q.data.lat, longitude: q.data.lon, timeZone: q.data.tz }, config.jyotish.defaultNodeType);
    if (!s) {
      sendValidationError(res, "Couldn't work out that day here.");
      return;
    }
    res.json({ success: true, dayScore: s });
  })().catch(next);
});

jyotishHoroscopeRouter.get("/jyotish/profiles/:id/month-scores", requireJwtAuth, (req: Request, res: Response, next: NextFunction) => {
  const id = profileIdParamSchema.safeParse(req.params);
  const q = monthScoresQuerySchema.safeParse(req.query);
  if (!id.success || !q.success) {
    sendValidationError(res, (!q.success && q.error.issues[0]?.message) || "Invalid request");
    return;
  }
  const userId = req.authUser!.userId;
  (async () => {
    if (!(await heavyLimiter.consume(userId, config.jyotish.calendarRateLimit))) return tooMany(res);
    if (!(await canUse(userId, "personal_horoscope"))) return sendPassRequired(res, "personal_horoscope");
    const profile = await getProfile(userId, id.data.id);
    if (!profile) return notFound(res);
    const chart = chartForProfile(profile, config.jyotish.defaultNodeType);
    if (!chart) {
      sendValidationError(res, "This profile's birth details need checking.");
      return;
    }
    const days = monthScores(chart, q.data.year, q.data.month, { latitude: q.data.lat, longitude: q.data.lon, timeZone: q.data.tz }, config.jyotish.defaultNodeType);
    res.json({ success: true, days });
  })().catch(next);
});

jyotishHoroscopeRouter.get("/jyotish/settings", requireJwtAuth, (req: Request, res: Response, next: NextFunction) => {
  (async () => {
    res.json({ success: true, settings: await getSettings(req.authUser!.userId) });
  })().catch(next);
});

jyotishHoroscopeRouter.put("/jyotish/settings", requireJwtAuth, (req: Request, res: Response, next: NextFunction) => {
  const b = settingsBodySchema.safeParse(req.body);
  if (!b.success) {
    sendValidationError(res, b.error.issues[0]?.message ?? "Invalid settings");
    return;
  }
  const userId = req.authUser!.userId;
  (async () => {
    if (!(await limiter.consume(userId, config.jyotish.horoscopeRateLimit))) return tooMany(res);
    if (b.data.profileId && !(await getProfile(userId, b.data.profileId))) return notFound(res);
    if (b.data.dailyPush && !b.data.profileId) {
      sendValidationError(res, "Choose whose day to send.");
      return;
    }
    const settings = await saveSettings(userId, b.data);
    logAudit("jyotish_settings_saved", { actorUserId: userId, dailyPush: settings.dailyPush }, true);
    res.json({ success: true, settings });
  })().catch(next);
});
