// -----------------------------------------------------------------------------
// src/jyotishPalmRegistry.ts — Jyotish Mitra palmistry round P1 (Jan 2027).
//
//   GET    /jyotish/palm/options            the quiz choices (public to users)
//   GET    /jyotish/profiles/:id/palm       saved answers and the reading
//   PUT    /jyotish/profiles/:id/palm       save answers (numbers and choices)
//   DELETE /jyotish/profiles/:id/palm       forget them
//
// Own hand only: the profile must be the caller's "self" profile. No photo is
// accepted or stored; the body is a small JSON of ratios and choices.
// -----------------------------------------------------------------------------
import { Router } from "express";
import type { NextFunction, Request, Response } from "express";
import { config } from "./config.js";
import { requireJwtAuth } from "./middleware/requireJwtAuth.js";
import { TokenBucketRateLimiter } from "./ratelimit/tokenBucket.js";
import { sendValidationError } from "./utils/httpResponse.js";
import { palmAnswersSchema, profileIdParamSchema } from "./validators/jyotishSchemas.js";
import { deletePalmAnswers, getPalmAnswers, PALM_OPTIONS, palmReading, savePalmAnswers, type PalmAnswers } from "./services/jyotish/palm.js";
import { getProfile } from "./services/jyotish/profileService.js";

const limiter = new TokenBucketRateLimiter("http-jyotish-palm");
const tooMany = (res: Response) => res.status(429).json({ success: false, error: "Too many requests. Try again in a minute." });

export const jyotishPalmRouter = Router();

jyotishPalmRouter.get("/jyotish/palm/options", requireJwtAuth, (_req: Request, res: Response) => {
  res.set("Cache-Control", "private, max-age=3600").json({ success: true, options: PALM_OPTIONS });
});

/** The caller's own "self" profile, or an error already sent. */
async function ownHand(req: Request, res: Response): Promise<string | null> {
  const p = profileIdParamSchema.safeParse(req.params);
  if (!p.success) {
    sendValidationError(res, "Invalid profile");
    return null;
  }
  const userId = req.authUser!.userId;
  if (!(await limiter.consume(userId, config.jyotish.askRateLimit))) {
    tooMany(res);
    return null;
  }
  const profile = await getProfile(userId, p.data.id);
  if (!profile) {
    res.status(404).json({ success: false, error: "We couldn't find that profile." });
    return null;
  }
  if (profile.relation !== "self") {
    sendValidationError(res, "Palm reading is for your own hand only.");
    return null;
  }
  return profile.id;
}

jyotishPalmRouter.get("/jyotish/profiles/:id/palm", requireJwtAuth, (req: Request, res: Response, next: NextFunction) => {
  (async () => {
    const id = await ownHand(req, res);
    if (!id) return;
    const answers = await getPalmAnswers(req.authUser!.userId, id);
    res.json({ success: true, answers, reading: answers ? palmReading(answers) : null });
  })().catch(next);
});

jyotishPalmRouter.put("/jyotish/profiles/:id/palm", requireJwtAuth, (req: Request, res: Response, next: NextFunction) => {
  const b = palmAnswersSchema.safeParse(req.body);
  if (!b.success) {
    sendValidationError(res, b.error.issues[0]?.message ?? "Invalid answers");
    return;
  }
  (async () => {
    const id = await ownHand(req, res);
    if (!id) return;
    const answers = b.data as PalmAnswers;
    // A line counts as found on the photo only if it has a shape.
    answers.auto = (answers.auto ?? []).filter((f) => answers[f]);
    await savePalmAnswers(req.authUser!.userId, id, answers);
    res.json({ success: true, answers, reading: palmReading(answers) });
  })().catch(next);
});

jyotishPalmRouter.delete("/jyotish/profiles/:id/palm", requireJwtAuth, (req: Request, res: Response, next: NextFunction) => {
  (async () => {
    const id = await ownHand(req, res);
    if (!id) return;
    await deletePalmAnswers(req.authUser!.userId, id);
    res.json({ success: true });
  })().catch(next);
});
