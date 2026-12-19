// -----------------------------------------------------------------------------
// src/jyotishPanchangRegistry.ts — Jyotish Mitra round 6: Panchang.
//
//   GET /jyotish/panchang?date=&lat=&lon=&tz=[&profileId=]
//       one day: five limbs with end times, sun and moon times, month and
//       year, Rahu Kalam and the other timings, Hora, Choghadiya, Lagna
//       timings and Panchaka. With profileId (one of the caller's own
//       profiles) it adds that person's Tarabala and Chandrabala.
//   GET /jyotish/panchang/month?year=&month=&lat=&lon=&tz=
//       every day of a month: sunrise, sunset, Tithi, Nakshatra, Yoga.
//   GET /jyotish/calendar?year=&lat=&lon=&tz=                       (round 7)
//       festivals, vrats, Sankrantis, Pitru Paksha, eclipses, planets
//       changing sign, retrograde and direct dates, combust periods.
//   GET /jyotish/profiles/:id/tithi-birthday?year=&lat=&lon=&tz=     (round 7)
//       the dates of that person's Tithi birthday in a year.
//
// The place is rounded to two decimals (about a kilometre) before use.
// PRIVACY: places and profiles are never written to logs.
// -----------------------------------------------------------------------------
import { Router } from "express";
import type { NextFunction, Request, Response } from "express";
import { config } from "./config.js";
import { requireJwtAuth } from "./middleware/requireJwtAuth.js";
import { TokenBucketRateLimiter } from "./ratelimit/tokenBucket.js";
import { sendValidationError } from "./utils/httpResponse.js";
import { calendarYearQuerySchema, panchangMonthQuerySchema, panchangQuerySchema, profileIdParamSchema } from "./validators/jyotishSchemas.js";
import { dailyPanchang, monthlyPanchang, personalDay } from "./services/jyotish/panchang.js";
import { chartForProfile, getProfile } from "./services/jyotish/profileService.js";
import { tithiBirthday, yearCalendar } from "./services/jyotish/festivalCalendar.js";

const dayLimiter = new TokenBucketRateLimiter("http-jyotish-panchang");
const monthLimiter = new TokenBucketRateLimiter("http-jyotish-panchang-month");
const yearLimiter = new TokenBucketRateLimiter("http-jyotish-calendar");

export const jyotishPanchangRouter = Router();

const tooMany = (res: Response) => res.status(429).json({ success: false, error: "Too many requests. Try again in a minute." });

jyotishPanchangRouter.get("/jyotish/panchang", requireJwtAuth, (req: Request, res: Response, next: NextFunction) => {
  const parsed = panchangQuerySchema.safeParse(req.query);
  if (!parsed.success) {
    sendValidationError(res, parsed.error.issues[0]?.message ?? "Invalid Panchang request");
    return;
  }
  const userId = req.authUser!.userId;
  (async () => {
    if (!(await dayLimiter.consume(userId, config.jyotish.panchangRateLimit))) return tooMany(res);
    const q = parsed.data;
    const result = dailyPanchang(q.date, { latitude: q.lat, longitude: q.lon, timeZone: q.tz });
    if (!result.ok) {
      sendValidationError(res, result.error === "no_sunrise" ? "The Sun doesn't rise at this place on that day." : "Check the date and time zone.");
      return;
    }
    let personal = null;
    if (q.profileId) {
      const profile = await getProfile(userId, q.profileId);
      if (!profile) {
        res.status(404).json({ success: false, error: "We couldn't find that profile." });
        return;
      }
      const chart = chartForProfile(profile, config.jyotish.defaultNodeType);
      if (chart) personal = { profileId: profile.id, name: profile.name, ...personalDay(result.panchang, chart.summary.birthNakshatra, chart.summary.moonRashi) };
    }
    res.set("Cache-Control", "private, max-age=600").json({ success: true, panchang: result.panchang, personal });
  })().catch(next);
});

jyotishPanchangRouter.get("/jyotish/panchang/month", requireJwtAuth, (req: Request, res: Response, next: NextFunction) => {
  const parsed = panchangMonthQuerySchema.safeParse(req.query);
  if (!parsed.success) {
    sendValidationError(res, parsed.error.issues[0]?.message ?? "Invalid Panchang request");
    return;
  }
  const userId = req.authUser!.userId;
  (async () => {
    if (!(await monthLimiter.consume(userId, config.jyotish.panchangMonthRateLimit))) return tooMany(res);
    const q = parsed.data;
    const days = monthlyPanchang(q.year, q.month, { latitude: q.lat, longitude: q.lon, timeZone: q.tz });
    res.set("Cache-Control", "private, max-age=3600").json({ success: true, year: q.year, month: q.month, days });
  })().catch(next);
});

jyotishPanchangRouter.get("/jyotish/calendar", requireJwtAuth, (req: Request, res: Response, next: NextFunction) => {
  const parsed = calendarYearQuerySchema.safeParse(req.query);
  if (!parsed.success) {
    sendValidationError(res, parsed.error.issues[0]?.message ?? "Invalid calendar request");
    return;
  }
  const userId = req.authUser!.userId;
  (async () => {
    if (!(await yearLimiter.consume(userId, config.jyotish.calendarRateLimit))) return tooMany(res);
    const q = parsed.data;
    const calendar = yearCalendar(q.year, { latitude: q.lat, longitude: q.lon, timeZone: q.tz }, config.jyotish.defaultNodeType);
    res.set("Cache-Control", "private, max-age=86400").json({ success: true, calendar });
  })().catch(next);
});

jyotishPanchangRouter.get("/jyotish/profiles/:id/tithi-birthday", requireJwtAuth, (req: Request, res: Response, next: NextFunction) => {
  const id = profileIdParamSchema.safeParse(req.params);
  const parsed = calendarYearQuerySchema.safeParse(req.query);
  if (!id.success || !parsed.success) {
    sendValidationError(res, (!parsed.success && parsed.error.issues[0]?.message) || "Invalid request");
    return;
  }
  const userId = req.authUser!.userId;
  (async () => {
    if (!(await yearLimiter.consume(userId, config.jyotish.calendarRateLimit))) return tooMany(res);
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
    const q = parsed.data;
    const result = tithiBirthday(new Date(chart.birth.utc), q.year, { latitude: q.lat, longitude: q.lon, timeZone: q.tz });
    res.json({ success: true, tithiBirthday: result, timeAccuracy: chart.birth.timeAccuracy });
  })().catch(next);
});
