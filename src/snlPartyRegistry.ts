// -----------------------------------------------------------------------------
// Snakes & Ladders party rooms — 2–4 friends online (see snlPartyService.ts).
//   POST /party/snakesladders                 {name}            create (you're host)
//   POST /party/snakesladders/join            {code, name}      join by code
//   GET  /party/snakesladders/:roomId                           room + game (the phones poll this)
//   POST /party/snakesladders/:roomId/start                     host starts (2–4 players)
//   POST /party/snakesladders/:roomId/move    {action: roll|choose|nudge, index?}
//   POST /party/snakesladders/:roomId/leave
// All need a real login. Own rate-limit buckets (polling every ~1.5 s is normal).
// -----------------------------------------------------------------------------
import { Router } from "express";
import type { Request, Response } from "express";
import { z } from "zod";
import { requireJwtAuth } from "./middleware/requireJwtAuth.js";
import { TokenBucketRateLimiter } from "./ratelimit/tokenBucket.js";
import { logWarn } from "./logger.js";
import { actParty, createParty, getParty, joinParty, leaveParty, PartyError, startParty } from "./services/snlPartyService.js";

export const snlPartyRouter = Router();
const readLimiter = new TokenBucketRateLimiter("http-snl-party-read");
const writeLimiter = new TokenBucketRateLimiter("http-snl-party-write");
const READ = { max: 150, windowMs: 60_000 };
const WRITE = { max: 60, windowMs: 60_000 };

const nameSchema = z.object({ name: z.string().max(60).optional() });
const joinSchema = z.object({ code: z.string().min(4).max(12), name: z.string().max(60).optional() });
const moveSchema = z.union([
  z.object({ action: z.literal("roll") }),
  z.object({ action: z.literal("choose"), index: z.number().int().min(0).max(1) }),
  z.object({ action: z.literal("nudge") }),
]);
const roomIdOk = (s: string) => /^[0-9a-f-]{36}$/i.test(s);

async function run(res: Response, me: string, write: boolean, fn: () => Promise<unknown>) {
  try {
    const ok = await (write ? writeLimiter : readLimiter).consume(me, write ? WRITE : READ);
    if (!ok) return res.status(429).json({ success: false, error: "Too many requests. Try again later." });
    const out = await fn();
    res.json({ success: true, ...(out === undefined ? {} : { room: out }) });
  } catch (e) {
    if (e instanceof PartyError) return res.status(e.status).json({ success: false, error: e.message });
    logWarn("snl party request failed", { error: (e as Error).name });
    res.status(500).json({ success: false, error: "Something went wrong." });
  }
}

snlPartyRouter.post("/party/snakesladders", requireJwtAuth, async (req: Request, res: Response) => {
  const b = nameSchema.safeParse(req.body ?? {});
  if (!b.success) return res.status(400).json({ success: false, error: "Invalid request." });
  await run(res, req.authUser!.userId, true, () => createParty(req.authUser!.userId, b.data.name ?? ""));
});

snlPartyRouter.post("/party/snakesladders/join", requireJwtAuth, async (req: Request, res: Response) => {
  const b = joinSchema.safeParse(req.body ?? {});
  if (!b.success) return res.status(400).json({ success: false, error: "Enter the room code." });
  await run(res, req.authUser!.userId, true, () => joinParty(req.authUser!.userId, b.data.code, b.data.name ?? ""));
});

snlPartyRouter.get("/party/snakesladders/:roomId", requireJwtAuth, async (req: Request, res: Response) => {
  const id = String(req.params.roomId);
  if (!roomIdOk(id)) return res.status(404).json({ success: false, error: "Room not found." });
  await run(res, req.authUser!.userId, false, () => getParty(id, req.authUser!.userId));
});

snlPartyRouter.post("/party/snakesladders/:roomId/start", requireJwtAuth, async (req: Request, res: Response) => {
  const id = String(req.params.roomId);
  if (!roomIdOk(id)) return res.status(404).json({ success: false, error: "Room not found." });
  await run(res, req.authUser!.userId, true, () => startParty(id, req.authUser!.userId));
});

snlPartyRouter.post("/party/snakesladders/:roomId/move", requireJwtAuth, async (req: Request, res: Response) => {
  const id = String(req.params.roomId);
  if (!roomIdOk(id)) return res.status(404).json({ success: false, error: "Room not found." });
  const b = moveSchema.safeParse(req.body ?? {});
  if (!b.success) return res.status(400).json({ success: false, error: "Invalid move." });
  await run(res, req.authUser!.userId, true, () => actParty(id, req.authUser!.userId, b.data));
});

snlPartyRouter.post("/party/snakesladders/:roomId/leave", requireJwtAuth, async (req: Request, res: Response) => {
  const id = String(req.params.roomId);
  if (!roomIdOk(id)) return res.status(404).json({ success: false, error: "Room not found." });
  await run(res, req.authUser!.userId, true, async () => { await leaveParty(id, req.authUser!.userId); return undefined; });
});
