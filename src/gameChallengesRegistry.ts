// -----------------------------------------------------------------------------
// src/gameChallengesRegistry.ts
//
// Feature: real Game Challenge delivery (Connect real-features pass). Root
// cause: Game Challenge had a fully local-only UI, no delivery to the
// actual recipient at all. See src/services/gameChallengesService.ts's
// module doc comment for the full design, including the honest scoping
// note (this makes the CHALLENGE SOCIAL LAYER real — sending, accepting,
// declining, expiring — but does NOT validate real game scores, since this
// repo has no multiplayer/score-verification backend for Discover games).
//
// Routes (all requireJwtAuth — accessToken-only, same single checkpoint
// every other authenticated route in this repo uses):
//   POST   /game-challenges                          — {conversationId,
//     gameType, challengeMessage?, scoreToBeat?, expiresInSeconds?}.
//     conversationId must be a real, existing 1:1 conversation the caller
//     is a member of; the challenge, delivered to the OTHER member via a
//     real-time push (same pushToUser mechanism the Veil invite protocol
//     already established), never a room broadcast.
//   GET    /game-challenges/:conversationId          — list every
//     challenge (any status) for that conversation. Membership-gated, same
//     "can't see what you're not part of" posture as every other
//     conversation-scoped read in this repo. Added beyond this task's own
//     literal 3-route list — a real resource with no way to read it back
//     is a functional gap, same precedent as Veil Panic Lock's own
//     added-beyond-spec GET /veil/panic-lock-settings.
//   POST   /game-challenges/:challengeId/accept       — recipient-only.
//   POST   /game-challenges/:challengeId/decline      — recipient-only.
// -----------------------------------------------------------------------------

import { Router } from "express";
import type { NextFunction, Request, Response } from "express";
import { config } from "./config.js";
import { requireJwtAuth } from "./middleware/requireJwtAuth.js";
import { TokenBucketRateLimiter } from "./ratelimit/tokenBucket.js";
import { logInfo, logWarn, logAudit } from "./logger.js";
import { sendValidationError } from "./utils/httpResponse.js";
import { createGameChallengeSchema, conversationIdParamSchema, challengeIdParamSchema } from "./validators/gameChallengeSchemas.js";
import { createChallenge, respondToChallenge, listChallengesForConversation, recordChallengeResult } from "./services/gameChallengesService.js";
import { z } from "zod";
import { gameChallengesRequestsTotal } from "./metrics/definitions.js";

const createLimiter = new TokenBucketRateLimiter("http-game-challenges-create");
const manageLimiter = new TokenBucketRateLimiter("http-game-challenges-manage");
const CREATE_RATE_LIMIT = config.gameChallengesRateLimits.create;
const MANAGE_RATE_LIMIT = config.gameChallengesRateLimits.manage;

const gameChallengesRouter = Router();

function rateLimited(res: Response, action: string): void {
  gameChallengesRequestsTotal.inc({ action, outcome: "rate_limited" });
  res.status(429).json({ success: false, error: "Too many requests. Try again later." });
}

gameChallengesRouter.post("/game-challenges", requireJwtAuth, (req: Request, res: Response, next: NextFunction) => {
  const bodyParsed = createGameChallengeSchema.safeParse(req.body);
  if (!bodyParsed.success) {
    gameChallengesRequestsTotal.inc({ action: "create", outcome: "invalid" });
    sendValidationError(res, bodyParsed.error.issues[0]?.message ?? "Invalid request body");
    return;
  }
  const challengerId = req.authUser!.userId;

  (async () => {
    const allowed = await createLimiter.consume(challengerId, CREATE_RATE_LIMIT);
    if (!allowed) {
      logWarn("Game challenge create rate limited", { challengerId });
      rateLimited(res, "create");
      return;
    }

    const result = await createChallenge(challengerId, bodyParsed.data);

    if (result.outcome === "not_found") {
      gameChallengesRequestsTotal.inc({ action: "create", outcome: "not_found" });
      res.status(404).json({ success: false, error: `No conversation found with id '${bodyParsed.data.conversationId}'.` });
      return;
    }
    if (result.outcome === "invalid") {
      gameChallengesRequestsTotal.inc({ action: "create", outcome: "invalid" });
      res.status(400).json({ success: false, error: result.reason });
      return;
    }
    if (result.outcome === "forbidden") {
      gameChallengesRequestsTotal.inc({ action: "create", outcome: "forbidden" });
      res.status(403).json({ success: false, error: "You are not a member of this conversation." });
      return;
    }
    if (result.outcome === "blocked") {
      gameChallengesRequestsTotal.inc({ action: "create", outcome: "forbidden" });
      res.status(403).json({ success: false, code: "USER_BLOCKED", error: "You cannot challenge this user." });
      return;
    }

    logInfo("Game challenge created", { challengeId: result.challenge.id, challengerId, conversationId: result.challenge.conversationId });
    logAudit("game_challenge_created", { actorUserId: challengerId, challengeId: result.challenge.id }, true);
    gameChallengesRequestsTotal.inc({ action: "create", outcome: "success" });
    res.status(201).json({ success: true, challenge: result.challenge });
  })().catch(next);
});

gameChallengesRouter.get(
  "/game-challenges/:conversationId",
  requireJwtAuth,
  (req: Request, res: Response, next: NextFunction) => {
    const paramsParsed = conversationIdParamSchema.safeParse(req.params);
    if (!paramsParsed.success) {
      sendValidationError(res, "Invalid conversationId");
      return;
    }
    const { conversationId } = paramsParsed.data;
    const callerUserId = req.authUser!.userId;

    (async () => {
      const allowed = await manageLimiter.consume(callerUserId, MANAGE_RATE_LIMIT);
      if (!allowed) {
        logWarn("Game challenge list rate limited", { conversationId, callerUserId });
        rateLimited(res, "list");
        return;
      }

      const result = await listChallengesForConversation(conversationId, callerUserId);

      if (result.outcome === "not_found") {
        gameChallengesRequestsTotal.inc({ action: "list", outcome: "not_found" });
        res.status(404).json({ success: false, error: `No conversation found with id '${conversationId}'.` });
        return;
      }
      if (result.outcome === "forbidden") {
        gameChallengesRequestsTotal.inc({ action: "list", outcome: "forbidden" });
        res.status(403).json({ success: false, error: "You are not a member of this conversation." });
        return;
      }

      gameChallengesRequestsTotal.inc({ action: "list", outcome: "success" });
      res.status(200).json({ success: true, challenges: result.challenges });
    })().catch(next);
  },
);

function respondRoute(action: "accept" | "decline") {
  return (req: Request, res: Response, next: NextFunction) => {
    const paramsParsed = challengeIdParamSchema.safeParse(req.params);
    if (!paramsParsed.success) {
      sendValidationError(res, "Invalid challengeId");
      return;
    }
    const { challengeId } = paramsParsed.data;
    const callerUserId = req.authUser!.userId;

    (async () => {
      const allowed = await manageLimiter.consume(callerUserId, MANAGE_RATE_LIMIT);
      if (!allowed) {
        logWarn(`Game challenge ${action} rate limited`, { challengeId, callerUserId });
        rateLimited(res, action);
        return;
      }

      const result = await respondToChallenge(challengeId, callerUserId, action === "accept");

      if (result.outcome === "not_found") {
        gameChallengesRequestsTotal.inc({ action, outcome: "not_found" });
        res.status(404).json({ success: false, error: `No game challenge found with id '${challengeId}'.` });
        return;
      }
      if (result.outcome === "forbidden") {
        gameChallengesRequestsTotal.inc({ action, outcome: "forbidden" });
        res.status(403).json({ success: false, error: "You are not the recipient of this game challenge." });
        return;
      }
      if (result.outcome === "conflict") {
        gameChallengesRequestsTotal.inc({ action, outcome: "conflict" });
        res.status(409).json({ success: false, status: result.status, error: `This game challenge is already '${result.status}'.` });
        return;
      }

      logAudit(`game_challenge_${action === "accept" ? "accepted" : "declined"}`, { actorUserId: callerUserId, challengeId }, true);
      gameChallengesRequestsTotal.inc({ action, outcome: "success" });
      res.status(200).json({ success: true, challenge: result.challenge });
    })().catch(next);
  };
}

gameChallengesRouter.post("/game-challenges/:challengeId/accept", requireJwtAuth, respondRoute("accept"));
gameChallengesRouter.post("/game-challenges/:challengeId/decline", requireJwtAuth, respondRoute("decline"));

// Fix round 10 (CON-B38): record how the challenge ended and send the same
// result card to both players. Body: { forfeit?: true }. Scores come from the
// server's own records, never from this request.
const resultBodySchema = z.object({ forfeit: z.boolean().optional() }).strict();
gameChallengesRouter.post("/game-challenges/:challengeId/result", requireJwtAuth, (req: Request, res: Response, next: NextFunction) => {
  const paramsParsed = challengeIdParamSchema.safeParse(req.params);
  if (!paramsParsed.success) { sendValidationError(res, "Invalid challengeId"); return; }
  const bodyParsed = resultBodySchema.safeParse(req.body ?? {});
  if (!bodyParsed.success) { sendValidationError(res, "Invalid result"); return; }
  const { challengeId } = paramsParsed.data;
  const callerUserId = req.authUser!.userId;
  (async () => {
    if (!(await manageLimiter.consume(callerUserId, MANAGE_RATE_LIMIT))) { rateLimited(res, "result"); return; }
    const r = await recordChallengeResult(challengeId, callerUserId, bodyParsed.data);
    if (r.outcome === "not_found") { gameChallengesRequestsTotal.inc({ action: "result", outcome: "not_found" }); res.status(404).json({ success: false, error: "Game challenge not found." }); return; }
    if (r.outcome === "forbidden") { gameChallengesRequestsTotal.inc({ action: "result", outcome: "forbidden" }); res.status(403).json({ success: false, error: "Only the player who took the challenge can report this result." }); return; }
    if (r.outcome === "conflict") { gameChallengesRequestsTotal.inc({ action: "result", outcome: "conflict" }); res.status(409).json({ success: false, error: r.reason }); return; }
    if (r.outcome === "recorded") logAudit("game_challenge_result_recorded", { actorUserId: callerUserId, challengeId, winnerUserId: r.challenge.winnerUserId, forfeit: !!bodyParsed.data.forfeit }, true);
    gameChallengesRequestsTotal.inc({ action: "result", outcome: "success" });
    res.status(200).json({ success: true, challenge: r.challenge });
  })().catch(next);
});

export { gameChallengesRouter };
