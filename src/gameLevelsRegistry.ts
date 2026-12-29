// -----------------------------------------------------------------------------
// src/gameLevelsRegistry.ts — level progress routes (Bubble Shooter first).
//   GET  /games/:gameType/levels                 my highest level + stars per level
//   POST /games/:gameType/levels/:level/complete {stars: 1-3, score}
//   GET/PUT/DELETE /games/:gameType/levels/save   a half-played level
//        (PUT {level, state}: continue later on any phone; Snakes & Ladders)
//   GET/PUT /games/classic-bests                  best scores in the classic games
//        (round 11, GAM-I09; PUT {bests: {game: score}} only ever raises them)
// -----------------------------------------------------------------------------
import { Router } from "express";
import type { Request, Response } from "express";
import { z } from "zod";
import { config } from "./config.js";
import { requireJwtAuth } from "./middleware/requireJwtAuth.js";
import { TokenBucketRateLimiter } from "./ratelimit/tokenBucket.js";
import { logWarn } from "./logger.js";
import { claimGifts, getFriendFarm, KhetiError, listKhetiFriends, sendGift } from "./services/khetiFriendsService.js";
import { clearSave, completeLevel, getClassicBests, getProgress, getSave, LEVEL_GAMES, LevelError, mergeClassicBests, putSave } from "./services/gameLevelsService.js";

const readLimiter = new TokenBucketRateLimiter("http-game-levels-read");
const writeLimiter = new TokenBucketRateLimiter("http-game-levels-write");
const saveLimiter = new TokenBucketRateLimiter("http-game-levels-save");

export const gameLevelsRouter = Router();

// Round 11 (GAM-I09). Registered before /games/:gameType/... so "classic-bests" is never read as a game name.
const bestsSchema = z.object({ bests: z.record(z.string().max(32), z.number().int().min(0).max(10_000_000)) });

gameLevelsRouter.get("/games/classic-bests", requireJwtAuth, async (req: Request, res: Response) => {
  const me = req.authUser!.userId;
  try {
    if (!(await readLimiter.consume(me, config.gamesRateLimits.read))) return res.status(429).json({ success: false, error: "Too many requests. Try again later." });
    res.json({ success: true, bests: await getClassicBests(me) });
  } catch (e) {
    logWarn("classic bests read failed", { error: (e as Error).name });
    res.status(500).json({ success: false, error: "Something went wrong." });
  }
});

gameLevelsRouter.put("/games/classic-bests", requireJwtAuth, async (req: Request, res: Response) => {
  const body = bestsSchema.safeParse(req.body);
  if (!body.success) return res.status(400).json({ success: false, error: "Invalid request." });
  const me = req.authUser!.userId;
  try {
    if (!(await saveLimiter.consume(me, config.gamesRateLimits.submit))) return res.status(429).json({ success: false, error: "Too many requests. Try again later." });
    res.json({ success: true, bests: await mergeClassicBests(me, body.data.bests) });
  } catch (e) {
    logWarn("classic bests save failed", { error: (e as Error).name });
    res.status(500).json({ success: false, error: "Something went wrong." });
  }
});

// Kheti Duniya round 1: which lessons and farming notes the app may show (checked by an agriculture expert, or drafts on a test server).
gameLevelsRouter.get("/games/kheti/lessons", requireJwtAuth, async (req: Request, res: Response) => {
  const me = req.authUser!.userId;
  try {
    if (!(await readLimiter.consume(me, config.gamesRateLimits.read))) return res.status(429).json({ success: false, error: "Too many requests. Try again later." });
    res.json({ success: true, checked: config.gamesReward.khetiLessonsChecked, showDrafts: config.gamesReward.khetiLessonsShowDrafts });
  } catch (e) {
    logWarn("kheti lessons config failed", { error: (e as Error).name });
    res.status(500).json({ success: false, error: "Something went wrong." });
  }
});

// Kheti Duniya round 11: friends' farms (people you follow who follow you back). Farms are found by username, never by account id.
const usernameSchema = z.object({ username: z.string().min(1).max(40).regex(/^[A-Za-z0-9._-]+$/) });
const giftSchema = z.object({ kind: z.enum(["seeds", "water"]), crop: z.string().regex(/^[a-z]{2,20}$/).optional() });
const khetiFail = (res: Response, e: unknown, what: string) => {
  if (e instanceof KhetiError) return res.status(e.status).json({ success: false, error: e.message });
  logWarn(`kheti ${what} failed`, { error: (e as Error).name });
  return res.status(500).json({ success: false, error: "Something went wrong." });
};

gameLevelsRouter.get("/games/kheti/friends", requireJwtAuth, async (req: Request, res: Response) => {
  const me = req.authUser!.userId;
  try {
    if (!(await readLimiter.consume(me, config.gamesRateLimits.read))) return res.status(429).json({ success: false, error: "Too many requests. Try again later." });
    res.json({ success: true, friends: await listKhetiFriends(me) });
  } catch (e) { khetiFail(res, e, "friends"); }
});

gameLevelsRouter.get("/games/kheti/farm/:username", requireJwtAuth, async (req: Request, res: Response) => {
  const p = usernameSchema.safeParse(req.params);
  if (!p.success) return res.status(400).json({ success: false, error: "Invalid username." });
  const me = req.authUser!.userId;
  try {
    if (!(await readLimiter.consume(me, config.gamesRateLimits.read))) return res.status(429).json({ success: false, error: "Too many requests. Try again later." });
    res.json({ success: true, farm: await getFriendFarm(me, p.data.username) });
  } catch (e) { khetiFail(res, e, "farm"); }
});

gameLevelsRouter.post("/games/kheti/farm/:username/gift", requireJwtAuth, async (req: Request, res: Response) => {
  const p = usernameSchema.safeParse(req.params);
  const b = giftSchema.safeParse(req.body);
  if (!p.success || !b.success) return res.status(400).json({ success: false, error: "Invalid request." });
  const me = req.authUser!.userId;
  try {
    if (!(await writeLimiter.consume(me, config.gamesRateLimits.submit))) return res.status(429).json({ success: false, error: "Too many requests. Try again later." });
    await sendGift(me, p.data.username, b.data.kind, b.data.crop ?? null);
    res.json({ success: true });
  } catch (e) { khetiFail(res, e, "gift"); }
});

gameLevelsRouter.post("/games/kheti/gifts/claim", requireJwtAuth, async (req: Request, res: Response) => {
  const me = req.authUser!.userId;
  try {
    if (!(await writeLimiter.consume(me, config.gamesRateLimits.submit))) return res.status(429).json({ success: false, error: "Too many requests. Try again later." });
    res.json({ success: true, gifts: await claimGifts(me) });
  } catch (e) { khetiFail(res, e, "gifts"); }
});

// Dharmakshetra round 7: which story scenes the app may show (checked by a Mahabharata scholar, or drafts on a test server).
gameLevelsRouter.get("/games/dharma/story", requireJwtAuth, async (req: Request, res: Response) => {
  const me = req.authUser!.userId;
  try {
    if (!(await readLimiter.consume(me, config.gamesRateLimits.read))) return res.status(429).json({ success: false, error: "Too many requests. Try again later." });
    res.json({ success: true, checked: config.gamesReward.dharmaStoryChecked, showDrafts: config.gamesReward.dharmaStoryShowDrafts });
  } catch (e) {
    logWarn("dharma story config failed", { error: (e as Error).name });
    res.status(500).json({ success: false, error: "Something went wrong." });
  }
});

// Indus Seal Decoder round 4: which city notes the app may show (checked by an archaeologist, or drafts on a test server).
gameLevelsRouter.get("/games/indus/notes", requireJwtAuth, async (req: Request, res: Response) => {
  const me = req.authUser!.userId;
  try {
    if (!(await readLimiter.consume(me, config.gamesRateLimits.read))) return res.status(429).json({ success: false, error: "Too many requests. Try again later." });
    res.json({ success: true, checked: config.gamesReward.indusNotesChecked, showDrafts: config.gamesReward.indusNotesShowDrafts });
  } catch (e) {
    logWarn("indus notes config failed", { error: (e as Error).name });
    res.status(500).json({ success: false, error: "Something went wrong." });
  }
});

// Gaganyaan Docking round 7 (and Chandrayaan Rover Run later): which space science notes the app may show (checked by someone who knows spaceflight, or drafts on a test server).
gameLevelsRouter.get("/games/space/notes", requireJwtAuth, async (req: Request, res: Response) => {
  const me = req.authUser!.userId;
  try {
    if (!(await readLimiter.consume(me, config.gamesRateLimits.read))) return res.status(429).json({ success: false, error: "Too many requests. Try again later." });
    res.json({ success: true, checked: config.gamesReward.spaceNotesChecked, showDrafts: config.gamesReward.spaceNotesShowDrafts });
  } catch (e) {
    logWarn("space notes config failed", { error: (e as Error).name });
    res.status(500).json({ success: false, error: "Something went wrong." });
  }
});

const bodySchema = z.object({ stars: z.number().int().min(1).max(3), score: z.number().int().min(0).max(10_000_000).optional() });

function gameOf(req: Request, res: Response): string | null {
  const g = String(req.params.gameType);
  if (!LEVEL_GAMES[g]) { res.status(404).json({ success: false, error: "Unknown game." }); return null; }
  return g;
}

gameLevelsRouter.get("/games/:gameType/levels", requireJwtAuth, async (req: Request, res: Response) => {
  const g = gameOf(req, res);
  if (!g) return;
  const me = req.authUser!.userId;
  try {
    if (!(await readLimiter.consume(me, config.gamesRateLimits.read))) return res.status(429).json({ success: false, error: "Too many requests. Try again later." });
    res.json({ success: true, progress: await getProgress(me, g) });
  } catch (e) {
    logWarn("game levels read failed", { error: (e as Error).name });
    res.status(500).json({ success: false, error: "Something went wrong." });
  }
});

gameLevelsRouter.post("/games/:gameType/levels/:level/complete", requireJwtAuth, async (req: Request, res: Response) => {
  const g = gameOf(req, res);
  if (!g) return;
  const level = Number(req.params.level);
  const body = bodySchema.safeParse(req.body);
  if (!body.success) return res.status(400).json({ success: false, error: body.error.issues[0]?.message || "Invalid request." });
  const me = req.authUser!.userId;
  try {
    // generous: a level takes at least ~20 s to play
    if (!(await writeLimiter.consume(me, config.gamesRateLimits.submit))) return res.status(429).json({ success: false, error: "Too many requests. Try again later." });
    res.json({ success: true, progress: await completeLevel(me, g, level, body.data.stars, body.data.score ?? 0) });
  } catch (e) {
    if (e instanceof LevelError) return res.status(e.status).json({ success: false, error: e.message });
    logWarn("game level complete failed", { error: (e as Error).name });
    res.status(500).json({ success: false, error: "Something went wrong." });
  }
});

const saveSchema = z.object({ level: z.number().int().min(1).max(10_000), state: z.record(z.string(), z.unknown()) });

gameLevelsRouter.get("/games/:gameType/levels/save", requireJwtAuth, async (req: Request, res: Response) => {
  const g = gameOf(req, res);
  if (!g) return;
  const me = req.authUser!.userId;
  try {
    if (!(await readLimiter.consume(me, config.gamesRateLimits.read))) return res.status(429).json({ success: false, error: "Too many requests. Try again later." });
    res.json({ success: true, save: await getSave(me, g) });
  } catch (e) {
    logWarn("game level save read failed", { error: (e as Error).name });
    res.status(500).json({ success: false, error: "Something went wrong." });
  }
});

gameLevelsRouter.put("/games/:gameType/levels/save", requireJwtAuth, async (req: Request, res: Response) => {
  const g = gameOf(req, res);
  if (!g) return;
  const body = saveSchema.safeParse(req.body);
  if (!body.success) return res.status(400).json({ success: false, error: body.error.issues[0]?.message || "Invalid request." });
  const me = req.authUser!.userId;
  try {
    // the phone saves at most every few seconds while playing
    if (!(await saveLimiter.consume(me, config.gamesRateLimits.submit))) return res.status(429).json({ success: false, error: "Too many requests. Try again later." });
    await putSave(me, g, body.data.level, body.data.state);
    res.json({ success: true });
  } catch (e) {
    if (e instanceof LevelError) return res.status(e.status).json({ success: false, error: e.message });
    logWarn("game level save failed", { error: (e as Error).name });
    res.status(500).json({ success: false, error: "Something went wrong." });
  }
});

gameLevelsRouter.delete("/games/:gameType/levels/save", requireJwtAuth, async (req: Request, res: Response) => {
  const g = gameOf(req, res);
  if (!g) return;
  const me = req.authUser!.userId;
  try {
    if (!(await saveLimiter.consume(me, config.gamesRateLimits.submit))) return res.status(429).json({ success: false, error: "Too many requests. Try again later." });
    await clearSave(me, g);
    res.json({ success: true });
  } catch (e) {
    logWarn("game level save clear failed", { error: (e as Error).name });
    res.status(500).json({ success: false, error: "Something went wrong." });
  }
});
