// -----------------------------------------------------------------------------
// src/jyotishAskRegistry.ts — Ask Jyotish Mitra (Jan 2027).
//
//   GET /jyotish/ask/questions                the 11 areas and 98 questions
//   GET /jyotish/profiles/:id/ask/:qid        one question answered for a profile
//   GET /jyotish/profiles/:id/more-reports    round 6: divisional chart readings,
//        Saturn, family, life purpose, next five years, planet returns, and
//        yantra / pooja / temple for the planets that need support
//   POST /jyotish/match/pair { aProfileId, bProfileId, kind }   round 6b:
//        friendship, business or emotional match of two of the caller's profiles
//   POST /jyotish/numerology/match { nameA, nameB, dateA?, dateB?, system }
//        round 6b: name match by numbers
//   POST /jyotish/ask/match { text, lang }    round 5: the closest catalogue
//        questions to a typed question, or a kind note for a question we never
//        answer (death, self-harm, diagnosis, a baby's sex, betting)
//
// Answers are read from the stored profile's chart; nothing is stored and the
// question is never logged.
// -----------------------------------------------------------------------------
import { Router } from "express";
import type { NextFunction, Request, Response } from "express";
import { config } from "./config.js";
import { requireJwtAuth } from "./middleware/requireJwtAuth.js";
import { TokenBucketRateLimiter } from "./ratelimit/tokenBucket.js";
import { sendValidationError } from "./utils/httpResponse.js";
import { askMatchBodySchema, askParamSchema, nameMatchBodySchema, pairMatchBodySchema } from "./validators/jyotishSchemas.js";
import { nameMatch, pairMatch } from "./services/jyotish/pairMatch.js";
import { matchQuestion } from "./services/jyotish/askMatch.js";
import { moreReports } from "./services/jyotish/reportsMore.js";
import { profileIdParamSchema } from "./validators/jyotishSchemas.js";
import { getPublishedTexts } from "./services/jyotish/textService.js";
import { answerQuestion, ASK_AREAS, ASK_QUESTIONS, askQuestion } from "./services/jyotish/ask.js";
import { chartForProfile, getProfile } from "./services/jyotish/profileService.js";

const limiter = new TokenBucketRateLimiter("http-jyotish-ask");

export const jyotishAskRouter = Router();

const tooMany = (res: Response) => res.status(429).json({ success: false, error: "Too many requests. Try again in a minute." });

const PUBLIC_QUESTIONS = ASK_QUESTIONS.map(({ id, area, label, kind, care, screen, partner }) => ({ id, area, label, kind, care, screen, partner }));

jyotishAskRouter.get("/jyotish/ask/questions", requireJwtAuth, (_req: Request, res: Response) => {
  res.set("Cache-Control", "private, max-age=3600").json({ success: true, areas: ASK_AREAS, questions: PUBLIC_QUESTIONS });
});

jyotishAskRouter.get("/jyotish/profiles/:id/ask/:qid", requireJwtAuth, (req: Request, res: Response, next: NextFunction) => {
  const p = askParamSchema.safeParse(req.params);
  if (!p.success) {
    sendValidationError(res, p.error.issues[0]?.message ?? "Invalid request");
    return;
  }
  if (!askQuestion(p.data.qid)) {
    res.status(404).json({ success: false, error: "We don't have that question." });
    return;
  }
  const userId = req.authUser!.userId;
  (async () => {
    if (!(await limiter.consume(userId, config.jyotish.askRateLimit))) return tooMany(res);
    const profile = await getProfile(userId, p.data.id);
    if (!profile) {
      res.status(404).json({ success: false, error: "We couldn't find that profile." });
      return;
    }
    const chart = chartForProfile(profile, config.jyotish.defaultNodeType);
    if (!chart) {
      sendValidationError(res, "This profile's birth details need checking.");
      return;
    }
    res.json({ success: true, answer: answerQuestion(chart, p.data.qid, new Date(), config.jyotish.defaultNodeType), timeAccuracy: chart.birth.timeAccuracy });
  })().catch(next);
});

const TITLE_KEYS = ASK_QUESTIONS.map((q) => `ask.q.${q.id}`);

jyotishAskRouter.post("/jyotish/ask/match", requireJwtAuth, (req: Request, res: Response, next: NextFunction) => {
  const b = askMatchBodySchema.safeParse(req.body ?? {});
  if (!b.success) {
    sendValidationError(res, b.error.issues[0]?.message ?? "Invalid request");
    return;
  }
  (async () => {
    if (!(await limiter.consume(req.authUser!.userId, config.jyotish.askRateLimit))) return tooMany(res);
    // The reader's own-language titles (approved or built in) help break ties; the text itself is never stored or logged.
    const texts = await getPublishedTexts(TITLE_KEYS, b.data.lang);
    const titles = new Map(ASK_QUESTIONS.map((q) => [q.id, [q.label, texts[`ask.q.${q.id}`]?.title].filter((x): x is string => !!x)]));
    res.json({ success: true, match: matchQuestion(b.data.text, titles) });
  })().catch(next);
});

jyotishAskRouter.get("/jyotish/profiles/:id/more-reports", requireJwtAuth, (req: Request, res: Response, next: NextFunction) => {
  const p = profileIdParamSchema.safeParse(req.params);
  if (!p.success) {
    sendValidationError(res, "Invalid profile");
    return;
  }
  const userId = req.authUser!.userId;
  (async () => {
    if (!(await limiter.consume(userId, config.jyotish.askRateLimit))) return tooMany(res);
    const profile = await getProfile(userId, p.data.id);
    if (!profile) {
      res.status(404).json({ success: false, error: "We couldn't find that profile." });
      return;
    }
    const chart = chartForProfile(profile, config.jyotish.defaultNodeType);
    if (!chart) {
      sendValidationError(res, "This profile's birth details need checking.");
      return;
    }
    res.json({ success: true, reports: moreReports(chart, new Date(), config.jyotish.defaultNodeType), timeAccuracy: chart.birth.timeAccuracy });
  })().catch(next);
});

jyotishAskRouter.post("/jyotish/match/pair", requireJwtAuth, (req: Request, res: Response, next: NextFunction) => {
  const b = pairMatchBodySchema.safeParse(req.body);
  if (!b.success) {
    sendValidationError(res, b.error.issues[0]?.message ?? "Invalid request");
    return;
  }
  const userId = req.authUser!.userId;
  (async () => {
    if (!(await limiter.consume(userId, config.jyotish.askRateLimit))) return tooMany(res);
    const [pa, pb] = await Promise.all([getProfile(userId, b.data.aProfileId), getProfile(userId, b.data.bProfileId)]);
    if (!pa || !pb) {
      res.status(404).json({ success: false, error: "We couldn't find that profile." });
      return;
    }
    const ca = chartForProfile(pa, config.jyotish.defaultNodeType);
    const cb = chartForProfile(pb, config.jyotish.defaultNodeType);
    if (!ca || !cb) {
      sendValidationError(res, "A profile's birth details need checking.");
      return;
    }
    res.json({
      success: true,
      a: { id: pa.id, name: pa.name, timeAccuracy: ca.birth.timeAccuracy },
      b: { id: pb.id, name: pb.name, timeAccuracy: cb.birth.timeAccuracy },
      match: pairMatch(ca, cb, b.data.kind),
    });
  })().catch(next);
});

jyotishAskRouter.post("/jyotish/numerology/match", requireJwtAuth, (req: Request, res: Response, next: NextFunction) => {
  const b = nameMatchBodySchema.safeParse(req.body);
  if (!b.success) {
    sendValidationError(res, b.error.issues[0]?.message ?? "Invalid request");
    return;
  }
  (async () => {
    if (!(await limiter.consume(req.authUser!.userId, config.jyotish.askRateLimit))) return tooMany(res);
    const m = nameMatch(b.data.nameA, b.data.nameB, b.data.system, b.data.dateA, b.data.dateB);
    if (!m) {
      sendValidationError(res, "Please write both names in English letters.");
      return;
    }
    res.json({ success: true, match: m });
  })().catch(next);
});
