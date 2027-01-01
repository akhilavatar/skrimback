// -----------------------------------------------------------------------------
// src/gamesRegistry.ts
//
// Real score persistence for Discover's solo games (Snake, Emoji Guess).
// Root cause: both games run entirely client-side today — a score is
// whatever the client claims it is. See src/services/gamesService.ts's
// module doc comment for the full design, including the honest
// anti-cheat scoping note (a sanity ceiling, not full server-authoritative
// gameplay simulation).
//
// Routes (all requireJwtAuth — accessToken-only, same single checkpoint
// every other authenticated route in this repo uses):
//   POST /games/:gameType/start          — issues a fresh, short-lived
//     session token. A client calls this right before starting a real
//     play session; the returned token is required by submit-score.
//   POST /games/:gameType/submit-score   — {sessionToken, score}.
//     Consumes the session (one submission per session, ever), applies a
//     basic sanity ceiling, and on success: persists the score, credits
//     real coins (Phase 8A), awards real Pulse Score (Phase 8B), and
//     checks whether this score wins any open Game Challenge (Phase 15).
//   GET  /games/:gameType/leaderboard    — real top scores, one per
//     distinct player, with real profile info.
//   GET  /games/:gameType/my-best        — the caller's own personal
//     best for this game type.
// -----------------------------------------------------------------------------

import { Router } from "express";
import type { NextFunction, Request, Response } from "express";
import { config } from "./config.js";
import { requireJwtAuth } from "./middleware/requireJwtAuth.js";
import { TokenBucketRateLimiter } from "./ratelimit/tokenBucket.js";
import { logInfo, logWarn, logAudit } from "./logger.js";
import { sendValidationError } from "./utils/httpResponse.js";
import { gameTypeParamSchema, submitScoreSchema, leaderboardQuerySchema } from "./validators/gamesSchemas.js";
import { isServerScoredType, startGameSession, submitScore, getLeaderboard, getOverallLeaderboard, getMyBest, getMyBests, getVanaraLevelFriends } from "./services/gamesService.js";
import { z } from "zod";
import { gamesRequestsTotal } from "./metrics/definitions.js";

const startLimiter = new TokenBucketRateLimiter("http-games-start");
const submitLimiter = new TokenBucketRateLimiter("http-games-submit");
const readLimiter = new TokenBucketRateLimiter("http-games-read");
const START_RATE_LIMIT = config.gamesRateLimits.start;
const SUBMIT_RATE_LIMIT = config.gamesRateLimits.submit;
const READ_RATE_LIMIT = config.gamesRateLimits.read;

const gamesRouter = Router();

function rateLimited(res: Response, action: string): void {
  gamesRequestsTotal.inc({ action, outcome: "rate_limited" });
  res.status(429).json({ success: false, error: "Too many requests. Try again later." });
}

gamesRouter.post("/games/:gameType/start", requireJwtAuth, (req: Request, res: Response, next: NextFunction) => {
  const paramsParsed = gameTypeParamSchema.safeParse(req.params);
  if (!paramsParsed.success) {
    gamesRequestsTotal.inc({ action: "start", outcome: "invalid" });
    sendValidationError(res, paramsParsed.error.issues[0]?.message ?? "Invalid gameType");
    return;
  }
  const { gameType } = paramsParsed.data;
  const userId = req.authUser!.userId;
  // Vikram aur Betaal's daily and weekly riddles are scored when you answer them.
  if (isServerScoredType(gameType)) {
    gamesRequestsTotal.inc({ action: "start", outcome: "invalid" });
    res.status(400).json({ success: false, error: "This game is scored when you answer the riddle." });
    return;
  }

  (async () => {
    const allowed = await startLimiter.consume(userId, START_RATE_LIMIT);
    if (!allowed) {
      logWarn("Game session start rate limited", { userId, gameType });
      rateLimited(res, "start");
      return;
    }

    const session = await startGameSession(userId, gameType);

    logInfo("Game session started", { userId, gameType });
    gamesRequestsTotal.inc({ action: "start", outcome: "success" });
    res.status(201).json({ success: true, session });
  })().catch(next);
});

gamesRouter.post("/games/:gameType/submit-score", requireJwtAuth, (req: Request, res: Response, next: NextFunction) => {
  const paramsParsed = gameTypeParamSchema.safeParse(req.params);
  if (!paramsParsed.success) {
    gamesRequestsTotal.inc({ action: "submit_score", outcome: "invalid" });
    sendValidationError(res, paramsParsed.error.issues[0]?.message ?? "Invalid gameType");
    return;
  }
  const bodyParsed = submitScoreSchema.safeParse(req.body);
  if (!bodyParsed.success) {
    gamesRequestsTotal.inc({ action: "submit_score", outcome: "invalid" });
    sendValidationError(res, bodyParsed.error.issues[0]?.message ?? "Invalid request body");
    return;
  }
  const { gameType } = paramsParsed.data;
  const { sessionToken, score, level, won, pack } = bodyParsed.data;
  const userId = req.authUser!.userId;

  (async () => {
    const allowed = await submitLimiter.consume(userId, SUBMIT_RATE_LIMIT);
    if (!allowed) {
      logWarn("Game score submission rate limited", { userId, gameType });
      rateLimited(res, "submit_score");
      return;
    }

    const result = await submitScore(userId, gameType, sessionToken, score, { level, won, pack });

    if (result.outcome === "not_found") {
      gamesRequestsTotal.inc({ action: "submit_score", outcome: "not_found" });
      res.status(404).json({ success: false, error: "No game session found for this sessionToken." });
      return;
    }
    if (result.outcome === "forbidden") {
      gamesRequestsTotal.inc({ action: "submit_score", outcome: "forbidden" });
      res.status(403).json({ success: false, error: "This session does not belong to you." });
      return;
    }
    if (result.outcome === "invalid") {
      gamesRequestsTotal.inc({ action: "submit_score", outcome: "invalid" });
      res.status(400).json({ success: false, error: result.reason });
      return;
    }
    if (result.outcome === "conflict") {
      gamesRequestsTotal.inc({ action: "submit_score", outcome: "conflict" });
      res.status(409).json({
        success: false,
        code: result.reason === "already_consumed" ? "SESSION_ALREADY_USED" : "SESSION_EXPIRED",
        error: result.reason === "already_consumed" ? "This session has already submitted a score." : "This session has expired.",
      });
      return;
    }

    logAudit("game_score_submitted", { actorUserId: userId, gameType, score, coinsAwarded: result.coinsAwarded }, true);
    gamesRequestsTotal.inc({ action: "submit_score", outcome: "success" });
    res.status(201).json({
      success: true,
      score: result.score,
      coinsAwarded: result.coinsAwarded,
      balance: result.balance,
      pulseScore: result.pulseScore,
      challengesWon: result.challengesWon,
      rewardRule: result.rewardRule,
      limitReached: result.limitReached,
    });
  })().catch(next);
});

// Low round 9 (GAM-B25): every game added up, in one request. Registered
// before /games/:gameType/leaderboard so "overall" is never read as a game type.
const overallQuerySchema = z.object({
  limit: z.coerce.number().int().min(1).max(50).optional(),
  window: z.enum(["today", "week", "all"]).optional(),
});
gamesRouter.get("/games/overall/leaderboard", requireJwtAuth, (req: Request, res: Response, next: NextFunction) => {
  const q = overallQuerySchema.safeParse(req.query);
  if (!q.success) { sendValidationError(res, "Invalid limit/window"); return; }
  const userId = req.authUser!.userId;
  (async () => {
    if (!(await readLimiter.consume(userId, READ_RATE_LIMIT))) { rateLimited(res, "leaderboard"); return; }
    const leaderboard = await getOverallLeaderboard(q.data, userId);
    gamesRequestsTotal.inc({ action: "leaderboard", outcome: "success" });
    res.status(200).json({ success: true, leaderboard });
  })().catch(next);
});

// Vanara Veer round 10: you and the people you follow on one level ("beat your friend").
const vanaraLevelParamSchema = z.object({ level: z.coerce.number().int().min(1).max(10_000) });
gamesRouter.get("/games/vanara/levels/:level/friends", requireJwtAuth, (req: Request, res: Response, next: NextFunction) => {
  const p = vanaraLevelParamSchema.safeParse(req.params);
  if (!p.success) { sendValidationError(res, "Invalid level"); return; }
  const userId = req.authUser!.userId;
  (async () => {
    if (!(await readLimiter.consume(userId, READ_RATE_LIMIT))) { rateLimited(res, "leaderboard"); return; }
    const friends = await getVanaraLevelFriends(userId, p.data.level);
    gamesRequestsTotal.inc({ action: "leaderboard", outcome: "success" });
    res.status(200).json({ success: true, friends });
  })().catch(next);
});

gamesRouter.get("/games/:gameType/leaderboard", requireJwtAuth, (req: Request, res: Response, next: NextFunction) => {
  const paramsParsed = gameTypeParamSchema.safeParse(req.params);
  if (!paramsParsed.success) {
    gamesRequestsTotal.inc({ action: "leaderboard", outcome: "invalid" });
    sendValidationError(res, paramsParsed.error.issues[0]?.message ?? "Invalid gameType");
    return;
  }
  const queryParsed = leaderboardQuerySchema.safeParse(req.query);
  if (!queryParsed.success) {
    gamesRequestsTotal.inc({ action: "leaderboard", outcome: "invalid" });
    sendValidationError(res, "Invalid limit/offset");
    return;
  }
  const { gameType } = paramsParsed.data;
  const userId = req.authUser!.userId;

  (async () => {
    const allowed = await readLimiter.consume(userId, READ_RATE_LIMIT);
    if (!allowed) {
      logWarn("Game leaderboard read rate limited", { userId, gameType });
      rateLimited(res, "leaderboard");
      return;
    }

    const leaderboard = await getLeaderboard(gameType, queryParsed.data, userId);

    gamesRequestsTotal.inc({ action: "leaderboard", outcome: "success" });
    res.status(200).json({ success: true, leaderboard });
  })().catch(next);
});

// GET /games/my-bests — every game's personal best for the caller in ONE
// request ({gameType: best}; never-played games omitted). The Games screen
// used to need one request per game, which also ate the read rate limit.
// Registered before /games/:gameType/... so "my-bests" is never read as a game type.
gamesRouter.get("/games/my-bests", requireJwtAuth, (req: Request, res: Response, next: NextFunction) => {
  const userId = req.authUser!.userId;
  (async () => {
    const allowed = await readLimiter.consume(userId, READ_RATE_LIMIT);
    if (!allowed) {
      logWarn("Game my-bests read rate limited", { userId });
      rateLimited(res, "my_best");
      return;
    }
    const bests = await getMyBests(userId);
    gamesRequestsTotal.inc({ action: "my_best", outcome: "success" });
    res.status(200).json({ success: true, bests });
  })().catch(next);
});

gamesRouter.get("/games/:gameType/my-best", requireJwtAuth, (req: Request, res: Response, next: NextFunction) => {
  const paramsParsed = gameTypeParamSchema.safeParse(req.params);
  if (!paramsParsed.success) {
    gamesRequestsTotal.inc({ action: "my_best", outcome: "invalid" });
    sendValidationError(res, paramsParsed.error.issues[0]?.message ?? "Invalid gameType");
    return;
  }
  const { gameType } = paramsParsed.data;
  const userId = req.authUser!.userId;

  (async () => {
    const allowed = await readLimiter.consume(userId, READ_RATE_LIMIT);
    if (!allowed) {
      logWarn("Game my-best read rate limited", { userId, gameType });
      rateLimited(res, "my_best");
      return;
    }

    const best = await getMyBest(userId, gameType);

    gamesRequestsTotal.inc({ action: "my_best", outcome: "success" });
    res.status(200).json({ success: true, best });
  })().catch(next);
});

export { gamesRouter };
