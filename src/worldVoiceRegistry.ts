// -----------------------------------------------------------------------------
// src/worldVoiceRegistry.ts
//
// Worlds Voice Rooms — REST discovery/session-lifecycle layer. See
// src/services/worldVoiceService.ts's module doc comment for the full
// picture: this is a thin REST surface over an ALREADY-REAL WS/LiveKit
// voice-room system (Phase 16, undocumented in CLAUDE.md before this task
// but confirmed present end-to-end by reading the code before writing any
// of this file — see that service file for exactly what's reused vs. new).
//
// Routes (all requireJwtAuth):
//   POST   /worlds/:worldId/voice-rooms                          — start
//     (or idempotently discover the already-active) session. World-member-
//     only.
//   GET    /worlds/:worldId/voice-rooms/active                   — the
//     world's current active session (if any) + a real, live participant
//     count. World-member-only.
//   POST   /voice-rooms/:sessionId/join                          — mints a
//     real LiveKit token for an already-active session. World-member-only.
//   POST   /voice-rooms/:sessionId/leave                         — leaves;
//     auto-ends the session only if this empties it (see
//     worldVoiceService.ts's HOST-DEPARTURE DECISION for why a host leaving
//     with others still present does neither auto-end nor auto-promote).
//   POST   /voice-rooms/:sessionId/end                           — host (or
//     world owner/admin) only.
//   POST   /voice-rooms/:sessionId/participants/:userId/mute     — mutes/
//     unmutes SOMEONE ELSE; host/moderator-only. Self-mute needs no server
//     call (see muteParticipant's doc comment).
//   POST   /voice-rooms/:sessionId/participants/:userId/promote  — host-
//     only; promotes a listener to speaker.
//
// `:sessionId` (a world_voice_sessions.id — a UUID) is this REST layer's
// addressable resource, not the underlying deterministic roomId
// (`world-voice:{worldId}`) the WS/LiveKit machinery uses internally — a
// session id is stable per session and naturally scopes every action to
// "the currently (or most recently) active session," with no ambiguity if
// a world's voice room has since ended and restarted.
// -----------------------------------------------------------------------------

import { Router } from "express";
import type { NextFunction, Request, Response } from "express";
import { config } from "./config.js";
import { requireJwtAuth } from "./middleware/requireJwtAuth.js";
import { TokenBucketRateLimiter } from "./ratelimit/tokenBucket.js";
import { logInfo, logWarn } from "./logger.js";
import { sendValidationError } from "./utils/httpResponse.js";
import {
  worldIdParamSchema,
  sessionIdParamSchema,
  sessionParticipantParamsSchema,
  startVoiceRoomSchema,
} from "./validators/worldVoiceSchemas.js";
import { z } from "zod";
import {
  startVoiceRoomSession,
  getActiveVoiceRoomSession,
  joinVoiceRoomSession,
  leaveVoiceRoomSession,
  endVoiceRoomSession,
  muteParticipant,
  promoteParticipant,
} from "./services/worldVoiceService.js";
import { worldVoiceRequestsTotal } from "./metrics/definitions.js";

const muteBodySchema = z.object({ muted: z.boolean().optional().default(true) });

const createLimiter = new TokenBucketRateLimiter("http-world-voice-create");
const manageLimiter = new TokenBucketRateLimiter("http-world-voice-manage");
const CREATE_RATE_LIMIT = config.worldVoiceRateLimits.create;
const MANAGE_RATE_LIMIT = config.worldVoiceRateLimits.manage;

const worldVoiceRouter = Router();

function rateLimited(res: Response, action: string): void {
  worldVoiceRequestsTotal.inc({ action, outcome: "rate_limited" });
  res.status(429).json({ success: false, error: "Too many requests. Try again later." });
}

worldVoiceRouter.post("/worlds/:worldId/voice-rooms", requireJwtAuth, (req: Request, res: Response, next: NextFunction) => {
  const paramsParsed = worldIdParamSchema.safeParse(req.params);
  if (!paramsParsed.success) {
    sendValidationError(res, "Invalid worldId");
    return;
  }
  const bodyParsed = startVoiceRoomSchema.safeParse(req.body);
  if (!bodyParsed.success) {
    sendValidationError(res, bodyParsed.error.issues[0]?.message ?? "Invalid request body");
    return;
  }
  const { worldId } = paramsParsed.data;
  const userId = req.authUser!.userId;

  (async () => {
    const allowed = await createLimiter.consume(userId, CREATE_RATE_LIMIT);
    if (!allowed) {
      logWarn("World voice room start rate limited", { worldId, userId });
      rateLimited(res, "start");
      return;
    }

    const result = await startVoiceRoomSession(worldId, userId, bodyParsed.data.roomFormat, bodyParsed.data.title);
    switch (result.outcome) {
      case "not_found":
        worldVoiceRequestsTotal.inc({ action: "start", outcome: "not_found" });
        res.status(404).json({ success: false, error: `World '${worldId}' not found.` });
        return;
      case "not_member":
        worldVoiceRequestsTotal.inc({ action: "start", outcome: "forbidden" });
        res.status(403).json({ success: false, error: `You are not a member of world '${worldId}'.` });
        return;
      case "locked":
        worldVoiceRequestsTotal.inc({ action: "start", outcome: "conflict" });
        res.status(409).json({ success: false, error: "This world's voice room is currently locked." });
        return;
      case "removed":
        worldVoiceRequestsTotal.inc({ action: "start", outcome: "forbidden" });
        res.status(403).json({ success: false, code: "REMOVED_FROM_ROOM", error: "The host removed you from this voice room." });
        return;
      case "unavailable":
        worldVoiceRequestsTotal.inc({ action: "start", outcome: "unavailable" });
        res.status(503).json({ success: false, error: "Voice rooms are not available in this environment." });
        return;
      case "already_active":
        logInfo("World voice room already active", { worldId, userId, sessionId: result.session.id });
        worldVoiceRequestsTotal.inc({ action: "start", outcome: "already_active" });
        res.status(200).json({ success: true, alreadyActive: true, session: result.session });
        return;
      case "started":
        logInfo("World voice room session started", { worldId, userId, sessionId: result.session.id });
        worldVoiceRequestsTotal.inc({ action: "start", outcome: "success" });
        res.status(201).json({
          success: true,
          alreadyActive: false,
          session: result.session,
          token: result.token,
          mediaServerEndpoint: result.mediaServerEndpoint,
        });
        return;
    }
  })().catch(next);
});

worldVoiceRouter.get(
  "/worlds/:worldId/voice-rooms/active",
  requireJwtAuth,
  (req: Request, res: Response, next: NextFunction) => {
    const paramsParsed = worldIdParamSchema.safeParse(req.params);
    if (!paramsParsed.success) {
      sendValidationError(res, "Invalid worldId");
      return;
    }
    const { worldId } = paramsParsed.data;
    const userId = req.authUser!.userId;

    (async () => {
      const allowed = await manageLimiter.consume(userId, MANAGE_RATE_LIMIT);
      if (!allowed) {
        logWarn("World voice room active-lookup rate limited", { worldId, userId });
        rateLimited(res, "active");
        return;
      }

      const result = await getActiveVoiceRoomSession(worldId, userId);
      switch (result.outcome) {
        case "not_found":
          worldVoiceRequestsTotal.inc({ action: "active", outcome: "not_found" });
          res.status(404).json({ success: false, error: `World '${worldId}' not found.` });
          return;
        case "not_member":
          worldVoiceRequestsTotal.inc({ action: "active", outcome: "forbidden" });
          res.status(403).json({ success: false, error: `You are not a member of world '${worldId}'.` });
          return;
        case "found":
          worldVoiceRequestsTotal.inc({ action: "active", outcome: "success" });
          res.status(200).json({
            success: true,
            session: result.session,
            participantCount: result.participantCount,
            myRole: result.myRole,
            participants: result.participants,
          });
          return;
      }
    })().catch(next);
  },
);

worldVoiceRouter.post("/voice-rooms/:sessionId/join", requireJwtAuth, (req: Request, res: Response, next: NextFunction) => {
  const paramsParsed = sessionIdParamSchema.safeParse(req.params);
  if (!paramsParsed.success) {
    sendValidationError(res, "Invalid sessionId");
    return;
  }
  const { sessionId } = paramsParsed.data;
  const userId = req.authUser!.userId;

  (async () => {
    const allowed = await manageLimiter.consume(userId, MANAGE_RATE_LIMIT);
    if (!allowed) {
      logWarn("World voice room join rate limited", { sessionId, userId });
      rateLimited(res, "join");
      return;
    }

    const result = await joinVoiceRoomSession(sessionId, userId);
    switch (result.outcome) {
      case "not_found":
        worldVoiceRequestsTotal.inc({ action: "join", outcome: "not_found" });
        res.status(404).json({ success: false, error: `No active voice-room session '${sessionId}'.` });
        return;
      case "not_member":
        worldVoiceRequestsTotal.inc({ action: "join", outcome: "forbidden" });
        res.status(403).json({ success: false, error: "You are not a member of this session's world." });
        return;
      case "locked":
        worldVoiceRequestsTotal.inc({ action: "join", outcome: "conflict" });
        res.status(409).json({ success: false, error: "This voice room is currently locked." });
        return;
      case "removed":
        worldVoiceRequestsTotal.inc({ action: "join", outcome: "forbidden" });
        res.status(403).json({ success: false, code: "REMOVED_FROM_ROOM", error: "The host removed you from this voice room." });
        return;
      case "unavailable":
        worldVoiceRequestsTotal.inc({ action: "join", outcome: "unavailable" });
        res.status(503).json({ success: false, error: "Voice rooms are not available in this environment." });
        return;
      case "joined":
        logInfo("World voice room REST join", { sessionId, userId, role: result.role });
        worldVoiceRequestsTotal.inc({ action: "join", outcome: "success" });
        res.status(200).json({
          success: true,
          roomId: result.roomId,
          token: result.token,
          mediaServerEndpoint: result.mediaServerEndpoint,
          role: result.role,
        });
        return;
    }
  })().catch(next);
});

worldVoiceRouter.post("/voice-rooms/:sessionId/leave", requireJwtAuth, (req: Request, res: Response, next: NextFunction) => {
  const paramsParsed = sessionIdParamSchema.safeParse(req.params);
  if (!paramsParsed.success) {
    sendValidationError(res, "Invalid sessionId");
    return;
  }
  const { sessionId } = paramsParsed.data;
  const userId = req.authUser!.userId;

  (async () => {
    const allowed = await manageLimiter.consume(userId, MANAGE_RATE_LIMIT);
    if (!allowed) {
      logWarn("World voice room leave rate limited", { sessionId, userId });
      rateLimited(res, "leave");
      return;
    }

    const result = await leaveVoiceRoomSession(sessionId, userId);
    switch (result.outcome) {
      case "not_found":
        worldVoiceRequestsTotal.inc({ action: "leave", outcome: "not_found" });
        res.status(404).json({ success: false, error: `No active voice-room session '${sessionId}'.` });
        return;
      case "not_participant":
        worldVoiceRequestsTotal.inc({ action: "leave", outcome: "not_found" });
        res.status(404).json({ success: false, error: "You are not currently a participant in this session." });
        return;
      case "left":
        logInfo("World voice room left", { sessionId, userId, sessionEnded: result.sessionEnded });
        worldVoiceRequestsTotal.inc({ action: "leave", outcome: "success" });
        res.status(200).json({ success: true, sessionEnded: result.sessionEnded });
        return;
    }
  })().catch(next);
});

worldVoiceRouter.post("/voice-rooms/:sessionId/end", requireJwtAuth, (req: Request, res: Response, next: NextFunction) => {
  const paramsParsed = sessionIdParamSchema.safeParse(req.params);
  if (!paramsParsed.success) {
    sendValidationError(res, "Invalid sessionId");
    return;
  }
  const { sessionId } = paramsParsed.data;
  const userId = req.authUser!.userId;

  (async () => {
    const allowed = await manageLimiter.consume(userId, MANAGE_RATE_LIMIT);
    if (!allowed) {
      logWarn("World voice room end rate limited", { sessionId, userId });
      rateLimited(res, "end");
      return;
    }

    const result = await endVoiceRoomSession(sessionId, userId);
    switch (result.outcome) {
      case "not_found":
        worldVoiceRequestsTotal.inc({ action: "end", outcome: "not_found" });
        res.status(404).json({ success: false, error: `No active voice-room session '${sessionId}'.` });
        return;
      case "forbidden":
        logWarn("Rejected world voice room end: not host/moderator", { sessionId, userId });
        worldVoiceRequestsTotal.inc({ action: "end", outcome: "forbidden" });
        res.status(403).json({ success: false, error: "Only this session's host or a world owner/admin can end it." });
        return;
      case "ended":
        logInfo("World voice room ended", { sessionId, userId });
        worldVoiceRequestsTotal.inc({ action: "end", outcome: "success" });
        res.status(200).json({ success: true });
        return;
    }
  })().catch(next);
});

worldVoiceRouter.post(
  "/voice-rooms/:sessionId/participants/:userId/mute",
  requireJwtAuth,
  (req: Request, res: Response, next: NextFunction) => {
    const paramsParsed = sessionParticipantParamsSchema.safeParse(req.params);
    if (!paramsParsed.success) {
      sendValidationError(res, "Invalid sessionId or userId");
      return;
    }
    const bodyParsed = muteBodySchema.safeParse(req.body ?? {});
    if (!bodyParsed.success) {
      sendValidationError(res, "Invalid request body");
      return;
    }
    const { sessionId, userId: targetUserId } = paramsParsed.data;
    const actorUserId = req.authUser!.userId;

    (async () => {
      const allowed = await manageLimiter.consume(actorUserId, MANAGE_RATE_LIMIT);
      if (!allowed) {
        logWarn("World voice room mute rate limited", { sessionId, actorUserId });
        rateLimited(res, "mute");
        return;
      }

      const outcome = await muteParticipant(sessionId, actorUserId, targetUserId, bodyParsed.data.muted);
      switch (outcome) {
        case "not_found":
          worldVoiceRequestsTotal.inc({ action: "mute", outcome: "not_found" });
          res.status(404).json({ success: false, error: `No active voice-room session '${sessionId}'.` });
          return;
        case "forbidden":
          logWarn("Rejected world voice room mute: not host/moderator", { sessionId, actorUserId, targetUserId });
          worldVoiceRequestsTotal.inc({ action: "mute", outcome: "forbidden" });
          res.status(403).json({ success: false, error: "Only a host or moderator can mute another participant." });
          return;
        case "muted":
          logInfo("World voice room participant mute changed", { sessionId, actorUserId, targetUserId, muted: bodyParsed.data.muted });
          worldVoiceRequestsTotal.inc({ action: "mute", outcome: "success" });
          res.status(200).json({ success: true, muted: bodyParsed.data.muted });
          return;
      }
    })().catch(next);
  },
);

worldVoiceRouter.post(
  "/voice-rooms/:sessionId/participants/:userId/promote",
  requireJwtAuth,
  (req: Request, res: Response, next: NextFunction) => {
    const paramsParsed = sessionParticipantParamsSchema.safeParse(req.params);
    if (!paramsParsed.success) {
      sendValidationError(res, "Invalid sessionId or userId");
      return;
    }
    const { sessionId, userId: targetUserId } = paramsParsed.data;
    const actorUserId = req.authUser!.userId;

    (async () => {
      const allowed = await manageLimiter.consume(actorUserId, MANAGE_RATE_LIMIT);
      if (!allowed) {
        logWarn("World voice room promote rate limited", { sessionId, actorUserId });
        rateLimited(res, "promote");
        return;
      }

      const outcome = await promoteParticipant(sessionId, actorUserId, targetUserId);
      switch (outcome) {
        case "not_found":
          worldVoiceRequestsTotal.inc({ action: "promote", outcome: "not_found" });
          res.status(404).json({ success: false, error: `No active voice-room session '${sessionId}'.` });
          return;
        case "forbidden":
          logWarn("Rejected world voice room promote: not host/moderator", { sessionId, actorUserId, targetUserId });
          worldVoiceRequestsTotal.inc({ action: "promote", outcome: "forbidden" });
          res.status(403).json({ success: false, error: "Only this session's host or a world owner/admin can promote a speaker." });
          return;
        case "promoted":
          logInfo("World voice room speaker promoted", { sessionId, actorUserId, targetUserId });
          worldVoiceRequestsTotal.inc({ action: "promote", outcome: "success" });
          res.status(200).json({ success: true });
          return;
      }
    })().catch(next);
  },
);

export { worldVoiceRouter };
