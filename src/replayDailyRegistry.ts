// -----------------------------------------------------------------------------
// Daily rush (Local Train Rush) and the arcade games' daily level routes,
// all for a signed-in player (:game is train or an arcade game's key):
//   GET  /games/:game/daily/today — your best checked run today, your place on
//        the day's board and how many have played.
//   POST /games/:game/daily       — {day, inputs}: the server replays the
//        recorded taps; a won run is recorded if it is your best.
// The level itself comes from the date, so the app makes it on its own.
// -----------------------------------------------------------------------------
import { Router } from "express";
import type { NextFunction, Request, Response } from "express";
import { z } from "zod";
import { config } from "./config.js";
import { requireJwtAuth } from "./middleware/requireJwtAuth.js";
import { TokenBucketRateLimiter } from "./ratelimit/tokenBucket.js";
import { logWarn } from "./logger.js";
import { ReplayDailyError, REPLAY_GAMES, getDailyToday, submitDaily } from "./services/replayDailyService.js";

const readLimiter = new TokenBucketRateLimiter("http-replay-daily-read");
const submitLimiter = new TokenBucketRateLimiter("http-replay-daily-submit");
export const replayDailyRouter = Router();

const submitSchema = z.object({ day: z.string().regex(/^\d{4}-\d{2}-\d{2}$/), inputs: z.string().max(200_000).regex(/^[0-9a-z.,]*$/) });

function fail(res: Response, e: unknown, what: string) {
  if (e instanceof ReplayDailyError) return res.status(e.status).json({ success: false, error: e.message });
  logWarn(`replay daily ${what} failed`, { error: (e as Error).name });
  return res.status(500).json({ success: false, error: "Something went wrong." });
}
const gameParam = (req: Request) => String(req.params.game ?? "");

replayDailyRouter.get("/games/:game/daily/today", requireJwtAuth, async (req: Request, res: Response, next: NextFunction) => {
  const game = gameParam(req);
  if (!REPLAY_GAMES[game]) return next();
  const me = req.authUser!.userId;
  try {
    if (!(await readLimiter.consume(me, config.gamesRateLimits.read))) return res.status(429).json({ success: false, error: "Too many requests. Try again later." });
    res.json({ success: true, today: await getDailyToday(game, me) });
  } catch (e) { fail(res, e, "today"); }
});

replayDailyRouter.post("/games/:game/daily", requireJwtAuth, async (req: Request, res: Response, next: NextFunction) => {
  const game = gameParam(req);
  if (!REPLAY_GAMES[game]) return next();
  const me = req.authUser!.userId;
  const body = submitSchema.safeParse(req.body);
  if (!body.success) return res.status(400).json({ success: false, error: "That run can't be read." });
  try {
    if (!(await submitLimiter.consume(me, config.gamesRateLimits.submit))) return res.status(429).json({ success: false, error: "Too many requests. Try again later." });
    res.json({ success: true, result: await submitDaily(game, me, body.data.day, body.data.inputs) });
  } catch (e) { fail(res, e, "submit"); }
});
