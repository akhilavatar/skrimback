// -----------------------------------------------------------------------------
// src/multiplayerGamesRegistry.ts
//
// Real, server-authoritative multiplayer for Discover's "2 Player" games
// (Tic Tac Toe, Snakes & Ladders, Quiz Battle). See
// src/services/multiplayerGamesService.ts's module doc comment for the full
// design, including the concurrency guarantees behind matchmaking and move
// submission.
//
// Routes (all requireJwtAuth — accessToken-only, same single checkpoint
// every other authenticated route in this repo uses):
//   POST   /multiplayer/:gameType/queue              — join matchmaking;
//     matches immediately if another queued user is waiting.
//   DELETE /multiplayer/:gameType/queue              — leave matchmaking.
//   GET    /multiplayer/queue-status                 — am I queued, and/or
//     which active room(s) am I currently seated in.
//   POST   /multiplayer/from-challenge/:challengeId   — convert an
//     ACCEPTED Phase 15 game_challenges row into a real room (invite-based
//     pairing, skipping the anonymous queue).
//   GET    /multiplayer/rooms/:roomId                 — the room's current
//     authoritative state (from the caller's own point of view — see
//     multiplayerQuizBattleEngine.ts for why Quiz Battle's state is
//     per-viewer).
//   POST   /multiplayer/rooms/:roomId/move             — {moveVersion, move}.
//   POST   /multiplayer/rooms/:roomId/forfeit          — ends the room,
//     awards the win to the other player.
// -----------------------------------------------------------------------------

import { Router } from "express";
import type { NextFunction, Request, Response } from "express";
import { config } from "./config.js";
import { requireJwtAuth } from "./middleware/requireJwtAuth.js";
import { TokenBucketRateLimiter } from "./ratelimit/tokenBucket.js";
import { logInfo, logWarn, logAudit } from "./logger.js";
import { sendValidationError } from "./utils/httpResponse.js";
import { multiplayerGameTypeParamSchema, multiplayerRoomIdParamSchema, submitMultiplayerMoveSchema } from "./validators/multiplayerGamesSchemas.js";
import { challengeIdParamSchema } from "./validators/gameChallengeSchemas.js";
import {
  joinQueue,
  leaveQueue,
  getQueueStatus,
  convertChallengeToRoom,
  getRoom,
  submitMove,
  forfeitRoom,
} from "./services/multiplayerGamesService.js";
import { multiplayerGamesRequestsTotal } from "./metrics/definitions.js";

const queueLimiter = new TokenBucketRateLimiter("http-multiplayer-queue");
const moveLimiter = new TokenBucketRateLimiter("http-multiplayer-move");
const manageLimiter = new TokenBucketRateLimiter("http-multiplayer-manage");
const QUEUE_RATE_LIMIT = config.multiplayerRateLimits.queue;
const MOVE_RATE_LIMIT = config.multiplayerRateLimits.move;
const MANAGE_RATE_LIMIT = config.multiplayerRateLimits.manage;

const multiplayerGamesRouter = Router();

function rateLimited(res: Response, action: string): void {
  multiplayerGamesRequestsTotal.inc({ action, outcome: "rate_limited" });
  res.status(429).json({ success: false, error: "Too many requests. Try again later." });
}

multiplayerGamesRouter.post("/multiplayer/:gameType/queue", requireJwtAuth, (req: Request, res: Response, next: NextFunction) => {
  const paramsParsed = multiplayerGameTypeParamSchema.safeParse(req.params);
  if (!paramsParsed.success) {
    multiplayerGamesRequestsTotal.inc({ action: "queue_join", outcome: "invalid" });
    sendValidationError(res, paramsParsed.error.issues[0]?.message ?? "Invalid gameType");
    return;
  }
  const { gameType } = paramsParsed.data;
  const userId = req.authUser!.userId;

  (async () => {
    const allowed = await queueLimiter.consume(userId, QUEUE_RATE_LIMIT);
    if (!allowed) {
      logWarn("Multiplayer queue join rate limited", { userId, gameType });
      rateLimited(res, "queue_join");
      return;
    }

    const result = await joinQueue(userId, gameType);

    if (result.outcome === "matched") {
      logAudit("multiplayer_queue_matched", { actorUserId: userId, roomId: result.room.roomId, gameType }, true);
    }
    multiplayerGamesRequestsTotal.inc({ action: "queue_join", outcome: "success" });
    res.status(200).json({ success: true, ...result });
  })().catch(next);
});

multiplayerGamesRouter.delete("/multiplayer/:gameType/queue", requireJwtAuth, (req: Request, res: Response, next: NextFunction) => {
  const paramsParsed = multiplayerGameTypeParamSchema.safeParse(req.params);
  if (!paramsParsed.success) {
    multiplayerGamesRequestsTotal.inc({ action: "queue_leave", outcome: "invalid" });
    sendValidationError(res, paramsParsed.error.issues[0]?.message ?? "Invalid gameType");
    return;
  }
  const { gameType } = paramsParsed.data;
  const userId = req.authUser!.userId;

  (async () => {
    const allowed = await queueLimiter.consume(userId, QUEUE_RATE_LIMIT);
    if (!allowed) {
      logWarn("Multiplayer queue leave rate limited", { userId, gameType });
      rateLimited(res, "queue_leave");
      return;
    }

    await leaveQueue(userId, gameType);

    multiplayerGamesRequestsTotal.inc({ action: "queue_leave", outcome: "success" });
    res.status(200).json({ success: true });
  })().catch(next);
});

multiplayerGamesRouter.get("/multiplayer/queue-status", requireJwtAuth, (req: Request, res: Response, next: NextFunction) => {
  const userId = req.authUser!.userId;

  (async () => {
    const allowed = await manageLimiter.consume(userId, MANAGE_RATE_LIMIT);
    if (!allowed) {
      logWarn("Multiplayer queue status rate limited", { userId });
      rateLimited(res, "queue_status");
      return;
    }

    const status = await getQueueStatus(userId);

    multiplayerGamesRequestsTotal.inc({ action: "queue_status", outcome: "success" });
    res.status(200).json({ success: true, ...status });
  })().catch(next);
});

multiplayerGamesRouter.post("/multiplayer/from-challenge/:challengeId", requireJwtAuth, (req: Request, res: Response, next: NextFunction) => {
  const paramsParsed = challengeIdParamSchema.safeParse(req.params);
  if (!paramsParsed.success) {
    multiplayerGamesRequestsTotal.inc({ action: "from_challenge", outcome: "invalid" });
    sendValidationError(res, "Invalid challengeId");
    return;
  }
  const { challengeId } = paramsParsed.data;
  const userId = req.authUser!.userId;

  (async () => {
    const allowed = await manageLimiter.consume(userId, MANAGE_RATE_LIMIT);
    if (!allowed) {
      logWarn("Multiplayer from-challenge rate limited", { userId, challengeId });
      rateLimited(res, "from_challenge");
      return;
    }

    const result = await convertChallengeToRoom(challengeId, userId);

    if (result.outcome === "not_found") {
      multiplayerGamesRequestsTotal.inc({ action: "from_challenge", outcome: "not_found" });
      res.status(404).json({ success: false, error: `No game challenge found with id '${challengeId}'.` });
      return;
    }
    if (result.outcome === "forbidden") {
      multiplayerGamesRequestsTotal.inc({ action: "from_challenge", outcome: "forbidden" });
      res.status(403).json({ success: false, error: "You are not a party to this game challenge." });
      return;
    }
    if (result.outcome === "invalid") {
      multiplayerGamesRequestsTotal.inc({ action: "from_challenge", outcome: "invalid" });
      res.status(400).json({ success: false, error: result.reason });
      return;
    }

    if (result.outcome === "created") {
      logAudit("multiplayer_challenge_converted", { actorUserId: userId, challengeId, roomId: result.room.roomId }, true);
    }
    multiplayerGamesRequestsTotal.inc({ action: "from_challenge", outcome: "success" });
    res.status(result.outcome === "created" ? 201 : 200).json({ success: true, outcome: result.outcome, room: result.room });
  })().catch(next);
});

multiplayerGamesRouter.get("/multiplayer/rooms/:roomId", requireJwtAuth, (req: Request, res: Response, next: NextFunction) => {
  const paramsParsed = multiplayerRoomIdParamSchema.safeParse(req.params);
  if (!paramsParsed.success) {
    multiplayerGamesRequestsTotal.inc({ action: "get_room", outcome: "invalid" });
    sendValidationError(res, "Invalid roomId");
    return;
  }
  const { roomId } = paramsParsed.data;
  const userId = req.authUser!.userId;

  (async () => {
    const allowed = await manageLimiter.consume(userId, MANAGE_RATE_LIMIT);
    if (!allowed) {
      logWarn("Multiplayer get-room rate limited", { userId, roomId });
      rateLimited(res, "get_room");
      return;
    }

    const result = await getRoom(roomId, userId);

    if (result.outcome === "not_found") {
      multiplayerGamesRequestsTotal.inc({ action: "get_room", outcome: "not_found" });
      res.status(404).json({ success: false, error: `No multiplayer room found with id '${roomId}'.` });
      return;
    }
    if (result.outcome === "forbidden") {
      multiplayerGamesRequestsTotal.inc({ action: "get_room", outcome: "forbidden" });
      res.status(403).json({ success: false, error: "You are not a player in this room." });
      return;
    }

    multiplayerGamesRequestsTotal.inc({ action: "get_room", outcome: "success" });
    res.status(200).json({ success: true, room: result.room });
  })().catch(next);
});

multiplayerGamesRouter.post("/multiplayer/rooms/:roomId/move", requireJwtAuth, (req: Request, res: Response, next: NextFunction) => {
  const paramsParsed = multiplayerRoomIdParamSchema.safeParse(req.params);
  if (!paramsParsed.success) {
    multiplayerGamesRequestsTotal.inc({ action: "move", outcome: "invalid" });
    sendValidationError(res, "Invalid roomId");
    return;
  }
  const bodyParsed = submitMultiplayerMoveSchema.safeParse(req.body);
  if (!bodyParsed.success) {
    multiplayerGamesRequestsTotal.inc({ action: "move", outcome: "invalid" });
    sendValidationError(res, bodyParsed.error.issues[0]?.message ?? "Invalid request body");
    return;
  }
  const { roomId } = paramsParsed.data;
  const { moveVersion, move } = bodyParsed.data;
  const userId = req.authUser!.userId;

  (async () => {
    const allowed = await moveLimiter.consume(userId, MOVE_RATE_LIMIT);
    if (!allowed) {
      logWarn("Multiplayer move rate limited", { userId, roomId });
      rateLimited(res, "move");
      return;
    }

    const result = await submitMove(roomId, userId, moveVersion, move);

    if (result.outcome === "not_found") {
      multiplayerGamesRequestsTotal.inc({ action: "move", outcome: "not_found" });
      res.status(404).json({ success: false, error: `No multiplayer room found with id '${roomId}'.` });
      return;
    }
    if (result.outcome === "forbidden") {
      multiplayerGamesRequestsTotal.inc({ action: "move", outcome: "forbidden" });
      res.status(403).json({ success: false, error: "You are not a player in this room." });
      return;
    }
    if (result.outcome === "room_not_active") {
      multiplayerGamesRequestsTotal.inc({ action: "move", outcome: "room_not_active" });
      res.status(409).json({ success: false, code: "ROOM_NOT_ACTIVE", error: "This room is no longer active." });
      return;
    }
    if (result.outcome === "not_your_turn") {
      multiplayerGamesRequestsTotal.inc({ action: "move", outcome: "not_your_turn" });
      res.status(409).json({ success: false, code: "NOT_YOUR_TURN", error: "It is not your turn." });
      return;
    }
    if (result.outcome === "state_out_of_date") {
      multiplayerGamesRequestsTotal.inc({ action: "move", outcome: "state_out_of_date" });
      res.status(409).json({
        success: false,
        code: "STATE_OUT_OF_DATE",
        error: "Your moveVersion is stale — refetch the room and retry.",
        currentMoveVersion: result.currentMoveVersion,
      });
      return;
    }
    if (result.outcome === "invalid") {
      multiplayerGamesRequestsTotal.inc({ action: "move", outcome: "invalid" });
      res.status(400).json({ success: false, error: result.reason });
      return;
    }

    multiplayerGamesRequestsTotal.inc({ action: "move", outcome: "success" });
    res.status(200).json({ success: true, room: result.room });
  })().catch(next);
});

multiplayerGamesRouter.post("/multiplayer/rooms/:roomId/forfeit", requireJwtAuth, (req: Request, res: Response, next: NextFunction) => {
  const paramsParsed = multiplayerRoomIdParamSchema.safeParse(req.params);
  if (!paramsParsed.success) {
    multiplayerGamesRequestsTotal.inc({ action: "forfeit", outcome: "invalid" });
    sendValidationError(res, "Invalid roomId");
    return;
  }
  const { roomId } = paramsParsed.data;
  const userId = req.authUser!.userId;

  (async () => {
    const allowed = await manageLimiter.consume(userId, MANAGE_RATE_LIMIT);
    if (!allowed) {
      logWarn("Multiplayer forfeit rate limited", { userId, roomId });
      rateLimited(res, "forfeit");
      return;
    }

    const result = await forfeitRoom(roomId, userId);

    if (result.outcome === "not_found") {
      multiplayerGamesRequestsTotal.inc({ action: "forfeit", outcome: "not_found" });
      res.status(404).json({ success: false, error: `No multiplayer room found with id '${roomId}'.` });
      return;
    }
    if (result.outcome === "forbidden") {
      multiplayerGamesRequestsTotal.inc({ action: "forfeit", outcome: "forbidden" });
      res.status(403).json({ success: false, error: "You are not a player in this room." });
      return;
    }
    if (result.outcome === "room_not_active") {
      multiplayerGamesRequestsTotal.inc({ action: "forfeit", outcome: "room_not_active" });
      res.status(409).json({ success: false, code: "ROOM_NOT_ACTIVE", error: "This room is no longer active." });
      return;
    }

    logInfo("Multiplayer room forfeited", { roomId, actorUserId: userId });
    multiplayerGamesRequestsTotal.inc({ action: "forfeit", outcome: "success" });
    res.status(200).json({ success: true, room: result.room });
  })().catch(next);
});

export { multiplayerGamesRouter };
