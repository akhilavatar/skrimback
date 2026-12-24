// -----------------------------------------------------------------------------
// Vanik with friends — 2 to 4 people in one trading game (see vanikPartyService.ts).
//   POST /party/vanik                 {name, region?, mapNo?}        create (you're host)
//   POST /party/vanik/join            {code, name}                   join by code
//   GET  /party/vanik/board                                          friends rating
//   GET  /party/vanik/:roomId                                        room + game (phones poll this)
//   POST /party/vanik/:roomId/start   {seats?, mode?, hours?}        host starts (empty seats get bots)
//   POST /party/vanik/:roomId/act     {action}                       your move
//   POST /party/vanik/:roomId/leave
// All need a real login. No coins are paid for games with friends.
// -----------------------------------------------------------------------------
import { Router } from "express";
import type { Request, Response } from "express";
import { z } from "zod";
import { requireJwtAuth } from "./middleware/requireJwtAuth.js";
import { TokenBucketRateLimiter } from "./ratelimit/tokenBucket.js";
import { logWarn } from "./logger.js";
import { actParty, createParty, friendsBoard, getParty, joinParty, leaveParty, PartyError, startParty } from "./services/vanikPartyService.js";
import { ALL_GOODS } from "./services/vanikParty/engine/goods.js";

export const vanikPartyRouter = Router();
const readLimiter = new TokenBucketRateLimiter("http-vanik-party-read");
const writeLimiter = new TokenBucketRateLimiter("http-vanik-party-write");
const READ = { max: 150, windowMs: 60_000 };
const WRITE = { max: 60, windowMs: 60_000 };

const id = z.number().int().min(0).max(1_000);
// every good in the game, from the same list the rules use
const goods = z.enum(ALL_GOODS);
export const actionSchema = z.discriminatedUnion("kind", [
  z.object({ kind: z.literal("sell"), workshop: id, to: id }),
  z.object({ kind: z.literal("online"), workshop: id, to: id }),
  z.object({ kind: z.literal("workshop"), town: id, good: goods }),
  z.object({ kind: z.literal("route"), link: id }),
  z.object({ kind: z.literal("rail"), link: id }),
  z.object({ kind: z.literal("mill"), workshop: id }),
  z.object({ kind: z.literal("warehouse"), town: id }),
  z.object({ kind: z.literal("solar"), town: id }),
  z.object({ kind: z.literal("fund"), work: id }),
  z.object({ kind: z.literal("hundi") }),
  z.object({ kind: z.literal("repay") }),
  z.object({ kind: z.literal("pass") }),
]);
const createSchema = z.object({ name: z.string().max(60).optional(), region: z.number().int().min(1).max(10).optional(), mapNo: z.number().int().min(1).max(10).optional() });
const joinSchema = z.object({ code: z.string().min(4).max(12), name: z.string().max(60).optional() });
const startSchema = z.object({ seats: z.number().int().min(2).max(4).optional(), mode: z.enum(["turns", "live"]).optional(), hours: z.union([z.literal(1), z.literal(12), z.literal(24)]).optional() });
const roomIdOk = (s: string) => /^[0-9a-f-]{36}$/i.test(s);

async function run(res: Response, me: string, write: boolean, fn: () => Promise<unknown>, key = "room") {
  try {
    const ok = await (write ? writeLimiter : readLimiter).consume(me, write ? WRITE : READ);
    if (!ok) return res.status(429).json({ success: false, error: "Too many requests. Try again later." });
    const out = await fn();
    res.json({ success: true, ...(out === undefined ? {} : { [key]: out }) });
  } catch (e) {
    if (e instanceof PartyError) return res.status(e.status).json({ success: false, error: e.message });
    logWarn("vanik party request failed", { error: (e as Error).name });
    res.status(500).json({ success: false, error: "Something went wrong." });
  }
}

vanikPartyRouter.post("/party/vanik", requireJwtAuth, async (req: Request, res: Response) => {
  const b = createSchema.safeParse(req.body ?? {});
  if (!b.success) return res.status(400).json({ success: false, error: "Invalid request." });
  await run(res, req.authUser!.userId, true, () => createParty(req.authUser!.userId, b.data.name ?? "", b.data.region ?? 1, b.data.mapNo ?? 1));
});

vanikPartyRouter.post("/party/vanik/join", requireJwtAuth, async (req: Request, res: Response) => {
  const b = joinSchema.safeParse(req.body ?? {});
  if (!b.success) return res.status(400).json({ success: false, error: "Enter the room code." });
  await run(res, req.authUser!.userId, true, () => joinParty(req.authUser!.userId, b.data.code, b.data.name ?? ""));
});

vanikPartyRouter.get("/party/vanik/board", requireJwtAuth, async (req: Request, res: Response) => {
  await run(res, req.authUser!.userId, false, () => friendsBoard(req.authUser!.userId), "board");
});

vanikPartyRouter.get("/party/vanik/:roomId", requireJwtAuth, async (req: Request, res: Response) => {
  const rid = String(req.params.roomId);
  if (!roomIdOk(rid)) return res.status(404).json({ success: false, error: "Room not found." });
  await run(res, req.authUser!.userId, false, () => getParty(rid, req.authUser!.userId));
});

vanikPartyRouter.post("/party/vanik/:roomId/start", requireJwtAuth, async (req: Request, res: Response) => {
  const rid = String(req.params.roomId);
  if (!roomIdOk(rid)) return res.status(404).json({ success: false, error: "Room not found." });
  const b = startSchema.safeParse(req.body ?? {});
  if (!b.success) return res.status(400).json({ success: false, error: "Invalid request." });
  await run(res, req.authUser!.userId, true, () => startParty(rid, req.authUser!.userId, b.data));
});

vanikPartyRouter.post("/party/vanik/:roomId/act", requireJwtAuth, async (req: Request, res: Response) => {
  const rid = String(req.params.roomId);
  if (!roomIdOk(rid)) return res.status(404).json({ success: false, error: "Room not found." });
  const b = z.object({ action: actionSchema }).safeParse(req.body ?? {});
  if (!b.success) return res.status(400).json({ success: false, error: "Invalid move." });
  await run(res, req.authUser!.userId, true, () => actParty(rid, req.authUser!.userId, b.data.action));
});

vanikPartyRouter.post("/party/vanik/:roomId/leave", requireJwtAuth, async (req: Request, res: Response) => {
  const rid = String(req.params.roomId);
  if (!roomIdOk(rid)) return res.status(404).json({ success: false, error: "Room not found." });
  await run(res, req.authUser!.userId, true, () => leaveParty(rid, req.authUser!.userId));
});
