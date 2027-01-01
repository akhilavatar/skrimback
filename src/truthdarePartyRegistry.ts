// -----------------------------------------------------------------------------
// Truth or Dare party rooms — 2–8 friends online (see truthdarePartyService.ts).
//   POST /party/truthdare                    {name}                  create (you're host)
//   POST /party/truthdare/join               {code, name}            join by code
//   GET  /party/truthdare/age                                        {adult} — is the Couples (18+) pack offered to me
//   GET  /party/truthdare/:roomId                                    room + game (the phones poll this)
//   POST /party/truthdare/:roomId/start      {theme?, rounds?}       host starts / plays again (theme = pack)
//   POST /party/truthdare/:roomId/move       {action: choose, kind, turn} | {action: done|chicken, turn} | {action: vote, yes, turn}
//   POST /party/truthdare/:roomId/leave
//   Jan 2027, questions the players write:
//   GET    /party/truthdare/:roomId/questions                  {mine, total} (others' stay a surprise)
//   POST   /party/truthdare/:roomId/questions   {kind, text}   add one (checked: 8–140 chars, no links, no adult words)
//   DELETE /party/truthdare/:roomId/questions/:questionId     remove your own
//   POST   /party/truthdare/:roomId/report      {promptId}     report a written question that came up
// All need a real login. Own rate-limit buckets (polling every ~1 s is normal).
// -----------------------------------------------------------------------------
import { Router } from "express";
import type { Request, Response } from "express";
import { z } from "zod";
import { requireJwtAuth } from "./middleware/requireJwtAuth.js";
import { TokenBucketRateLimiter } from "./ratelimit/tokenBucket.js";
import { logAudit, logWarn } from "./logger.js";
import {
  actParty, createParty, getParty, joinParty, leaveParty, PartyError, startParty, isAdult,
  getRoomQuestions, addRoomQuestionFor, removeRoomQuestionFor, reportRoomPrompt,
} from "./services/truthdarePartyService.js";

export const truthdarePartyRouter = Router();
const readLimiter = new TokenBucketRateLimiter("http-truthdare-party-read");
const writeLimiter = new TokenBucketRateLimiter("http-truthdare-party-write");
const READ = { max: 200, windowMs: 60_000 };
const WRITE = { max: 60, windowMs: 60_000 };

const nameSchema = z.object({ name: z.string().max(60).optional() });
const joinSchema = z.object({ code: z.string().min(4).max(12), name: z.string().max(60).optional() });
const turn = z.number().int().min(0).max(40);
const moveSchema = z.union([
  z.object({ action: z.literal("choose"), kind: z.enum(["T", "D"]), turn }),
  z.object({ action: z.literal("done"), turn }),
  z.object({ action: z.literal("chicken"), turn }),
  z.object({ action: z.literal("vote"), yes: z.boolean(), turn }),
]);
const startSchema = z.object({ theme: z.string().max(20).regex(/^[a-z]+$/).optional(), rounds: z.union([z.literal(10), z.literal(15), z.literal(20)]).optional() });
const roomIdOk = (s: string) => /^[0-9a-f-]{36}$/i.test(s);

async function run(res: Response, me: string, write: boolean, fn: () => Promise<unknown>) {
  try {
    const ok = await (write ? writeLimiter : readLimiter).consume(me, write ? WRITE : READ);
    if (!ok) return res.status(429).json({ success: false, error: "Too many requests. Try again later." });
    const out = await fn();
    res.json({ success: true, ...(out === undefined ? {} : { room: out }) });
  } catch (e) {
    if (e instanceof PartyError) return res.status(e.status).json({ success: false, error: e.message });
    logWarn("truthdare party request failed", { error: (e as Error).name });
    res.status(500).json({ success: false, error: "Something went wrong." });
  }
}

truthdarePartyRouter.post("/party/truthdare", requireJwtAuth, async (req: Request, res: Response) => {
  const b = nameSchema.safeParse(req.body ?? {});
  if (!b.success) return res.status(400).json({ success: false, error: "Invalid request." });
  await run(res, req.authUser!.userId, true, () => createParty(req.authUser!.userId, b.data.name ?? ""));
});

truthdarePartyRouter.post("/party/truthdare/join", requireJwtAuth, async (req: Request, res: Response) => {
  const b = joinSchema.safeParse(req.body ?? {});
  if (!b.success) return res.status(400).json({ success: false, error: "Enter the room code." });
  await run(res, req.authUser!.userId, true, () => joinParty(req.authUser!.userId, b.data.code, b.data.name ?? ""));
});

truthdarePartyRouter.get("/party/truthdare/age", requireJwtAuth, async (req: Request, res: Response) => {
  try {
    if (!(await readLimiter.consume(req.authUser!.userId, READ))) return res.status(429).json({ success: false, error: "Too many requests. Try again later." });
    res.json({ success: true, adult: await isAdult(req.authUser!.userId) });
  } catch (e) {
    logWarn("truthdare age check failed", { error: (e as Error).name });
    res.status(500).json({ success: false, error: "Something went wrong." });
  }
});

truthdarePartyRouter.get("/party/truthdare/:roomId", requireJwtAuth, async (req: Request, res: Response) => {
  const id = String(req.params.roomId);
  if (!roomIdOk(id)) return res.status(404).json({ success: false, error: "Room not found." });
  await run(res, req.authUser!.userId, false, () => getParty(id, req.authUser!.userId));
});

truthdarePartyRouter.post("/party/truthdare/:roomId/start", requireJwtAuth, async (req: Request, res: Response) => {
  const id = String(req.params.roomId);
  if (!roomIdOk(id)) return res.status(404).json({ success: false, error: "Room not found." });
  const b = startSchema.safeParse(req.body ?? {});
  if (!b.success) return res.status(400).json({ success: false, error: "Invalid request." });
  await run(res, req.authUser!.userId, true, () => startParty(id, req.authUser!.userId, b.data.theme ?? "fun", b.data.rounds ?? 10));
});

truthdarePartyRouter.post("/party/truthdare/:roomId/move", requireJwtAuth, async (req: Request, res: Response) => {
  const id = String(req.params.roomId);
  if (!roomIdOk(id)) return res.status(404).json({ success: false, error: "Room not found." });
  const b = moveSchema.safeParse(req.body ?? {});
  if (!b.success) return res.status(400).json({ success: false, error: "Invalid move." });
  await run(res, req.authUser!.userId, true, () => actParty(id, req.authUser!.userId, b.data));
});

truthdarePartyRouter.post("/party/truthdare/:roomId/leave", requireJwtAuth, async (req: Request, res: Response) => {
  const id = String(req.params.roomId);
  if (!roomIdOk(id)) return res.status(404).json({ success: false, error: "Room not found." });
  await run(res, req.authUser!.userId, true, async () => { await leaveParty(id, req.authUser!.userId); return undefined; });
});

// ---- Jan 2027: questions the players write themselves --------------------------

const questionSchema = z.object({ kind: z.enum(["T", "D"]), text: z.string().max(400) });
const reportSchema = z.object({ promptId: z.number().int().min(0) });

async function runRaw(res: Response, me: string, write: boolean, fn: () => Promise<Record<string, unknown>>) {
  try {
    const ok = await (write ? writeLimiter : readLimiter).consume(me, write ? WRITE : READ);
    if (!ok) return res.status(429).json({ success: false, error: "Too many requests. Try again later." });
    res.json({ success: true, ...(await fn()) });
  } catch (e) {
    if (e instanceof PartyError) return res.status(e.status).json({ success: false, error: e.message });
    logWarn("truthdare party questions request failed", { error: (e as Error).name });
    res.status(500).json({ success: false, error: "Something went wrong." });
  }
}

truthdarePartyRouter.get("/party/truthdare/:roomId/questions", requireJwtAuth, async (req: Request, res: Response) => {
  const id = String(req.params.roomId);
  if (!roomIdOk(id)) return res.status(404).json({ success: false, error: "Room not found." });
  await runRaw(res, req.authUser!.userId, false, async () => ({ ...(await getRoomQuestions(id, req.authUser!.userId)) }));
});

truthdarePartyRouter.post("/party/truthdare/:roomId/questions", requireJwtAuth, async (req: Request, res: Response) => {
  const id = String(req.params.roomId);
  if (!roomIdOk(id)) return res.status(404).json({ success: false, error: "Room not found." });
  const b = questionSchema.safeParse(req.body ?? {});
  if (!b.success) return res.status(400).json({ success: false, error: "Write a truth or a dare." });
  const me = req.authUser!.userId;
  await runRaw(res, me, true, async () => {
    const out = await addRoomQuestionFor(id, me, b.data.kind, b.data.text);
    logAudit("truthdare_room_question_added", { actorUserId: me, roomId: id, kind: b.data.kind }, true);
    return { ...out };
  });
});

truthdarePartyRouter.delete("/party/truthdare/:roomId/questions/:questionId", requireJwtAuth, async (req: Request, res: Response) => {
  const id = String(req.params.roomId);
  const qid = Number(req.params.questionId);
  if (!roomIdOk(id) || !Number.isInteger(qid) || qid <= 0) return res.status(404).json({ success: false, error: "Question not found." });
  await runRaw(res, req.authUser!.userId, true, async () => ({ ...(await removeRoomQuestionFor(id, req.authUser!.userId, qid)) }));
});

truthdarePartyRouter.post("/party/truthdare/:roomId/report", requireJwtAuth, async (req: Request, res: Response) => {
  const id = String(req.params.roomId);
  if (!roomIdOk(id)) return res.status(404).json({ success: false, error: "Room not found." });
  const b = reportSchema.safeParse(req.body ?? {});
  if (!b.success) return res.status(400).json({ success: false, error: "Invalid request." });
  const me = req.authUser!.userId;
  await runRaw(res, me, true, async () => {
    const out = await reportRoomPrompt(id, me, b.data.promptId);
    logAudit("truthdare_room_question_reported", { actorUserId: me, roomId: id, authorUserId: out.authorUserId }, true);
    return {};
  });
});
