// -----------------------------------------------------------------------------
// Sanatana Dharma world (Jan 2027), for a signed-in person:
//   GET    /dharma/progress — the item ids you've finished.
//   POST   /dharma/progress — {items}: mark chapters, quizzes or verses finished.
//   DELETE /dharma/progress — start the journey over.
// -----------------------------------------------------------------------------
import { Router } from "express";
import type { NextFunction, Request, Response } from "express";
import { config } from "./config.js";
import { requireJwtAuth } from "./middleware/requireJwtAuth.js";
import { TokenBucketRateLimiter } from "./ratelimit/tokenBucket.js";
import { logAudit } from "./logger.js";
import { DharmaError, getProgress, markDone, resetProgress } from "./services/dharmaService.js";
import { dharmaMarkDoneSchema } from "./validators/dharmaSchemas.js";

const readLimiter = new TokenBucketRateLimiter("http-dharma-read");
const writeLimiter = new TokenBucketRateLimiter("http-dharma-write");
export const dharmaRouter = Router();

const tooMany = (res: Response) => res.status(429).json({ success: false, error: "Too many requests. Try again later." });

dharmaRouter.get("/dharma/progress", requireJwtAuth, async (req: Request, res: Response, next: NextFunction) => {
  const me = req.authUser!.userId;
  try {
    if (!(await readLimiter.consume(me, config.dharma.rateLimits.read))) return tooMany(res);
    res.json({ success: true, progress: await getProgress(me) });
  } catch (e) { next(e); }
});

dharmaRouter.post("/dharma/progress", requireJwtAuth, async (req: Request, res: Response, next: NextFunction) => {
  const me = req.authUser!.userId;
  const body = dharmaMarkDoneSchema.safeParse(req.body);
  if (!body.success) return res.status(400).json({ success: false, error: "Those items can't be saved." });
  try {
    if (!(await writeLimiter.consume(me, config.dharma.rateLimits.write))) return tooMany(res);
    const result = await markDone(me, body.data.items);
    res.json({ success: true, ...result, progress: await getProgress(me) });
  } catch (e) {
    if (e instanceof DharmaError) return res.status(e.status).json({ success: false, error: e.message });
    next(e);
  }
});

dharmaRouter.delete("/dharma/progress", requireJwtAuth, async (req: Request, res: Response, next: NextFunction) => {
  const me = req.authUser!.userId;
  try {
    if (!(await writeLimiter.consume(me, config.dharma.rateLimits.write))) return tooMany(res);
    await resetProgress(me);
    logAudit("dharma_progress_reset", { actorUserId: me }, true);
    res.json({ success: true, progress: await getProgress(me) });
  } catch (e) { next(e); }
});
