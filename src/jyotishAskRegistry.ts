// -----------------------------------------------------------------------------
// src/jyotishAskRegistry.ts — Ask Jyotish Mitra (Jan 2027).
//
//   GET /jyotish/ask/questions                the 11 areas and 98 questions
//   GET /jyotish/profiles/:id/ask/:qid        one question answered for a profile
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
import { askParamSchema } from "./validators/jyotishSchemas.js";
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
