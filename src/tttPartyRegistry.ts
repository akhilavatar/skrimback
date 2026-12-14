// -----------------------------------------------------------------------------
// Tic Tac Toe party rooms (2 friends) — 2–4 friends online (see tttPartyService.ts).
//   POST /party/tictactoe                 {name}            create (you're host)
//   POST /party/tictactoe/join            {code, name}      join by code
//   GET  /party/tictactoe/:roomId                           room + game (the phones poll this)
//   POST /party/tictactoe/:roomId/start            {variant?}         host starts / plays again
//   POST /party/tictactoe/:roomId/move    {action: play|nudge, cell?}
//   POST /party/tictactoe/:roomId/leave
// All need a real login. Own rate-limit buckets (polling every ~1.5 s is normal).
// -----------------------------------------------------------------------------
import { Router } from "express";
import type { Request, Response } from "express";
import { z } from "zod";
import { requireJwtAuth } from "./middleware/requireJwtAuth.js";
import { TokenBucketRateLimiter } from "./ratelimit/tokenBucket.js";
import { logWarn } from "./logger.js";
import { actParty, createParty, getParty, joinParty, leaveParty, PartyError, startParty } from "./services/tttPartyService.js";

export const tttPartyRouter = Router();
const readLimiter = new TokenBucketRateLimiter("http-ttt-party-read");
const writeLimiter = new TokenBucketRateLimiter("http-ttt-party-write");
const READ = { max: 150, windowMs: 60_000 };
const WRITE = { max: 60, windowMs: 60_000 };

const nameSchema = z.object({ name: z.string().max(60).optional() });
const joinSchema = z.object({ code: z.string().min(4).max(12), name: z.string().max(60).optional() });
const moveSchema = z.union([
  z.object({ action: z.literal("play"), cell: z.number().int().min(0).max(80) }),
  z.object({ action: z.literal("nudge") }),
]);
const startSchema = z.object({ variant: z.enum(["v3", "v4", "v5", "v6", "v7", "ult"]).optional() });
const roomIdOk = (s: string) => /^[0-9a-f-]{36}$/i.test(s);

async function run(res: Response, me: string, write: boolean, fn: () => Promise<unknown>) {
  try {
    const ok = await (write ? writeLimiter : readLimiter).consume(me, write ? WRITE : READ);
    if (!ok) return res.status(429).json({ success: false, error: "Too many requests. Try again later." });
    const out = await fn();
    res.json({ success: true, ...(out === undefined ? {} : { room: out }) });
  } catch (e) {
    if (e instanceof PartyError) return res.status(e.status).json({ success: false, error: e.message });
    logWarn("ttt party request failed", { error: (e as Error).name });
    res.status(500).json({ success: false, error: "Something went wrong." });
  }
}

tttPartyRouter.post("/party/tictactoe", requireJwtAuth, async (req: Request, res: Response) => {
  const b = nameSchema.safeParse(req.body ?? {});
  if (!b.success) return res.status(400).json({ success: false, error: "Invalid request." });
  await run(res, req.authUser!.userId, true, () => createParty(req.authUser!.userId, b.data.name ?? ""));
});

tttPartyRouter.post("/party/tictactoe/join", requireJwtAuth, async (req: Request, res: Response) => {
  const b = joinSchema.safeParse(req.body ?? {});
  if (!b.success) return res.status(400).json({ success: false, error: "Enter the room code." });
  await run(res, req.authUser!.userId, true, () => joinParty(req.authUser!.userId, b.data.code, b.data.name ?? ""));
});

tttPartyRouter.get("/party/tictactoe/:roomId", requireJwtAuth, async (req: Request, res: Response) => {
  const id = String(req.params.roomId);
  if (!roomIdOk(id)) return res.status(404).json({ success: false, error: "Room not found." });
  await run(res, req.authUser!.userId, false, () => getParty(id, req.authUser!.userId));
});

tttPartyRouter.post("/party/tictactoe/:roomId/start", requireJwtAuth, async (req: Request, res: Response) => {
  const id = String(req.params.roomId);
  if (!roomIdOk(id)) return res.status(404).json({ success: false, error: "Room not found." });
  const b = startSchema.safeParse(req.body ?? {});
  if (!b.success) return res.status(400).json({ success: false, error: "Invalid request." });
  await run(res, req.authUser!.userId, true, () => startParty(id, req.authUser!.userId, b.data.variant ?? "v3"));
});

tttPartyRouter.post("/party/tictactoe/:roomId/move", requireJwtAuth, async (req: Request, res: Response) => {
  const id = String(req.params.roomId);
  if (!roomIdOk(id)) return res.status(404).json({ success: false, error: "Room not found." });
  const b = moveSchema.safeParse(req.body ?? {});
  if (!b.success) return res.status(400).json({ success: false, error: "Invalid move." });
  await run(res, req.authUser!.userId, true, () => actParty(id, req.authUser!.userId, b.data));
});

tttPartyRouter.post("/party/tictactoe/:roomId/leave", requireJwtAuth, async (req: Request, res: Response) => {
  const id = String(req.params.roomId);
  if (!roomIdOk(id)) return res.status(404).json({ success: false, error: "Room not found." });
  await run(res, req.authUser!.userId, true, async () => { await leaveParty(id, req.authUser!.userId); return undefined; });
});
