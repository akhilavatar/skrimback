// -----------------------------------------------------------------------------
// src/creatorGamesRegistry.ts
//
// Creator round 4: creator-made games. Every account is a creator, so any
// signed-in account can make a game and upload it. Nothing is public until
// a reviewer approves a version (round 6).
//
//   POST   /creator-games                     make a game {title, description?, category?, orientation?, twoPlayer?} (round 10: the
//                                             picture comes from cover.png / cover.jpg in the zip)
//                                             Couples round 1: category "couples" puts it in the Couples tab (18+ accounts
//                                             only, always reviewed); twoPlayer none|same_phone|online|both
//   GET    /creator-games                     live games for Discover ?sort=popular|new&category=&q=&limit=&offset=
//                                             (round 7; never games from someone blocked either way)
//   GET    /creator-games/mine                your games, with every version
//   GET    /creator-games/:gameId             a game (owner: any state; others: live only, else 404)
//   PATCH  /creator-games/:gameId             edit details (owner)
//   DELETE /creator-games/:gameId             delete with all its files (owner)
//   POST   /creator-games/:gameId/versions    upload a version: the zip as the raw body
//                                             (Content-Type: application/zip), checked, then the
//                                             automatic check (round 9): blocked → 400 with the
//                                             reason, clean → live at once, unsure → a reviewer
//   POST   /creator-games/:gameId/plays       open a game: {playId, counted, testMode}
//                                             (live for everyone; any state for its owner)
//   POST   /creator-games/plays/:playId/end   {score?} the score the game reported
//                                             (only feeds that game's leaderboard; no coins)
//   POST   /creator-games/:gameId/like        like (round 7); DELETE the same path to unlike
//   GET    /creator-games/:gameId/leaderboard top scores as the game reported them (round 7)
//   POST   /creator-games/:gameId/report      {reason, details?} once per person → {removed}; enough
//                                             counted reports remove the game (round 9)
// Review (reviewers only — CREATOR_GAMES_REVIEWER_USER_IDS, else ADMIN_USER_IDS; 404 for others):
//   GET    /creator-games/review/me           {isReviewer} (any account; the app uses it to show Review)
//   GET    /creator-games/review/queue        versions waiting + reported games
//   POST   /creator-games/review/versions/:versionId/approve  {note?}
//   POST   /creator-games/review/versions/:versionId/reject   {note}
//   POST   /creator-games/review/games/:gameId/hide           {note}
//   POST   /creator-games/review/games/:gameId/unhide         (clears reports)
//   GET    /creator-games/review/games/:gameId/reports        reasons only, never who
//   GET    /creator-games/review/removed                      games removed after reports (round 9)
// -----------------------------------------------------------------------------

import express, { Router } from "express";
import type { NextFunction, Request, Response } from "express";
import { requireJwtAuth } from "./middleware/requireJwtAuth.js";
import { TokenBucketRateLimiter } from "./ratelimit/tokenBucket.js";
import { sendValidationError } from "./utils/httpResponse.js";
import { logAudit, logWarn } from "./logger.js";
import { config } from "./config.js";
import {
  createGameSchema, updateGameSchema, gameIdParamSchema, playIdParamSchema, endPlaySchema,
  versionIdParamSchema, approveSchema, rejectSchema, hideSchema, reportGameSchema, listGamesQuerySchema,
} from "./validators/creatorGamesSchemas.js";
import {
  createGame, updateGame, deleteGame, listMyGames, uploadVersion, startPlay, endPlay, type GameOutcome,
  isGameReviewer, listReviewQueue, approveVersion, rejectVersion, hideGame, unhideGame, listGameReports, reportGame, listRemovedGames,
  listLiveGames, getGamePage, setGameLike, getGameLeaderboard,
} from "./services/creatorGames/creatorGamesService.js";

const creatorGamesRouter = Router();
const readLimiter = new TokenBucketRateLimiter("http-creator-games-read");
const writeLimiter = new TokenBucketRateLimiter("http-creator-games-write");
const uploadLimiter = new TokenBucketRateLimiter("http-creator-games-upload");
const playLimiter = new TokenBucketRateLimiter("http-creator-games-play");

function limited(res: Response, userId: string, route: string) {
  logWarn("Creator games rate limited", { userId, route });
  res.status(429).json({ success: false, error: "Too many requests. Try again later." });
}

function sendOutcome<T>(res: Response, out: GameOutcome<T>, ok: (value: T) => void) {
  if (out.outcome === "not_found") { res.status(404).json({ success: false, error: "Game not found." }); return; }
  if (out.outcome === "invalid") { sendValidationError(res, out.reason); return; }
  if (out.outcome === "limit") { res.status(409).json({ success: false, code: "GAME_LIMIT", error: out.reason }); return; }
  ok(out.value);
}

creatorGamesRouter.post("/creator-games", requireJwtAuth, (req: Request, res: Response, next: NextFunction) => {
  const body = createGameSchema.safeParse(req.body);
  if (!body.success) { sendValidationError(res, body.error.issues[0]?.message ?? "Invalid game"); return; }
  const userId = req.authUser!.userId;
  (async () => {
    if (!(await writeLimiter.consume(userId, config.creatorGames.writeRateLimit))) { limited(res, userId, "create"); return; }
    const out = await createGame(userId, body.data);
    sendOutcome(res, out, (game) => {
      logAudit("creator_game_created", { actorUserId: userId, gameId: game.gameId }, true);
      res.status(201).json({ success: true, game });
    });
  })().catch(next);
});

creatorGamesRouter.get("/creator-games/mine", requireJwtAuth, (req: Request, res: Response, next: NextFunction) => {
  const userId = req.authUser!.userId;
  (async () => {
    if (!(await readLimiter.consume(userId, config.creatorGames.readRateLimit))) { limited(res, userId, "mine"); return; }
    res.status(200).json({ success: true, games: await listMyGames(userId) });
  })().catch(next);
});

creatorGamesRouter.get("/creator-games/:gameId", requireJwtAuth, (req: Request, res: Response, next: NextFunction) => {
  const p = gameIdParamSchema.safeParse(req.params);
  if (!p.success) { res.status(404).json({ success: false, error: "Game not found." }); return; }
  const userId = req.authUser!.userId;
  (async () => {
    if (!(await readLimiter.consume(userId, config.creatorGames.readRateLimit))) { limited(res, userId, "get"); return; }
    // Round 7: with who made it and your like; blocked either way → not found.
    const game = await getGamePage(userId, p.data.gameId);
    if (!game) { res.status(404).json({ success: false, error: "Game not found." }); return; }
    res.status(200).json({ success: true, game });
  })().catch(next);
});

creatorGamesRouter.patch("/creator-games/:gameId", requireJwtAuth, (req: Request, res: Response, next: NextFunction) => {
  const p = gameIdParamSchema.safeParse(req.params);
  if (!p.success) { res.status(404).json({ success: false, error: "Game not found." }); return; }
  const body = updateGameSchema.safeParse(req.body);
  if (!body.success) { sendValidationError(res, body.error.issues[0]?.message ?? "Invalid game"); return; }
  const userId = req.authUser!.userId;
  (async () => {
    if (!(await writeLimiter.consume(userId, config.creatorGames.writeRateLimit))) { limited(res, userId, "update"); return; }
    const out = await updateGame(userId, p.data.gameId, body.data);
    sendOutcome(res, out, (game) => {
      logAudit("creator_game_updated", { actorUserId: userId, gameId: game.gameId }, true);
      res.status(200).json({ success: true, game });
    });
  })().catch(next);
});

creatorGamesRouter.delete("/creator-games/:gameId", requireJwtAuth, (req: Request, res: Response, next: NextFunction) => {
  const p = gameIdParamSchema.safeParse(req.params);
  if (!p.success) { res.status(404).json({ success: false, error: "Game not found." }); return; }
  const userId = req.authUser!.userId;
  (async () => {
    if (!(await writeLimiter.consume(userId, config.creatorGames.writeRateLimit))) { limited(res, userId, "delete"); return; }
    const out = await deleteGame(userId, p.data.gameId);
    sendOutcome(res, out, () => {
      logAudit("creator_game_deleted", { actorUserId: userId, gameId: p.data.gameId }, true);
      res.status(200).json({ success: true });
    });
  })().catch(next);
});

// The zip comes as the raw request body. The global JSON parser ignores
// non-JSON bodies, so this route reads it itself, capped at the zip limit
// (anything larger is refused with 413 before it is held in memory).
const zipBody = express.raw({ type: ["application/zip", "application/x-zip-compressed", "application/octet-stream"], limit: config.creatorGames.maxZipBytes });

creatorGamesRouter.post(
  "/creator-games/:gameId/versions",
  requireJwtAuth,
  (req: Request, res: Response, next: NextFunction) => {
    const userId = req.authUser!.userId;
    // Rate limit before reading up to 50 MB of body (the whole zip is held in
    // memory while it is checked, which is why the limit is not higher).
    uploadLimiter.consume(userId, config.creatorGames.uploadRateLimit)
      .then((ok) => { if (ok) next(); else limited(res, userId, "upload"); })
      .catch(next);
  },
  zipBody,
  (req: Request, res: Response, next: NextFunction) => {
    const p = gameIdParamSchema.safeParse(req.params);
    if (!p.success) { res.status(404).json({ success: false, error: "Game not found." }); return; }
    const userId = req.authUser!.userId;
    const body: unknown = req.body;
    if (!Buffer.isBuffer(body)) { sendValidationError(res, "Send the game as a zip file (Content-Type: application/zip)."); return; }
    (async () => {
      const out = await uploadVersion(userId, p.data.gameId, body);
      sendOutcome(res, out, (version) => {
        logAudit("creator_game_version_uploaded", { actorUserId: userId, gameId: p.data.gameId, versionId: version.versionId, files: version.fileCount, bytes: version.totalBytes }, true);
        res.status(201).json({ success: true, version });
      });
    })().catch(next);
  },
);

// ---- Creator round 5: plays and scores --------------------------------------

creatorGamesRouter.post("/creator-games/:gameId/plays", requireJwtAuth, (req: Request, res: Response, next: NextFunction) => {
  const p = gameIdParamSchema.safeParse(req.params);
  if (!p.success) { res.status(404).json({ success: false, error: "Game not found." }); return; }
  const userId = req.authUser!.userId;
  (async () => {
    if (!(await playLimiter.consume(userId, config.creatorGames.playRateLimit))) { limited(res, userId, "play_start"); return; }
    const out = await startPlay(userId, p.data.gameId);
    sendOutcome(res, out, (play) => res.status(201).json({ success: true, ...play }));
  })().catch(next);
});

creatorGamesRouter.post("/creator-games/plays/:playId/end", requireJwtAuth, (req: Request, res: Response, next: NextFunction) => {
  const p = playIdParamSchema.safeParse(req.params);
  if (!p.success) { res.status(404).json({ success: false, error: "Play not found." }); return; }
  const body = endPlaySchema.safeParse(req.body ?? {});
  if (!body.success) { sendValidationError(res, body.error.issues[0]?.message ?? "Invalid score"); return; }
  const userId = req.authUser!.userId;
  (async () => {
    if (!(await playLimiter.consume(userId, config.creatorGames.playRateLimit))) { limited(res, userId, "play_end"); return; }
    const out = await endPlay(userId, p.data.playId, body.data.score ?? null);
    sendOutcome(res, out, (end) => res.status(200).json({ success: true, ...end }));
  })().catch(next);
});

// ---- Creator round 6: reports ------------------------------------------------

creatorGamesRouter.post("/creator-games/:gameId/report", requireJwtAuth, (req: Request, res: Response, next: NextFunction) => {
  const p = gameIdParamSchema.safeParse(req.params);
  if (!p.success) { res.status(404).json({ success: false, error: "Game not found." }); return; }
  const body = reportGameSchema.safeParse(req.body);
  if (!body.success) { sendValidationError(res, "Choose a reason."); return; }
  const userId = req.authUser!.userId;
  (async () => {
    if (!(await writeLimiter.consume(userId, config.creatorGames.writeRateLimit))) { limited(res, userId, "report"); return; }
    const out = await reportGame(userId, p.data.gameId, body.data.reason, body.data.details ?? null);
    if (out.outcome === "not_found") { res.status(404).json({ success: false, error: "Game not found." }); return; }
    if (out.outcome === "own_game") { res.status(400).json({ success: false, error: "You can't report your own game." }); return; }
    if (out.outcome === "already_reported") { res.status(409).json({ success: false, code: "ALREADY_REPORTED", error: "You've already reported this game." }); return; }
    logAudit("creator_game_reported", { actorUserId: userId, gameId: p.data.gameId, reason: body.data.reason, removed: out.removed }, true);
    if (out.removed) logAudit("creator_game_removed_after_reports", { gameId: p.data.gameId }, true);
    res.status(201).json({ success: true, removed: out.removed });
  })().catch(next);
});

// ---- Creator round 6: review (reviewers only) --------------------------------

function reviewerOnly(req: Request, res: Response): string | null {
  const userId = req.authUser!.userId;
  if (!isGameReviewer(userId)) { res.status(404).json({ success: false, error: "Not found." }); return null; }
  return userId;
}

creatorGamesRouter.get("/creator-games/review/me", requireJwtAuth, (req: Request, res: Response) => {
  res.status(200).json({ success: true, isReviewer: isGameReviewer(req.authUser!.userId) });
});

creatorGamesRouter.get("/creator-games/review/queue", requireJwtAuth, (req: Request, res: Response, next: NextFunction) => {
  const userId = reviewerOnly(req, res); if (!userId) return;
  (async () => {
    if (!(await readLimiter.consume(userId, config.creatorGames.readRateLimit))) { limited(res, userId, "review_queue"); return; }
    res.status(200).json({ success: true, ...(await listReviewQueue(userId)) });
  })().catch(next);
});

creatorGamesRouter.post("/creator-games/review/versions/:versionId/approve", requireJwtAuth, (req: Request, res: Response, next: NextFunction) => {
  const userId = reviewerOnly(req, res); if (!userId) return;
  const p = versionIdParamSchema.safeParse(req.params);
  if (!p.success) { res.status(404).json({ success: false, error: "Not found." }); return; }
  const body = approveSchema.safeParse(req.body ?? {});
  if (!body.success) { sendValidationError(res, body.error.issues[0]?.message ?? "Invalid note"); return; }
  (async () => {
    if (!(await writeLimiter.consume(userId, config.creatorGames.writeRateLimit))) { limited(res, userId, "approve"); return; }
    const out = await approveVersion(userId, p.data.versionId, body.data.note ?? null);
    sendOutcome(res, out, (game) => {
      logAudit("creator_game_version_approved", { actorUserId: userId, gameId: game.gameId, versionId: p.data.versionId }, true);
      res.status(200).json({ success: true, game });
    });
  })().catch(next);
});

creatorGamesRouter.post("/creator-games/review/versions/:versionId/reject", requireJwtAuth, (req: Request, res: Response, next: NextFunction) => {
  const userId = reviewerOnly(req, res); if (!userId) return;
  const p = versionIdParamSchema.safeParse(req.params);
  if (!p.success) { res.status(404).json({ success: false, error: "Not found." }); return; }
  const body = rejectSchema.safeParse(req.body ?? {});
  if (!body.success) { sendValidationError(res, body.error.issues[0]?.message ?? "Say what to fix"); return; }
  (async () => {
    if (!(await writeLimiter.consume(userId, config.creatorGames.writeRateLimit))) { limited(res, userId, "reject"); return; }
    const out = await rejectVersion(userId, p.data.versionId, body.data.note);
    sendOutcome(res, out, (game) => {
      logAudit("creator_game_version_rejected", { actorUserId: userId, gameId: game.gameId, versionId: p.data.versionId }, true);
      res.status(200).json({ success: true, game });
    });
  })().catch(next);
});

creatorGamesRouter.post("/creator-games/review/games/:gameId/hide", requireJwtAuth, (req: Request, res: Response, next: NextFunction) => {
  const userId = reviewerOnly(req, res); if (!userId) return;
  const p = gameIdParamSchema.safeParse(req.params);
  if (!p.success) { res.status(404).json({ success: false, error: "Not found." }); return; }
  const body = hideSchema.safeParse(req.body ?? {});
  if (!body.success) { sendValidationError(res, body.error.issues[0]?.message ?? "Say why"); return; }
  (async () => {
    if (!(await writeLimiter.consume(userId, config.creatorGames.writeRateLimit))) { limited(res, userId, "hide"); return; }
    const out = await hideGame(userId, p.data.gameId, body.data.note);
    sendOutcome(res, out, (game) => {
      logAudit("creator_game_hidden", { actorUserId: userId, gameId: game.gameId }, true);
      res.status(200).json({ success: true, game });
    });
  })().catch(next);
});

creatorGamesRouter.post("/creator-games/review/games/:gameId/unhide", requireJwtAuth, (req: Request, res: Response, next: NextFunction) => {
  const userId = reviewerOnly(req, res); if (!userId) return;
  const p = gameIdParamSchema.safeParse(req.params);
  if (!p.success) { res.status(404).json({ success: false, error: "Not found." }); return; }
  (async () => {
    if (!(await writeLimiter.consume(userId, config.creatorGames.writeRateLimit))) { limited(res, userId, "unhide"); return; }
    const out = await unhideGame(userId, p.data.gameId);
    sendOutcome(res, out, (game) => {
      logAudit("creator_game_unhidden", { actorUserId: userId, gameId: game.gameId }, true);
      res.status(200).json({ success: true, game });
    });
  })().catch(next);
});

creatorGamesRouter.get("/creator-games/review/games/:gameId/reports", requireJwtAuth, (req: Request, res: Response, next: NextFunction) => {
  const userId = reviewerOnly(req, res); if (!userId) return;
  const p = gameIdParamSchema.safeParse(req.params);
  if (!p.success) { res.status(404).json({ success: false, error: "Not found." }); return; }
  (async () => {
    if (!(await readLimiter.consume(userId, config.creatorGames.readRateLimit))) { limited(res, userId, "reports"); return; }
    res.status(200).json({ success: true, reports: await listGameReports(p.data.gameId) });
  })().catch(next);
});

creatorGamesRouter.get("/creator-games/review/removed", requireJwtAuth, (req: Request, res: Response, next: NextFunction) => {
  const userId = reviewerOnly(req, res); if (!userId) return;
  (async () => {
    if (!(await readLimiter.consume(userId, config.creatorGames.readRateLimit))) { limited(res, userId, "review_removed"); return; }
    res.status(200).json({ success: true, removed: await listRemovedGames() });
  })().catch(next);
});

// ---- Creator round 7: Discover, likes, leaderboards ---------------------------

creatorGamesRouter.get("/creator-games", requireJwtAuth, (req: Request, res: Response, next: NextFunction) => {
  const q = listGamesQuerySchema.safeParse(req.query);
  if (!q.success) { sendValidationError(res, q.error.issues[0]?.message ?? "Invalid query"); return; }
  const userId = req.authUser!.userId;
  (async () => {
    if (!(await readLimiter.consume(userId, config.creatorGames.readRateLimit))) { limited(res, userId, "list"); return; }
    res.status(200).json({ success: true, games: await listLiveGames(userId, { ...q.data, q: q.data.q || undefined }) });
  })().catch(next);
});

function likeRoute(liked: boolean) {
  return (req: Request, res: Response, next: NextFunction) => {
    const p = gameIdParamSchema.safeParse(req.params);
    if (!p.success) { res.status(404).json({ success: false, error: "Game not found." }); return; }
    const userId = req.authUser!.userId;
    (async () => {
      if (!(await writeLimiter.consume(userId, config.creatorGames.writeRateLimit))) { limited(res, userId, liked ? "like" : "unlike"); return; }
      const out = await setGameLike(userId, p.data.gameId, liked);
      sendOutcome(res, out, (v) => res.status(200).json({ success: true, ...v }));
    })().catch(next);
  };
}
creatorGamesRouter.post("/creator-games/:gameId/like", requireJwtAuth, likeRoute(true));
creatorGamesRouter.delete("/creator-games/:gameId/like", requireJwtAuth, likeRoute(false));

creatorGamesRouter.get("/creator-games/:gameId/leaderboard", requireJwtAuth, (req: Request, res: Response, next: NextFunction) => {
  const p = gameIdParamSchema.safeParse(req.params);
  if (!p.success) { res.status(404).json({ success: false, error: "Game not found." }); return; }
  const userId = req.authUser!.userId;
  (async () => {
    if (!(await readLimiter.consume(userId, config.creatorGames.readRateLimit))) { limited(res, userId, "leaderboard"); return; }
    const out = await getGameLeaderboard(userId, p.data.gameId, 20);
    sendOutcome(res, out, (v) => res.status(200).json({ success: true, ...v }));
  })().catch(next);
});

export { creatorGamesRouter };
