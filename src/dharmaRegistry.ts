// -----------------------------------------------------------------------------
// Sanatana Dharma world (Jan 2027), for a signed-in person:
//   GET    /dharma/progress — the item ids you've finished.
//   POST   /dharma/progress — {items}: mark chapters, quizzes or verses finished.
//   DELETE /dharma/progress — start the journey over.
// Speaking Krishna round 5:
//   GET    /dharma/mine — your saved verses and reflection lines (only ever yours).
//   PUT    /dharma/verses/:chapter/:verse — keep a verse in "My verses".
//   DELETE /dharma/verses/:chapter/:verse — take it out.
//   PUT    /dharma/reflections/:chapter — {text}: your private line for a chapter (empty removes it).
//   GET    /dharma/kosha — your Gyana Kosha marks: saved entries and visited temples (only ever yours).
//   PUT    /dharma/kosha/:mark/:entryId — mark an entry ("saved") or a temple ("visited").
//   DELETE /dharma/kosha/:mark/:entryId — take the mark off.
// -----------------------------------------------------------------------------
import { Router } from "express";
import type { NextFunction, Request, Response } from "express";
import { config } from "./config.js";
import { requireJwtAuth } from "./middleware/requireJwtAuth.js";
import { TokenBucketRateLimiter } from "./ratelimit/tokenBucket.js";
import { logAudit } from "./logger.js";
import { DharmaError, getProgress, markDone, resetProgress } from "./services/dharmaService.js";
import { dharmaMarkDoneSchema, dharmaReflectionSchema } from "./validators/dharmaSchemas.js";
import { isGitaVerse, listMine, saveVerse, setReflection, unsaveVerse } from "./services/dharmaVersesService.js";
import { addKoshaMark, checkKoshaMark, KoshaError, listKoshaMarks, removeKoshaMark } from "./services/dharmaKoshaService.js";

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

dharmaRouter.get("/dharma/mine", requireJwtAuth, async (req: Request, res: Response, next: NextFunction) => {
  const me = req.authUser!.userId;
  try {
    if (!(await readLimiter.consume(me, config.dharma.rateLimits.read))) return tooMany(res);
    res.json({ success: true, ...(await listMine(me)) });
  } catch (e) { next(e); }
});

const verseRoute = (handler: (me: string, chapter: number, verse: number) => Promise<void>) =>
  async (req: Request, res: Response, next: NextFunction) => {
    const me = req.authUser!.userId;
    const chapter = Number(req.params.chapter);
    const verse = Number(req.params.verse);
    if (!isGitaVerse(chapter, verse)) return res.status(400).json({ success: false, error: "That verse isn't in the Gita." });
    try {
      if (!(await writeLimiter.consume(me, config.dharma.rateLimits.write))) return tooMany(res);
      await handler(me, chapter, verse);
      res.json({ success: true, ...(await listMine(me)) });
    } catch (e) { next(e); }
  };

dharmaRouter.put("/dharma/verses/:chapter/:verse", requireJwtAuth, verseRoute(saveVerse));
dharmaRouter.delete("/dharma/verses/:chapter/:verse", requireJwtAuth, verseRoute(unsaveVerse));

dharmaRouter.put("/dharma/reflections/:chapter", requireJwtAuth, async (req: Request, res: Response, next: NextFunction) => {
  const me = req.authUser!.userId;
  const chapter = Number(req.params.chapter);
  const body = dharmaReflectionSchema.safeParse(req.body);
  if (!Number.isInteger(chapter) || chapter < 1 || chapter > 18) return res.status(400).json({ success: false, error: "That chapter isn't in the Gita." });
  if (!body.success) return res.status(400).json({ success: false, error: "Keep your line to 280 characters." });
  try {
    if (!(await writeLimiter.consume(me, config.dharma.rateLimits.write))) return tooMany(res);
    const reflection = await setReflection(me, chapter, body.data.text);
    res.json({ success: true, reflection });
  } catch (e) { next(e); }
});

// Gyana Kosha round 5: saved entries and visited temples.
dharmaRouter.get("/dharma/kosha", requireJwtAuth, async (req: Request, res: Response, next: NextFunction) => {
  const me = req.authUser!.userId;
  try {
    if (!(await readLimiter.consume(me, config.dharma.rateLimits.read))) return tooMany(res);
    res.json({ success: true, marks: await listKoshaMarks(me) });
  } catch (e) { next(e); }
});

const koshaRoute = (action: "add" | "remove") =>
  async (req: Request, res: Response, next: NextFunction) => {
    const me = req.authUser!.userId;
    try {
      const mark = checkKoshaMark(String(req.params.mark), String(req.params.entryId));
      if (!(await writeLimiter.consume(me, config.dharma.rateLimits.write))) return tooMany(res);
      if (action === "add") await addKoshaMark(me, mark, req.params.entryId);
      else await removeKoshaMark(me, mark, req.params.entryId);
      res.json({ success: true, marks: await listKoshaMarks(me) });
    } catch (e) {
      if (e instanceof KoshaError) return res.status(e.status).json({ success: false, error: e.message });
      next(e);
    }
  };

dharmaRouter.put("/dharma/kosha/:mark/:entryId", requireJwtAuth, koshaRoute("add"));
dharmaRouter.delete("/dharma/kosha/:mark/:entryId", requireJwtAuth, koshaRoute("remove"));
