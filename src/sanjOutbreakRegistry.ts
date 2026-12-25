// -----------------------------------------------------------------------------
// Sanjeevani daily outbreak routes (all need a signed-in player):
//   GET  /games/sanj/outbreak/today — your best checked run today, your place
//        on the day's board and how many have played.
//   POST /games/sanj/outbreak       — {day, inputs}: the server replays the
//        recorded presses; a won run is recorded if it is your best.
// The mission itself comes from the date, so the app makes it on its own.
// -----------------------------------------------------------------------------
import { Router } from "express";
import type { Request, Response } from "express";
import { z } from "zod";
import { config } from "./config.js";
import { requireJwtAuth } from "./middleware/requireJwtAuth.js";
import { TokenBucketRateLimiter } from "./ratelimit/tokenBucket.js";
import { logWarn } from "./logger.js";
import { OutbreakError, getOutbreakToday, submitOutbreak } from "./services/sanjOutbreakService.js";

const readLimiter = new TokenBucketRateLimiter("http-sanj-outbreak-read");
const submitLimiter = new TokenBucketRateLimiter("http-sanj-outbreak-submit");
export const sanjOutbreakRouter = Router();

const submitSchema = z.object({ day: z.string().regex(/^\d{4}-\d{2}-\d{2}$/), inputs: z.string().min(3).max(90_000).regex(/^[0-9a-z.,]+$/) });

function fail(res: Response, e: unknown, what: string) {
  if (e instanceof OutbreakError) return res.status(e.status).json({ success: false, error: e.message });
  logWarn(`sanj outbreak ${what} failed`, { error: (e as Error).name });
  return res.status(500).json({ success: false, error: "Something went wrong." });
}

sanjOutbreakRouter.get("/games/sanj/outbreak/today", requireJwtAuth, async (req: Request, res: Response) => {
  const me = req.authUser!.userId;
  try {
    if (!(await readLimiter.consume(me, config.gamesRateLimits.read))) return res.status(429).json({ success: false, error: "Too many requests. Try again later." });
    res.json({ success: true, today: await getOutbreakToday(me) });
  } catch (e) { fail(res, e, "today"); }
});

sanjOutbreakRouter.post("/games/sanj/outbreak", requireJwtAuth, async (req: Request, res: Response) => {
  const me = req.authUser!.userId;
  const body = submitSchema.safeParse(req.body);
  if (!body.success) return res.status(400).json({ success: false, error: "That run can't be read." });
  try {
    if (!(await submitLimiter.consume(me, config.gamesRateLimits.submit))) return res.status(429).json({ success: false, error: "Too many requests. Try again later." });
    res.json({ success: true, result: await submitOutbreak(me, body.data.day, body.data.inputs) });
  } catch (e) { fail(res, e, "submit"); }
});
