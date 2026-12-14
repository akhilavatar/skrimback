// -----------------------------------------------------------------------------
// Quiz Battle party rooms — 2–8 friends online (see emojiPartyService.ts).
//   POST /party/emoji                    {name}                  create (you're host)
//   POST /party/emoji/join               {code, name}            join by code
//   GET  /party/emoji/:roomId                                    room + game (the phones poll this)
//   POST /party/emoji/:roomId/start      {theme?, rounds?}       host starts / plays again
//   POST /party/emoji/:roomId/move       {action: guess, word, q}
//   POST /party/emoji/:roomId/leave
// All need a real login. Own rate-limit buckets (polling every ~1 s is normal).
// -----------------------------------------------------------------------------
import { Router } from "express";
import type { Request, Response } from "express";
import { z } from "zod";
import { requireJwtAuth } from "./middleware/requireJwtAuth.js";
import { TokenBucketRateLimiter } from "./ratelimit/tokenBucket.js";
import { logWarn } from "./logger.js";
import { actParty, createParty, getParty, joinParty, leaveParty, PartyError, startParty } from "./services/emojiPartyService.js";

export const emojiPartyRouter = Router();
const readLimiter = new TokenBucketRateLimiter("http-emoji-party-read");
const writeLimiter = new TokenBucketRateLimiter("http-emoji-party-write");
const READ = { max: 200, windowMs: 60_000 };
const WRITE = { max: 60, windowMs: 60_000 };

const nameSchema = z.object({ name: z.string().max(60).optional() });
const joinSchema = z.object({ code: z.string().min(4).max(12), name: z.string().max(60).optional() });
const moveSchema = z.object({ action: z.literal("guess"), word: z.string().min(1).max(40), q: z.number().int().min(0).max(40) });
const startSchema = z.object({ theme: z.string().max(20).regex(/^[a-z]+$/).optional(), rounds: z.union([z.literal(5), z.literal(8), z.literal(12)]).optional() });
const roomIdOk = (s: string) => /^[0-9a-f-]{36}$/i.test(s);

async function run(res: Response, me: string, write: boolean, fn: () => Promise<unknown>) {
  try {
    const ok = await (write ? writeLimiter : readLimiter).consume(me, write ? WRITE : READ);
    if (!ok) return res.status(429).json({ success: false, error: "Too many requests. Try again later." });
    const out = await fn();
    res.json({ success: true, ...(out === undefined ? {} : { room: out }) });
  } catch (e) {
    if (e instanceof PartyError) return res.status(e.status).json({ success: false, error: e.message });
    logWarn("emoji party request failed", { error: (e as Error).name });
    res.status(500).json({ success: false, error: "Something went wrong." });
  }
}

emojiPartyRouter.post("/party/emoji", requireJwtAuth, async (req: Request, res: Response) => {
  const b = nameSchema.safeParse(req.body ?? {});
  if (!b.success) return res.status(400).json({ success: false, error: "Invalid request." });
  await run(res, req.authUser!.userId, true, () => createParty(req.authUser!.userId, b.data.name ?? ""));
});

emojiPartyRouter.post("/party/emoji/join", requireJwtAuth, async (req: Request, res: Response) => {
  const b = joinSchema.safeParse(req.body ?? {});
  if (!b.success) return res.status(400).json({ success: false, error: "Enter the room code." });
  await run(res, req.authUser!.userId, true, () => joinParty(req.authUser!.userId, b.data.code, b.data.name ?? ""));
});

emojiPartyRouter.get("/party/emoji/:roomId", requireJwtAuth, async (req: Request, res: Response) => {
  const id = String(req.params.roomId);
  if (!roomIdOk(id)) return res.status(404).json({ success: false, error: "Room not found." });
  await run(res, req.authUser!.userId, false, () => getParty(id, req.authUser!.userId));
});

emojiPartyRouter.post("/party/emoji/:roomId/start", requireJwtAuth, async (req: Request, res: Response) => {
  const id = String(req.params.roomId);
  if (!roomIdOk(id)) return res.status(404).json({ success: false, error: "Room not found." });
  const b = startSchema.safeParse(req.body ?? {});
  if (!b.success) return res.status(400).json({ success: false, error: "Invalid request." });
  await run(res, req.authUser!.userId, true, () => startParty(id, req.authUser!.userId, b.data.theme ?? "mixed", b.data.rounds ?? 8));
});

emojiPartyRouter.post("/party/emoji/:roomId/move", requireJwtAuth, async (req: Request, res: Response) => {
  const id = String(req.params.roomId);
  if (!roomIdOk(id)) return res.status(404).json({ success: false, error: "Room not found." });
  const b = moveSchema.safeParse(req.body ?? {});
  if (!b.success) return res.status(400).json({ success: false, error: "Invalid word." });
  await run(res, req.authUser!.userId, true, () => actParty(id, req.authUser!.userId, b.data));
});

emojiPartyRouter.post("/party/emoji/:roomId/leave", requireJwtAuth, async (req: Request, res: Response) => {
  const id = String(req.params.roomId);
  if (!roomIdOk(id)) return res.status(404).json({ success: false, error: "Room not found." });
  await run(res, req.authUser!.userId, true, async () => { await leaveParty(id, req.authUser!.userId); return undefined; });
});
