// -----------------------------------------------------------------------------
// India Unbound daily case and weekly city challenge routes (round 19; all
// need a signed-in player):
//   GET  /games/unbound/special/today        — today's daily case and this
//        week's challenge: case numbers, your best, your place, players.
//   POST /games/unbound/special/:kind/open   — starts the server's clock.
//   POST /games/unbound/special/:kind/close  — {period, acts}: the server
//        replays the recorded actions and keeps your best closed case.
// The cases themselves come from the date, so the app makes them on its own.
// -----------------------------------------------------------------------------
import { Router } from "express";
import type { Request, Response } from "express";
import { z } from "zod";
import { config } from "./config.js";
import { requireJwtAuth } from "./middleware/requireJwtAuth.js";
import { TokenBucketRateLimiter } from "./ratelimit/tokenBucket.js";
import { logWarn } from "./logger.js";
import { SpecialError, closeSpecial, getSpecialToday, openSpecial, type SpecialKind } from "./services/unboundSpecialService.js";

const readLimiter = new TokenBucketRateLimiter("http-unbound-special-read");
const submitLimiter = new TokenBucketRateLimiter("http-unbound-special-submit");
export const unboundSpecialRouter = Router();

const kindSchema = z.enum(["daily", "weekly"]);
const closeSchema = z.object({ period: z.string().regex(/^\d{4}-\d{2}-\d{2}$/), acts: z.string().min(2).max(120_000) });

function fail(res: Response, e: unknown, what: string) {
  if (e instanceof SpecialError) return res.status(e.status).json({ success: false, error: e.message });
  logWarn(`unbound special ${what} failed`, { error: (e as Error).name });
  return res.status(500).json({ success: false, error: "Something went wrong." });
}

unboundSpecialRouter.get("/games/unbound/special/today", requireJwtAuth, async (req: Request, res: Response) => {
  const me = req.authUser!.userId;
  try {
    if (!(await readLimiter.consume(me, config.gamesRateLimits.read))) return res.status(429).json({ success: false, error: "Too many requests. Try again later." });
    res.json({ success: true, today: await getSpecialToday(me) });
  } catch (e) { fail(res, e, "today"); }
});

unboundSpecialRouter.post("/games/unbound/special/:kind/open", requireJwtAuth, async (req: Request, res: Response) => {
  const me = req.authUser!.userId;
  const kind = kindSchema.safeParse(req.params.kind);
  if (!kind.success) return res.status(404).json({ success: false, error: "Not found." });
  try {
    if (!(await submitLimiter.consume(me, config.gamesRateLimits.submit))) return res.status(429).json({ success: false, error: "Too many requests. Try again later." });
    res.json({ success: true, today: await openSpecial(me, kind.data as SpecialKind) });
  } catch (e) { fail(res, e, "open"); }
});

unboundSpecialRouter.post("/games/unbound/special/:kind/close", requireJwtAuth, async (req: Request, res: Response) => {
  const me = req.authUser!.userId;
  const kind = kindSchema.safeParse(req.params.kind);
  if (!kind.success) return res.status(404).json({ success: false, error: "Not found." });
  const body = closeSchema.safeParse(req.body);
  if (!body.success) return res.status(400).json({ success: false, error: "That case can't be read." });
  try {
    if (!(await submitLimiter.consume(me, config.gamesRateLimits.submit))) return res.status(429).json({ success: false, error: "Too many requests. Try again later." });
    res.json({ success: true, result: await closeSpecial(me, kind.data as SpecialKind, body.data.period, body.data.acts) });
  } catch (e) { fail(res, e, "close"); }
});
