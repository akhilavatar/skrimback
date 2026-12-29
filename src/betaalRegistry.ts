// -----------------------------------------------------------------------------
// Vikram aur Betaal routes (all need a signed-in player):
//   GET  /games/betaal/today?lang=hi   — tonight's riddle, four choices in a
//        shuffled order, your streak, and your answer if you've given one.
//   POST /games/betaal/answer          — {day, choice, lang?}: one try a day.
//   GET  /games/betaal/week            — this week's harder riddle.
//   POST /games/betaal/week/answer     — {week, choice}: one try a week.
//   POST /games/betaal/tales/:id/vote  — {choice}: your answer to a tale's
//        question (the first counts); returns how many picked each choice.
//   GET  /games/betaal/tales/:id/votes — the same counts, without answering.
//   GET  /games/betaal/friends         — your streak and the streaks of the
//        people you follow (round 8).
//   GET  /games/betaal/reminder        — your nightly reminder setting.
//   PUT  /games/betaal/reminder        — {enabled, hour}: opt in or out (round 10).
// Which choice is right is only sent back after you answer.
// -----------------------------------------------------------------------------
import { Router } from "express";
import type { Request, Response } from "express";
import { z } from "zod";
import { config } from "./config.js";
import { requireJwtAuth } from "./middleware/requireJwtAuth.js";
import { TokenBucketRateLimiter } from "./ratelimit/tokenBucket.js";
import { logWarn } from "./logger.js";
import { answerToday, answerWeek, BETAAL_LANGS, BetaalError, getFriendStreaks, getToday, getWeek } from "./services/betaalService.js";
import { getTaleVotes, voteTale } from "./services/betaalTalesService.js";
import { getReminder, setReminder } from "./services/betaalReminderService.js";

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

// Round 6: how players answered the tales' questions (counts only, never who).
const taleIdSchema = z.coerce.number().int().min(1).max(100);
const taleVoteSchema = z.object({ choice: z.number().int().min(0).max(5) });

betaalRouter.post("/games/betaal/tales/:id/vote", requireJwtAuth, async (req: Request, res: Response) => {
  const me = req.authUser!.userId;
  const id = taleIdSchema.safeParse(req.params.id);
  const body = taleVoteSchema.safeParse(req.body);
  if (!id.success || !body.success) return res.status(400).json({ success: false, error: "Pick one of the answers." });
  try {
    if (!(await answerLimiter.consume(me, config.gamesRateLimits.submit))) return res.status(429).json({ success: false, error: "Too many requests. Try again later." });
    res.json({ success: true, result: await voteTale(me, id.data, body.data.choice) });
  } catch (e) { fail(res, e, "tale vote"); }
});

betaalRouter.get("/games/betaal/tales/:id/votes", requireJwtAuth, async (req: Request, res: Response) => {
  const me = req.authUser!.userId;
  const id = taleIdSchema.safeParse(req.params.id);
  if (!id.success) return res.status(404).json({ success: false, error: "No such tale." });
  try {
    if (!(await readLimiter.consume(me, config.gamesRateLimits.read))) return res.status(429).json({ success: false, error: "Too many requests. Try again later." });
    res.json({ success: true, result: await getTaleVotes(id.data) });
  } catch (e) { fail(res, e, "tale votes"); }
});

// Round 8: the friends' streak board (you and the people you follow).
betaalRouter.get("/games/betaal/friends", requireJwtAuth, async (req: Request, res: Response) => {
  const me = req.authUser!.userId;
  try {
    if (!(await readLimiter.consume(me, config.gamesRateLimits.read))) return res.status(429).json({ success: false, error: "Too many requests. Try again later." });
    res.json({ success: true, result: await getFriendStreaks(me) });
  } catch (e) { fail(res, e, "friends"); }
});

// Round 10: the nightly "Betaal is waiting" reminder, off unless the player turns it on.
const reminderSchema = z.object({ enabled: z.boolean(), hour: z.number().int().min(0).max(23) });

betaalRouter.get("/games/betaal/reminder", requireJwtAuth, async (req: Request, res: Response) => {
  const me = req.authUser!.userId;
  try {
    if (!(await readLimiter.consume(me, config.gamesRateLimits.read))) return res.status(429).json({ success: false, error: "Too many requests. Try again later." });
    res.json({ success: true, result: await getReminder(me) });
  } catch (e) { fail(res, e, "reminder"); }
});

betaalRouter.put("/games/betaal/reminder", requireJwtAuth, async (req: Request, res: Response) => {
  const me = req.authUser!.userId;
  const body = reminderSchema.safeParse(req.body);
  if (!body.success) return res.status(400).json({ success: false, error: "Pick on or off and an hour." });
  try {
    if (!(await answerLimiter.consume(me, config.gamesRateLimits.submit))) return res.status(429).json({ success: false, error: "Too many requests. Try again later." });
    res.json({ success: true, result: await setReminder(me, body.data.enabled, body.data.hour) });
  } catch (e) { fail(res, e, "reminder"); }
});
