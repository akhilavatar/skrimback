// -----------------------------------------------------------------------------
// Vikram aur Betaal routes (all need a signed-in player):
//   GET  /games/betaal/today?lang=hi   — tonight's riddle, four choices in a
//        shuffled order, your streak, and your answer if you've given one.
//   POST /games/betaal/answer          — {day, choice, lang?}: one try a day.
//   GET  /games/betaal/week            — this week's harder riddle.
//   POST /games/betaal/week/answer     — {week, choice}: one try a week.
// Which choice is right is only sent back after you answer.
// -----------------------------------------------------------------------------
import { Router } from "express";
import type { Request, Response } from "express";
import { z } from "zod";
import { config } from "./config.js";
import { requireJwtAuth } from "./middleware/requireJwtAuth.js";
import { TokenBucketRateLimiter } from "./ratelimit/tokenBucket.js";
import { logWarn } from "./logger.js";
import { answerToday, answerWeek, BETAAL_LANGS, BetaalError, getToday, getWeek } from "./services/betaalService.js";

const readLimiter = new TokenBucketRateLimiter("http-betaal-read");
const answerLimiter = new TokenBucketRateLimiter("http-betaal-answer");

export const betaalRouter = Router();

const langSchema = z.enum(BETAAL_LANGS).catch("en");
const answerSchema = z.object({
  day: z.string().regex(/^\d{4}-\d{2}-\d{2}$/),
  choice: z.number().int().min(0).max(3),
  lang: z.enum(BETAAL_LANGS).optional(),
});

function fail(res: Response, e: unknown, what: string) {
  if (e instanceof BetaalError) return res.status(e.status).json({ success: false, error: e.message });
  logWarn(`betaal ${what} failed`, { error: (e as Error).name });
  return res.status(500).json({ success: false, error: "Something went wrong." });
}

betaalRouter.get("/games/betaal/today", requireJwtAuth, async (req: Request, res: Response) => {
  const me = req.authUser!.userId;
  try {
    if (!(await readLimiter.consume(me, config.gamesRateLimits.read))) return res.status(429).json({ success: false, error: "Too many requests. Try again later." });
    res.json({ success: true, today: await getToday(me, langSchema.parse(req.query.lang)) });
  } catch (e) { fail(res, e, "today"); }
});

betaalRouter.post("/games/betaal/answer", requireJwtAuth, async (req: Request, res: Response) => {
  const me = req.authUser!.userId;
  const body = answerSchema.safeParse(req.body);
  if (!body.success) return res.status(400).json({ success: false, error: "Pick one of the four answers." });
  try {
    if (!(await answerLimiter.consume(me, config.gamesRateLimits.submit))) return res.status(429).json({ success: false, error: "Too many requests. Try again later." });
    res.json({ success: true, result: await answerToday(me, body.data.day, body.data.choice, body.data.lang ?? "en") });
  } catch (e) { fail(res, e, "answer"); }
});

const weekAnswerSchema = z.object({ week: z.string().regex(/^\d{4}-\d{2}-\d{2}$/), choice: z.number().int().min(0).max(3) });

betaalRouter.get("/games/betaal/week", requireJwtAuth, async (req: Request, res: Response) => {
  const me = req.authUser!.userId;
  try {
    if (!(await readLimiter.consume(me, config.gamesRateLimits.read))) return res.status(429).json({ success: false, error: "Too many requests. Try again later." });
    res.json({ success: true, week: await getWeek(me) });
  } catch (e) { fail(res, e, "week"); }
});

betaalRouter.post("/games/betaal/week/answer", requireJwtAuth, async (req: Request, res: Response) => {
  const me = req.authUser!.userId;
  const body = weekAnswerSchema.safeParse(req.body);
  if (!body.success) return res.status(400).json({ success: false, error: "Pick one of the four answers." });
  try {
    if (!(await answerLimiter.consume(me, config.gamesRateLimits.submit))) return res.status(429).json({ success: false, error: "Too many requests. Try again later." });
    res.json({ success: true, result: await answerWeek(me, body.data.week, body.data.choice) });
  } catch (e) { fail(res, e, "week answer"); }
});
