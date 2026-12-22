// -----------------------------------------------------------------------------
// src/jyotishNamesRegistry.ts — Jyotish Mitra round 22: names.
//
//   GET    /jyotish/names/nakshatra?name=          Nama Rashi: the Nakshatra
//          pada and sign of a name's first sound
//   GET    /jyotish/baby-names?sounds=Chu,Che&gender=   approved names
//   GET    /jyotish/profiles/:id/baby-names?gender=&style=   the newborn's pada
//   POST   /jyotish/baby-names/from-birth  { date, time, latitude, longitude,
//          timeZone, gender?, style }  round 44: no saved profile needed
//          sound (and the other three of the Nakshatra) with matching names
//   Editor (JYOTISH_EDITOR_USER_IDS or approvers; 404 for anyone else):
//   GET    /jyotish/editor/baby-names              every name
//   POST   /jyotish/editor/baby-names              add one (approvers may
//          add it approved; editors' names wait for an approver)
//   POST   /jyotish/editor/baby-names/:id/approve  { approved } (approvers)
//   DELETE /jyotish/editor/baby-names/:id          remove one (approvers)
//
// Round 44: about 1,450 built-in names with meanings come with the app; the
// astrologer's approved names are shown first and override a built-in name
// of the same spelling. Names typed by users are
// never logged.
// -----------------------------------------------------------------------------
import { Router } from "express";
import type { NextFunction, Request, Response } from "express";
import { config } from "./config.js";
import { requireJwtAuth } from "./middleware/requireJwtAuth.js";
import { TokenBucketRateLimiter } from "./ratelimit/tokenBucket.js";
import { sendValidationError } from "./utils/httpResponse.js";
import {
  babyFromBirthBodySchema,
  babyNameApproveBodySchema,
  babyNameBodySchema,
  babyNameIdParamSchema,
  babyNamesQuerySchema,
  nameQuerySchema,
  profileBabyNamesQuerySchema,
  profileIdParamSchema,
} from "./validators/jyotishSchemas.js";
import { addBabyName, allBabyNames, babyNames, isKnownSound, nameNakshatra, removeBabyName, setBabyNameApproved } from "./services/jyotish/names.js";
import { namingReport } from "./services/jyotish/naming.js";
import { chartForProfile, getProfile } from "./services/jyotish/profileService.js";
import { buildChart, type BirthChart } from "./services/jyotish/chartService.js";
import { builtInBabyNames, mergeNames, padasOf, type NameStyle } from "./services/jyotish/babyNameList.js";
import type { Gender as NameGender } from "./services/jyotish/names.js";

/** Names for a chart: the pada's names and the whole Nakshatra's, editor's first then built-in. */
async function namesForChart(chart: BirthChart, gender: NameGender, style: NameStyle) {
  const naming = namingReport(chart);
  const pada = [{ nakshatra: naming.nakshatra, pada: naming.pada }];
  const all = padasOf(naming.nakshatra);
  const [padaDb, nakDb] = await Promise.all([babyNames([naming.syllable], gender), babyNames(naming.nakshatraSyllables, gender)]);
  return {
    naming,
    padaNames: mergeNames(padaDb, builtInBabyNames(pada, gender, style), pada),
    nakshatraNames: mergeNames(nakDb, builtInBabyNames(all, gender, style), all),
  };
}
const toNameGender = (g: "male" | "female" | "other" | null | undefined): NameGender => (g === "male" ? "boy" : g === "female" ? "girl" : "any");
import { logAudit } from "./logger.js";

const readLimiter = new TokenBucketRateLimiter("http-jyotish-names");
const writeLimiter = new TokenBucketRateLimiter("http-jyotish-names-write");

export const jyotishNamesRouter = Router();

const canApprove = (userId: string) => config.jyotish.approverUserIds.includes(userId);
const canEdit = (userId: string) => canApprove(userId) || config.jyotish.editorUserIds.includes(userId);
const notFound = (res: Response) => res.status(404).json({ success: false, error: "Not found." });
const tooMany = (res: Response) => res.status(429).json({ success: false, error: "Too many requests. Try again in a minute." });

jyotishNamesRouter.get("/jyotish/names/nakshatra", requireJwtAuth, (req: Request, res: Response, next: NextFunction) => {
  const q = nameQuerySchema.safeParse(req.query);
  if (!q.success) {
    sendValidationError(res, q.error.issues[0]?.message ?? "Invalid name");
    return;
  }
  (async () => {
    if (!(await readLimiter.consume(req.authUser!.userId, config.jyotish.horoscopeRateLimit))) return tooMany(res);
    res.json({ success: true, matches: nameNakshatra(q.data.name) });
  })().catch(next);
});

jyotishNamesRouter.get("/jyotish/baby-names", requireJwtAuth, (req: Request, res: Response, next: NextFunction) => {
  const q = babyNamesQuerySchema.safeParse(req.query);
  if (!q.success) {
    sendValidationError(res, q.error.issues[0]?.message ?? "Invalid request");
    return;
  }
  (async () => {
    if (!(await readLimiter.consume(req.authUser!.userId, config.jyotish.horoscopeRateLimit))) return tooMany(res);
    res.json({ success: true, names: await babyNames(q.data.sounds, q.data.gender) });
  })().catch(next);
});

jyotishNamesRouter.get("/jyotish/profiles/:id/baby-names", requireJwtAuth, (req: Request, res: Response, next: NextFunction) => {
  const id = profileIdParamSchema.safeParse(req.params);
  const q = profileBabyNamesQuerySchema.safeParse(req.query);
  if (!id.success || !q.success) {
    sendValidationError(res, "Invalid request");
    return;
  }
  const userId = req.authUser!.userId;
  (async () => {
    if (!(await readLimiter.consume(userId, config.jyotish.horoscopeRateLimit))) return tooMany(res);
    const profile = await getProfile(userId, id.data.id);
    if (!profile) return notFound(res);
    const chart = chartForProfile(profile, config.jyotish.defaultNodeType);
    if (!chart) {
      sendValidationError(res, "This profile's birth details need checking.");
      return;
    }
    const r = await namesForChart(chart, q.data.gender, q.data.style);
    res.json({ success: true, ...r, timeAccuracy: chart.birth.timeAccuracy });
  })().catch(next);
});

jyotishNamesRouter.post("/jyotish/baby-names/from-birth", requireJwtAuth, (req: Request, res: Response, next: NextFunction) => {
  const b = babyFromBirthBodySchema.safeParse(req.body);
  if (!b.success) {
    sendValidationError(res, b.error.issues[0]?.message ?? "Check the birth details");
    return;
  }
  (async () => {
    if (!(await readLimiter.consume(req.authUser!.userId, config.jyotish.horoscopeRateLimit))) return tooMany(res);
    const built = buildChart({
      date: b.data.date,
      time: b.data.time,
      timeAccuracy: "exact",
      latitude: b.data.latitude,
      longitude: b.data.longitude,
      timeZone: b.data.timeZone,
      nodeType: config.jyotish.defaultNodeType,
    });
    if (!built.ok) {
      sendValidationError(res, "Check the birth date, time and place.");
      return;
    }
    // Nothing about the baby is stored or logged; the chart is used once for the names.
    const r = await namesForChart(built.chart, toNameGender(b.data.gender), b.data.style);
    res.json({ success: true, ...r, timeAccuracy: "exact" });
  })().catch(next);
});

// ---- editor ----

jyotishNamesRouter.get("/jyotish/editor/baby-names", requireJwtAuth, (req: Request, res: Response, next: NextFunction) => {
  const userId = req.authUser!.userId;
  if (!canEdit(userId)) return void notFound(res);
  (async () => {
    res.json({ success: true, names: await allBabyNames(), canApprove: canApprove(userId) });
  })().catch(next);
});

jyotishNamesRouter.post("/jyotish/editor/baby-names", requireJwtAuth, (req: Request, res: Response, next: NextFunction) => {
  const userId = req.authUser!.userId;
  if (!canEdit(userId)) return void notFound(res);
  const b = babyNameBodySchema.safeParse(req.body);
  if (!b.success) {
    sendValidationError(res, b.error.issues[0]?.message ?? "Invalid name");
    return;
  }
  if (!isKnownSound(b.data.syllable)) {
    sendValidationError(res, "Pick the first sound from the Nakshatra table.");
    return;
  }
  (async () => {
    if (!(await writeLimiter.consume(userId, config.jyotish.editorWriteRateLimit))) return tooMany(res);
    const r = await addBabyName(userId, { ...b.data, syllable: b.data.syllable.toLowerCase(), approved: b.data.approved && canApprove(userId) });
    if (!r.ok) {
      res.status(409).json({ success: false, error: "That name is already in the list." });
      return;
    }
    logAudit("jyotish_baby_name_added", { id: r.name.id, actorUserId: userId }, true);
    res.status(201).json({ success: true, name: r.name });
  })().catch(next);
});

jyotishNamesRouter.post("/jyotish/editor/baby-names/:id/approve", requireJwtAuth, (req: Request, res: Response, next: NextFunction) => {
  const userId = req.authUser!.userId;
  if (!canApprove(userId)) return void notFound(res);
  const id = babyNameIdParamSchema.safeParse(req.params);
  const b = babyNameApproveBodySchema.safeParse(req.body);
  if (!id.success || !b.success) {
    sendValidationError(res, "Invalid request");
    return;
  }
  (async () => {
    const n = await setBabyNameApproved(id.data.id, b.data.approved);
    if (!n) return notFound(res);
    logAudit("jyotish_baby_name_approved", { id: n.id, approved: n.approved, actorUserId: userId }, true);
    res.json({ success: true, name: n });
  })().catch(next);
});

jyotishNamesRouter.delete("/jyotish/editor/baby-names/:id", requireJwtAuth, (req: Request, res: Response, next: NextFunction) => {
  const userId = req.authUser!.userId;
  if (!canApprove(userId)) return void notFound(res);
  const id = babyNameIdParamSchema.safeParse(req.params);
  if (!id.success) {
    sendValidationError(res, "Invalid name");
    return;
  }
  (async () => {
    if (!(await removeBabyName(id.data.id))) return notFound(res);
    logAudit("jyotish_baby_name_removed", { id: id.data.id, actorUserId: userId }, true);
    res.json({ success: true });
  })().catch(next);
});
