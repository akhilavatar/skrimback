// -----------------------------------------------------------------------------
// src/jyotishProfilesRegistry.ts — Jyotish Mitra round 3: birth profiles.
//
//   GET    /jyotish/profiles              my profiles (me first)
//   POST   /jyotish/profiles              add one (others need consentConfirmed)
//   PATCH  /jyotish/profiles/:id          change one (whole body, same rules)
//   DELETE /jyotish/profiles/:id          remove it for good
//   GET    /jyotish/profiles/:id/chart    its Kundli (calculated, not stored)
//   GET    /jyotish/profiles/:id/analysis divisional charts, dignities, houses,
//                                         Ashtakavarga, Shadbala (round 4), Yogas, KP (round 5)
//   GET    /jyotish/profiles/:id/naming   newborn naming syllables (round 5)
//
// Only the owner can see or touch a profile; any other id answers 404.
// PRIVACY: birth details are never written to logs.
// -----------------------------------------------------------------------------
import { Router } from "express";
import type { NextFunction, Request, Response } from "express";
import { config } from "./config.js";
import { requireJwtAuth } from "./middleware/requireJwtAuth.js";
import { TokenBucketRateLimiter } from "./ratelimit/tokenBucket.js";
import { logAudit } from "./logger.js";
import { sendValidationError } from "./utils/httpResponse.js";
import { profileBodySchema, profileChartQuerySchema, profileIdParamSchema } from "./validators/jyotishSchemas.js";
import { analyseChart } from "./services/jyotish/analysis.js";
import { namingReport } from "./services/jyotish/naming.js";
import { chartForProfile, countProfiles, createProfile, deleteProfile, getProfile, listProfiles, updateProfile, type ProfileInput } from "./services/jyotish/profileService.js";

const readLimiter = new TokenBucketRateLimiter("http-jyotish-profiles-read");
const writeLimiter = new TokenBucketRateLimiter("http-jyotish-profiles-write");

export const jyotishProfilesRouter = Router();

const tooMany = (res: Response) => res.status(429).json({ success: false, error: "Too many requests. Try again in a minute." });
const notFound = (res: Response) => res.status(404).json({ success: false, error: "We couldn't find that profile." });

function toInput(b: ReturnType<typeof profileBodySchema.parse>): ProfileInput {
  return {
    name: b.name,
    relation: b.relation,
    gender: b.gender ?? null,
    date: b.date,
    time: b.timeAccuracy === "unknown" ? null : b.time ?? null,
    timeAccuracy: b.timeAccuracy,
    timeWindowMinutes: b.timeAccuracy === "approximate" ? b.timeWindowMinutes ?? 60 : null,
    latitude: b.latitude,
    longitude: b.longitude,
    placeLabel: b.placeLabel ?? null,
    timeZone: b.timeZone ?? null,
    utcOffsetMinutes: typeof b.utcOffsetMinutes === "number" ? b.utcOffsetMinutes : null,
    consentConfirmed: b.relation === "self" ? false : b.consentConfirmed === true,
  };
}

jyotishProfilesRouter.get("/jyotish/profiles", requireJwtAuth, (req: Request, res: Response, next: NextFunction) => {
  const userId = req.authUser!.userId;
  (async () => {
    if (!(await readLimiter.consume(userId, config.jyotish.profilesReadRateLimit))) return tooMany(res);
    res.json({ success: true, profiles: await listProfiles(userId), max: config.jyotish.maxProfilesPerUser });
  })().catch(next);
});

jyotishProfilesRouter.post("/jyotish/profiles", requireJwtAuth, (req: Request, res: Response, next: NextFunction) => {
  const parsed = profileBodySchema.safeParse(req.body);
  if (!parsed.success) return sendValidationError(res, parsed.error.issues[0]?.message ?? "Check the birth details");
  const userId = req.authUser!.userId;
  (async () => {
    if (!(await writeLimiter.consume(userId, config.jyotish.profilesWriteRateLimit))) return tooMany(res);
    if ((await countProfiles(userId)) >= config.jyotish.maxProfilesPerUser) {
      res.status(409).json({ success: false, error: `You can keep up to ${config.jyotish.maxProfilesPerUser} profiles. Remove one to add another.` });
      return;
    }
    const r = await createProfile(userId, toInput(parsed.data));
    if (r.ok === false) {
      res.status(409).json({ success: false, error: "You already have a profile for yourself. Edit that one instead." });
      return;
    }
    logAudit("jyotish_profile_created", { profileId: r.profile.id, relation: r.profile.relation, actorUserId: userId }, true);
    res.status(201).json({ success: true, profile: r.profile });
  })().catch(next);
});

jyotishProfilesRouter.patch("/jyotish/profiles/:id", requireJwtAuth, (req: Request, res: Response, next: NextFunction) => {
  const p = profileIdParamSchema.safeParse(req.params);
  if (!p.success) return notFound(res);
  const parsed = profileBodySchema.safeParse(req.body);
  if (!parsed.success) return sendValidationError(res, parsed.error.issues[0]?.message ?? "Check the birth details");
  const userId = req.authUser!.userId;
  (async () => {
    if (!(await writeLimiter.consume(userId, config.jyotish.profilesWriteRateLimit))) return tooMany(res);
    const r = await updateProfile(userId, p.data.id, toInput(parsed.data));
    if (!r) return notFound(res);
    if (r.ok === false) {
      res.status(409).json({ success: false, error: "You already have a profile for yourself." });
      return;
    }
    logAudit("jyotish_profile_updated", { profileId: r.profile.id, actorUserId: userId }, true);
    res.json({ success: true, profile: r.profile });
  })().catch(next);
});

jyotishProfilesRouter.delete("/jyotish/profiles/:id", requireJwtAuth, (req: Request, res: Response, next: NextFunction) => {
  const p = profileIdParamSchema.safeParse(req.params);
  if (!p.success) return notFound(res);
  const userId = req.authUser!.userId;
  (async () => {
    if (!(await writeLimiter.consume(userId, config.jyotish.profilesWriteRateLimit))) return tooMany(res);
    if (!(await deleteProfile(userId, p.data.id))) return notFound(res);
    logAudit("jyotish_profile_deleted", { profileId: p.data.id, actorUserId: userId }, true);
    res.json({ success: true });
  })().catch(next);
});

jyotishProfilesRouter.get("/jyotish/profiles/:id/chart", requireJwtAuth, (req: Request, res: Response, next: NextFunction) => {
  const p = profileIdParamSchema.safeParse(req.params);
  const q = profileChartQuerySchema.safeParse(req.query);
  if (!p.success) return notFound(res);
  if (!q.success) return sendValidationError(res, "Invalid option");
  const userId = req.authUser!.userId;
  (async () => {
    if (!(await readLimiter.consume(userId, config.jyotish.profilesReadRateLimit))) return tooMany(res);
    const profile = await getProfile(userId, p.data.id);
    if (!profile) return notFound(res);
    const chart = chartForProfile(profile, q.data.nodeType ?? config.jyotish.defaultNodeType);
    if (!chart) return sendValidationError(res, "This profile's birth details need fixing. Edit the profile and save it again.");
    res.json({ success: true, profile, chart });
  })().catch(next);
});

jyotishProfilesRouter.get("/jyotish/profiles/:id/analysis", requireJwtAuth, (req: Request, res: Response, next: NextFunction) => {
  const p = profileIdParamSchema.safeParse(req.params);
  const q = profileChartQuerySchema.safeParse(req.query);
  if (!p.success) return notFound(res);
  if (!q.success) return sendValidationError(res, "Invalid option");
  const userId = req.authUser!.userId;
  (async () => {
    if (!(await readLimiter.consume(userId, config.jyotish.profilesReadRateLimit))) return tooMany(res);
    const profile = await getProfile(userId, p.data.id);
    if (!profile) return notFound(res);
    const chart = chartForProfile(profile, q.data.nodeType ?? config.jyotish.defaultNodeType);
    if (!chart) return sendValidationError(res, "This profile's birth details need fixing. Edit the profile and save it again.");
    res.json({ success: true, analysis: analyseChart(chart) });
  })().catch(next);
});

jyotishProfilesRouter.get("/jyotish/profiles/:id/naming", requireJwtAuth, (req: Request, res: Response, next: NextFunction) => {
  const p = profileIdParamSchema.safeParse(req.params);
  if (!p.success) return notFound(res);
  const userId = req.authUser!.userId;
  (async () => {
    if (!(await readLimiter.consume(userId, config.jyotish.profilesReadRateLimit))) return tooMany(res);
    const profile = await getProfile(userId, p.data.id);
    if (!profile) return notFound(res);
    const chart = chartForProfile(profile, config.jyotish.defaultNodeType);
    if (!chart) return sendValidationError(res, "This profile's birth details need fixing. Edit the profile and save it again.");
    res.json({ success: true, naming: namingReport(chart), timeAccuracy: chart.birth.timeAccuracy });
  })().catch(next);
});
