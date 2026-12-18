// -----------------------------------------------------------------------------
// src/loveRegistry.ts — Orbit → Love mode (Compatibility vs Vibe Check).
//
// All routes need a signed-in user. Everything except GET /love/catalog and
// GET /love/me also needs the 18+ gate (date of birth on file, age >= 18).
//
//   GET    /love/catalog                 questions, Vibe Checks, prompts, intents
//   GET    /love/me                      my dating profile + eligibility (+ retries pending photo checks)
//   POST   /love/enable   {consent:true} turn Love mode on (explicit consent)
//   PUT    /love/me                      update profile / settings / pause
//   DELETE /love/me                      delete ALL my dating data (photos too)
//   POST   /love/photos   {url}          add a photo (checked by moderation first)
//   DELETE /love/photos/:id
//   PUT    /love/photos/order {orderedIds}
//   POST   /love/video    {url, frames[1-3]}   short video (frames checked)
//   DELETE /love/video
//   PUT    /love/answers  {answers:[{questionId, answer|null, importance}]}
//   PUT    /love/vibe-picks {picks:{id: "a"|"b"|null}}
//   GET    /love/discover?mode=compatibility|vibe|both
//   POST   /love/likes    {publicId, targetKind?, targetRef?, comment?}
//   GET    /love/likes
//   POST   /love/passes   {publicId}
//   GET    /love/matches
//   DELETE /love/matches/:id             unmatch
//   POST   /love/matches/:id/reveal      show your account to this match (round 9)
//   POST   /love/report   {publicId, reason, details?, block?}
//   POST   /love/block    {publicId}
//   POST   /love/matches/:id/experiment              invite to The Experiment
//   GET    /love/experiments/:id
//   POST   /love/experiments/:id/respond {accept}
//   POST   /love/experiments/:id/:step   (mind | spark | game)
//   POST   /love/experiments/:id/choice  {choice: continue|stop}
// -----------------------------------------------------------------------------
import { Router } from "express";
import type { NextFunction, Request, Response } from "express";
import { z } from "zod";
import { requireJwtAuth } from "./middleware/requireJwtAuth.js";
import { TokenBucketRateLimiter } from "./ratelimit/tokenBucket.js";
import { sendValidationError } from "./utils/httpResponse.js";
import { logAudit } from "./logger.js";
import { isAllowedMediaUrl, moderationMode } from "./services/loveModeration.js";
import {
  COMPAT_QUESTIONS, VIBE_PICKS, LOVE_PROMPTS, INTENTS, INTENT_IDS,
  EXPERIMENT_MIND, EXPERIMENT_SPARK, EXPERIMENT_GAME, COMPAT_WEIGHTS,
} from "./services/loveCatalog.js";
import * as love from "./services/loveService.js";

const readLimiter = new TokenBucketRateLimiter("http-love-read");
const writeLimiter = new TokenBucketRateLimiter("http-love-write");
const READ_RULE = { max: 120, windowMs: 60_000 };
const WRITE_RULE = { max: 60, windowMs: 60_000 };

const UUID_RE = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;
const gender = z.enum(["man", "woman", "nonbinary"]);
const mediaUrl = z.string().trim().max(2048).refine((u) => isAllowedMediaUrl(u), "Upload the photo from the app.");
const publicId = z.string().regex(UUID_RE);

const profileSchema = z
  .object({
    firstName: z.string().trim().min(1).max(30),
    gender,
    interestedIn: z.array(gender).min(1).max(3),
    intent: z.string().refine((v) => INTENT_IDS.has(v)).nullable(),
    bio: z.string().max(500),
    interests: z.array(z.string().trim().min(1).max(40)).max(12),
    prompts: z.array(z.object({ promptId: z.string().max(40), answer: z.string().max(200) })).max(love.MAX_PROMPTS),
    ageMin: z.number().int().min(18).max(99),
    ageMax: z.number().int().min(18).max(99),
    distance: z.enum(["nearby", "city", "india"]),
    discoveryMode: z.enum(["compatibility", "vibe", "both"]),
    safetyMode: z.enum(["off", "women_only", "verified_only", "liked_only"]),
    paused: z.boolean(),
  })
  .partial()
  .refine((v) => v.ageMin === undefined || v.ageMax === undefined || v.ageMin <= v.ageMax, { message: "Minimum age must be below maximum age" });

const answersSchema = z.object({
  answers: z.array(z.object({ questionId: z.string().max(40), answer: z.string().max(40).nullable(), importance: z.number().int().min(1).max(3).optional() })).max(COMPAT_QUESTIONS.length),
});
const picksSchema = z.object({ picks: z.record(z.string().max(40), z.enum(["a", "b"]).nullable()) });
const likeSchema = z.object({
  publicId,
  targetKind: z.enum(["profile", "photo", "prompt", "video"]).optional(),
  targetRef: z.string().max(80).nullable().optional(),
  comment: z.string().trim().max(200).nullable().optional(),
});
const reportSchema = z.object({
  publicId,
  reason: z.enum(["fake_profile", "inappropriate_photos", "harassment", "underage", "scam", "other"]),
  details: z.string().trim().max(1000).nullable().optional(),
  block: z.boolean().optional(),
});

const rateLimited = (res: Response) => res.status(429).json({ success: false, error: "Too many requests. Try again later." });
const notFound = (res: Response) => res.status(404).json({ success: false, error: "Not found." });
const notEligible = (res: Response) =>
  res.status(403).json({ success: false, error: "Love mode is only for people 18 and older. Add your date of birth in Personal details to continue.", code: "LOVE_NOT_ELIGIBLE" });

type Handler = (req: Request, res: Response, userId: string) => Promise<unknown>;
function route(kind: "read" | "write", fn: Handler, opts: { adultsOnly?: boolean } = { adultsOnly: true }) {
  return (req: Request, res: Response, next: NextFunction) => {
    const userId = req.authUser!.userId;
    (async () => {
      const ok = kind === "read" ? await readLimiter.consume(userId, READ_RULE) : await writeLimiter.consume(userId, WRITE_RULE);
      if (!ok) return rateLimited(res);
      if (opts.adultsOnly !== false) {
        const el = await love.getEligibility(userId);
        if (!el.eligible) return notEligible(res);
      }
      await fn(req, res, userId);
    })().catch(next);
  };
}

export const loveRouter = Router();

// ---- catalog & profile -------------------------------------------------------

loveRouter.get("/love/catalog", requireJwtAuth, route("read", async (_req, res) => {
  res.json({
    success: true,
    questions: COMPAT_QUESTIONS.map((q) => ({ id: q.id, dimension: q.dimension, text: q.text, sensitive: !!q.sensitive, options: q.options.map((o) => ({ id: o.id, label: o.label })) })),
    weights: COMPAT_WEIGHTS,
    vibePicks: VIBE_PICKS,
    prompts: LOVE_PROMPTS,
    intents: INTENTS,
    experiment: {
      mind: EXPERIMENT_MIND.map((q) => ({ id: q.id, text: q.text, options: q.options.map((o) => ({ id: o.id, label: o.label })) })),
      spark: EXPERIMENT_SPARK,
      game: EXPERIMENT_GAME,
    },
    limits: { maxPhotos: love.MAX_PHOTOS, maxPrompts: love.MAX_PROMPTS, likesPerDay: love.LIKES_PER_DAY, minSharedAnswers: love.MIN_SHARED_ANSWERS, minSharedPicks: love.MIN_SHARED_PICKS },
    photoChecks: moderationMode(),
  });
}, { adultsOnly: false }));

loveRouter.get("/love/me", requireJwtAuth, route("read", async (_req, res, me) => {
  const eligibility = await love.getEligibility(me);
  const profile = eligibility.eligible ? await love.getMyProfile(me) : null;
  res.json({ success: true, eligibility, profile });
}, { adultsOnly: false }));

loveRouter.post("/love/enable", requireJwtAuth, route("write", async (req, res, me) => {
  if (req.body?.consent !== true) return res.status(400).json({ success: false, error: "Please agree to the Love mode terms first." });
  await love.enableLove(me);
  // Medium round 6 (ORB-B08): Love's important actions are audited like Orbit's.
  logAudit("love_enabled", { actorUserId: me, consent: true }, true);
  res.json({ success: true, profile: await love.getMyProfile(me) });
}));

loveRouter.put("/love/me", requireJwtAuth, route("write", async (req, res, me) => {
  const parsed = profileSchema.safeParse(req.body);
  if (!parsed.success) return sendValidationError(res, parsed.error.issues[0]?.message ?? "Invalid request");
  if (!(await love.updateMyProfile(me, parsed.data))) return notFound(res);
  res.json({ success: true, profile: await love.getMyProfile(me) });
}));

// Deleting your data is always allowed, even if you're no longer eligible.
loveRouter.delete("/love/me", requireJwtAuth, route("write", async (_req, res, me) => {
  await love.deleteMyLoveData(me);
  logAudit("love_data_deleted", { actorUserId: me }, true);
  res.json({ success: true });
}, { adultsOnly: false }));

// ---- photos & video ------------------------------------------------------------

loveRouter.post("/love/photos", requireJwtAuth, route("write", async (req, res, me) => {
  const parsed = z.object({ url: mediaUrl }).safeParse(req.body);
  if (!parsed.success) return sendValidationError(res, parsed.error.issues[0]?.message ?? "Invalid request");
  const r = await love.addPhoto(me, parsed.data.url);
  if (r.outcome === "no_profile") return notFound(res);
  if (r.outcome === "not_yours") return res.status(400).json({ success: false, error: "Upload the photo from the app." });
  if (r.outcome === "too_many") return res.status(400).json({ success: false, error: `You can add up to ${love.MAX_PHOTOS} photos.` });
  res.status(201).json({ success: true, photo: r.photo, profile: await love.getMyProfile(me) });
}));

loveRouter.put("/love/photos/order", requireJwtAuth, route("write", async (req, res, me) => {
  const parsed = z.object({ orderedIds: z.array(z.string().regex(UUID_RE)).max(12) }).safeParse(req.body);
  if (!parsed.success) return sendValidationError(res, parsed.error.issues[0]?.message ?? "Invalid request");
  if (!(await love.reorderPhotos(me, parsed.data.orderedIds))) return notFound(res);
  res.json({ success: true, profile: await love.getMyProfile(me) });
}));

loveRouter.delete("/love/photos/:id", requireJwtAuth, route("write", async (req, res, me) => {
  if (!(await love.removePhoto(me, String(req.params.id)))) return notFound(res);
  res.json({ success: true, profile: await love.getMyProfile(me) });
}, { adultsOnly: false }));

loveRouter.post("/love/video", requireJwtAuth, route("write", async (req, res, me) => {
  const parsed = z.object({ url: mediaUrl, frames: z.array(mediaUrl).min(1).max(3) }).safeParse(req.body);
  if (!parsed.success) return sendValidationError(res, parsed.error.issues[0]?.message ?? "Invalid request");
  const v = await love.setVideo(me, parsed.data.url, parsed.data.frames);
  if (v === "not_yours") return res.status(400).json({ success: false, error: "Upload the video from the app." });
  if (!v) return notFound(res);
  res.json({ success: true, video: { url: v.url, status: v.status, reason: v.reason }, profile: await love.getMyProfile(me) });
}));

loveRouter.delete("/love/video", requireJwtAuth, route("write", async (_req, res, me) => {
  await love.removeVideo(me);
  res.json({ success: true, profile: await love.getMyProfile(me) });
}, { adultsOnly: false }));

// ---- private answers & Vibe Check picks ---------------------------------------

loveRouter.put("/love/answers", requireJwtAuth, route("write", async (req, res, me) => {
  const parsed = answersSchema.safeParse(req.body);
  if (!parsed.success) return sendValidationError(res, parsed.error.issues[0]?.message ?? "Invalid request");
  const unknownAnswer = love.findUnknownAnswer(parsed.data.answers);
  if (unknownAnswer) return sendValidationError(res, unknownAnswer);
  await love.saveAnswers(me, parsed.data.answers);
  res.json({ success: true, profile: await love.getMyProfile(me) });
}));

loveRouter.put("/love/vibe-picks", requireJwtAuth, route("write", async (req, res, me) => {
  const parsed = picksSchema.safeParse(req.body);
  if (!parsed.success) return sendValidationError(res, parsed.error.issues[0]?.message ?? "Invalid request");
  const unknownPick = love.findUnknownVibePick(parsed.data.picks);
  if (unknownPick) return sendValidationError(res, unknownPick);
  await love.saveVibePicks(me, parsed.data.picks);
  res.json({ success: true, profile: await love.getMyProfile(me) });
}));

// ---- discovery, likes, matches ---------------------------------------------------

loveRouter.get("/love/discover", requireJwtAuth, route("read", async (req, res, me) => {
  const m = z.enum(["compatibility", "vibe", "both"]).optional().safeParse(req.query.mode || undefined);
  const r = await love.discover(me, m.success ? m.data : undefined);
  if (r.outcome === "not_eligible") return notEligible(res);
  if (r.outcome === "incomplete") return res.json({ success: true, cards: [], missing: r.missing });
  res.json({ success: true, mode: r.mode, cards: r.cards, missing: [] });
}));

loveRouter.post("/love/likes", requireJwtAuth, route("write", async (req, res, me) => {
  const parsed = likeSchema.safeParse(req.body);
  if (!parsed.success) return sendValidationError(res, parsed.error.issues[0]?.message ?? "Invalid request");
  const r = await love.like(me, parsed.data.publicId, parsed.data);
  switch (r.outcome) {
    case "not_found": return notFound(res);
    case "not_eligible": return notEligible(res);
    case "incomplete": return res.status(400).json({ success: false, error: "Finish your dating profile first.", missing: r.missing });
    case "limit": return res.status(429).json({ success: false, error: `You've used today's ${love.LIKES_PER_DAY} likes. Try again tomorrow.` });
    case "already": return res.json({ success: true, matched: false, already: true });
    default:
      logAudit("love_like_sent", { actorUserId: me, toPublicId: parsed.data.publicId, matched: !!(r as { matched?: boolean }).matched }, true);
      return res.json({ success: true, ...r });
  }
}));

loveRouter.get("/love/likes", requireJwtAuth, route("read", async (_req, res, me) => {
  const r = await love.listLikes(me);
  res.json({ success: true, incoming: r?.incoming ?? [], outgoing: r?.outgoing ?? [] });
}));

loveRouter.post("/love/passes", requireJwtAuth, route("write", async (req, res, me) => {
  const parsed = z.object({ publicId }).safeParse(req.body);
  if (!parsed.success) return sendValidationError(res, parsed.error.issues[0]?.message ?? "Invalid request");
  if (!(await love.pass(me, parsed.data.publicId))) return notFound(res);
  logAudit("love_pass", { actorUserId: me, publicId: parsed.data.publicId }, true);
  res.json({ success: true });
}));

loveRouter.get("/love/matches", requireJwtAuth, route("read", async (_req, res, me) => {
  res.json({ success: true, matches: await love.listMatches(me) });
}));

loveRouter.delete("/love/matches/:id", requireJwtAuth, route("write", async (req, res, me) => {
  if (!UUID_RE.test(String(req.params.id)) || !(await love.unmatch(me, String(req.params.id)))) return notFound(res);
  logAudit("love_unmatched", { actorUserId: me, matchId: String(req.params.id) }, true);
  res.json({ success: true });
}, { adultsOnly: false }));

// Improvements round 9 (ORB-I10): show your account to a match.
loveRouter.post("/love/matches/:id/reveal", requireJwtAuth, route("write", async (req, res, me) => {
  if (!UUID_RE.test(String(req.params.id)) || !(await love.revealToMatch(me, String(req.params.id)))) return notFound(res);
  logAudit("love_match_revealed", { actorUserId: me, matchId: String(req.params.id) }, true);
  const match = (await love.listMatches(me)).find((m) => m.matchId === String(req.params.id)) ?? null;
  res.json({ success: true, match });
}));

loveRouter.post("/love/report", requireJwtAuth, route("write", async (req, res, me) => {
  const parsed = reportSchema.safeParse(req.body);
  if (!parsed.success) return sendValidationError(res, parsed.error.issues[0]?.message ?? "Invalid request");
  if (!(await love.reportFromLove(me, parsed.data.publicId, parsed.data.reason, parsed.data.details ?? null, !!parsed.data.block))) return notFound(res);
  logAudit("love_report_created", { actorUserId: me, publicId: parsed.data.publicId, reason: parsed.data.reason, alsoBlocked: !!parsed.data.block }, true);
  res.json({ success: true });
}, { adultsOnly: false }));

loveRouter.post("/love/block", requireJwtAuth, route("write", async (req, res, me) => {
  const parsed = z.object({ publicId }).safeParse(req.body);
  if (!parsed.success) return sendValidationError(res, parsed.error.issues[0]?.message ?? "Invalid request");
  if (!(await love.blockFromLove(me, parsed.data.publicId))) return notFound(res);
  logAudit("love_block_created", { actorUserId: me, publicId: parsed.data.publicId }, true);
  res.json({ success: true });
}, { adultsOnly: false }));

// ---- The Experiment ------------------------------------------------------------------

loveRouter.post("/love/matches/:id/experiment", requireJwtAuth, route("write", async (req, res, me) => {
  if (!UUID_RE.test(String(req.params.id))) return notFound(res);
  const r = await love.inviteExperiment(me, String(req.params.id));
  if (r === "not_found") return notFound(res);
  if (r === "exists") return res.status(409).json({ success: false, error: "You already have an Experiment going with this match." });
  logAudit("love_experiment_invited", { actorUserId: me, matchId: String(req.params.id) }, true);
  res.status(201).json({ success: true, experiment: r });
}));

loveRouter.get("/love/experiments/:id", requireJwtAuth, route("read", async (req, res, me) => {
  if (!UUID_RE.test(String(req.params.id))) return notFound(res);
  const e = await love.getExperiment(me, String(req.params.id));
  if (!e) return notFound(res);
  res.json({ success: true, experiment: e });
}));

loveRouter.post("/love/experiments/:id/respond", requireJwtAuth, route("write", async (req, res, me) => {
  const parsed = z.object({ accept: z.boolean() }).safeParse(req.body);
  if (!parsed.success) return sendValidationError(res, parsed.error.issues[0]?.message ?? "Invalid request");
  if (!UUID_RE.test(String(req.params.id))) return notFound(res);
  const e = await love.respondExperiment(me, String(req.params.id), parsed.data.accept);
  if (!e) return notFound(res);
  res.json({ success: true, experiment: e });
}));

loveRouter.post("/love/experiments/:id/choice", requireJwtAuth, route("write", async (req, res, me) => {
  const parsed = z.object({ choice: z.enum(["continue", "stop"]) }).safeParse(req.body);
  if (!parsed.success) return sendValidationError(res, parsed.error.issues[0]?.message ?? "Invalid request");
  if (!UUID_RE.test(String(req.params.id))) return notFound(res);
  const e = await love.chooseExperiment(me, String(req.params.id), parsed.data.choice);
  if (!e) return notFound(res);
  res.json({ success: true, experiment: e });
}));

loveRouter.post("/love/experiments/:id/:step(mind|spark|game)", requireJwtAuth, route("write", async (req, res, me) => {
  if (!UUID_RE.test(String(req.params.id))) return notFound(res);
  const body = req.body && typeof req.body === "object" ? (req.body as Record<string, unknown>) : {};
  const r = await love.submitExperimentStep(me, String(req.params.id), req.params.step as "mind" | "spark" | "game", body);
  if (r === "not_found") return notFound(res);
  if (r === "not_active") return res.status(409).json({ success: false, error: "This Experiment isn't running right now." });
  if (r === "invalid") return res.status(400).json({ success: false, error: "Please answer every question." });
  res.json({ success: true, experiment: r });
}));
