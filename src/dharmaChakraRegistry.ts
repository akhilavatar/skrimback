// -----------------------------------------------------------------------------
// Dharmakshetra Chakravyuha routes (all need a signed-in player):
//   GET  /games/dharma/chakravyuha/today — your best today, and the fewest
//        possible moves once you have broken in yourself.
//   POST /games/dharma/chakravyuha       — {day, path}: the server replays the
//        moves; a path that reaches the middle is recorded if it is your best.
// The formation itself comes from the date, so the app makes it on its own.
// -----------------------------------------------------------------------------
import { Router } from "express";
import type { Request, Response } from "express";
import { z } from "zod";
import { config } from "./config.js";
import { requireJwtAuth } from "./middleware/requireJwtAuth.js";
import { TokenBucketRateLimiter } from "./ratelimit/tokenBucket.js";
import { logWarn } from "./logger.js";
import { ChakraError, getChakraToday, submitChakra } from "./services/dharmaChakraService.js";

const readLimiter = new TokenBucketRateLimiter("http-dharma-chakra-read");
const submitLimiter = new TokenBucketRateLimiter("http-dharma-chakra-submit");
export const dharmaChakraRouter = Router();

const submitSchema = z.object({ day: z.string().regex(/^\d{4}-\d{2}-\d{2}$/), path: z.string().regex(/^[ilrw]{1,200}$/) });

function fail(res: Response, e: unknown, what: string) {
  if (e instanceof ChakraError) return res.status(e.status).json({ success: false, error: e.message });
  logWarn(`dharma chakra ${what} failed`, { error: (e as Error).name });
  return res.status(500).json({ success: false, error: "Something went wrong." });
}

dharmaChakraRouter.get("/games/dharma/chakravyuha/today", requireJwtAuth, async (req: Request, res: Response) => {
  const me = req.authUser!.userId;
  try {
    if (!(await readLimiter.consume(me, config.gamesRateLimits.read))) return res.status(429).json({ success: false, error: "Too many requests. Try again later." });
    res.json({ success: true, today: await getChakraToday(me) });
  } catch (e) { fail(res, e, "today"); }
});

dharmaChakraRouter.post("/games/dharma/chakravyuha", requireJwtAuth, async (req: Request, res: Response) => {
  const me = req.authUser!.userId;
  const body = submitSchema.safeParse(req.body);
  if (!body.success) return res.status(400).json({ success: false, error: "Those moves can't be read." });
  try {
    if (!(await submitLimiter.consume(me, config.gamesRateLimits.submit))) return res.status(429).json({ success: false, error: "Too many requests. Try again later." });
    res.json({ success: true, result: await submitChakra(me, body.data.day, body.data.path) });
  } catch (e) { fail(res, e, "submit"); }
});
