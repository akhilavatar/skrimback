// -----------------------------------------------------------------------------
// src/conversationsRegistry.ts
//
// Real conversation list + message-request backend. Today, main-app's
// Connect screen (separate repo) fakes its entire chat list with
// hardcoded MOCK_CHATS, and there is no real "New Chat" contact picker or
// message-request flow — real 1:1/group message CONTENT already rides the
// existing WS relay (live-chat-message, message-recall, etc., see
// server.ts), but nothing tracked WHICH conversations a user is actually
// part of, so the client had no real list to render. See
// migrations/1734100000000_conversations-message-requests.cjs's doc
// comment for the full schema design rationale — in particular the E2E
// trust boundary and why this is a deliberately separate concept from the
// existing group_chats/group_chat_members backend.
//
// Routes (all requireJwtAuth — accessToken-only, same single checkpoint
// every other authenticated route in this repo uses):
//   GET    /conversations                        — the caller's
//     conversation list, ordered by last_message_at desc.
//   POST   /conversations                         — create/fetch a 1:1
//     ({participantUserId}) or group ({participantUserIds, name?})
//     conversation. A 1:1 between two users who don't mutually follow each
//     other is rejected 403 MESSAGE_REQUEST_REQUIRED — see
//     POST /message-requests below.
//   PATCH  /conversations/:conversationId/read    — updates the caller's
//     own last_read_at for that conversation.
//   GET    /conversations/:conversationId/streak  — Connect real-features
//     pass: {currentStreakDays, bestStreakDays, isAtRisk, lastActivityDate, doneToday}, participant-only.
//     See src/services/conversationStreakService.ts's module doc comment.
//   POST   /message-requests                      — first-contact gate.
//     Body: {recipientId}. 400 if self, or if already mutually following
//     (call POST /conversations directly instead).
//   GET    /message-requests                      — pending requests
//     where the caller is the RECIPIENT (the "Requests" tab).
//   POST   /message-requests/:requestId/accept    — recipient-only. Marks
//     accepted and creates the real conversation.
//   POST   /message-requests/:requestId/decline   — recipient-only.
// -----------------------------------------------------------------------------

import { Router } from "express";
import type { NextFunction, Request, Response } from "express";
import { config } from "./config.js";
import { requireJwtAuth } from "./middleware/requireJwtAuth.js";
import { TokenBucketRateLimiter } from "./ratelimit/tokenBucket.js";
import { logInfo, logWarn, logAudit } from "./logger.js";
import { sendValidationError } from "./utils/httpResponse.js";
import { conversationIdParamSchema, requestIdParamSchema, createConversationSchema, createMessageRequestSchema } from "./validators/conversationSchemas.js";
import {
  listConversationsForUser,
  getConversationSummary,
  createOneToOneConversation,
  createGroupConversation,
  markConversationRead,
  createMessageRequest,
  listIncomingMessageRequests,
  respondToMessageRequest,
  checkConversationMembership,
} from "./services/conversationsService.js";
import { getConversationStreak, listMyConversationStreaks } from "./services/conversationStreakService.js";
import { conversationsRequestsTotal, messageRequestsRequestsTotal } from "./metrics/definitions.js";

const conversationsReadLimiter = new TokenBucketRateLimiter("http-conversations-read");
const conversationsWriteLimiter = new TokenBucketRateLimiter("http-conversations-write");
const CONVERSATIONS_READ_RATE_LIMIT = config.conversationsRateLimits.read;
const CONVERSATIONS_WRITE_RATE_LIMIT = config.conversationsRateLimits.write;

const messageRequestsCreateLimiter = new TokenBucketRateLimiter("http-message-requests-create");
const messageRequestsManageLimiter = new TokenBucketRateLimiter("http-message-requests-manage");
const MESSAGE_REQUESTS_CREATE_RATE_LIMIT = config.messageRequestsRateLimits.create;
const MESSAGE_REQUESTS_MANAGE_RATE_LIMIT = config.messageRequestsRateLimits.manage;

const conversationsRouter = Router();

function conversationsRateLimited(res: Response, action: string): void {
  conversationsRequestsTotal.inc({ action, outcome: "rate_limited" });
  res.status(429).json({ success: false, error: "Too many requests. Try again later." });
}

function messageRequestsRateLimited(res: Response, action: string): void {
  messageRequestsRequestsTotal.inc({ action, outcome: "rate_limited" });
  res.status(429).json({ success: false, error: "Too many requests. Try again later." });
}

// -----------------------------------------------------------------------------
// GET /conversations
// -----------------------------------------------------------------------------

// Low CON-B07: the caller's live 1:1 streaks in one call, for the chat list.
conversationsRouter.get("/conversations/streaks", requireJwtAuth, (req: Request, res: Response, next: NextFunction) => {
  const callerUserId = req.authUser!.userId;
  (async () => {
    const allowed = await conversationsReadLimiter.consume(callerUserId, CONVERSATIONS_READ_RATE_LIMIT);
    if (!allowed) {
      conversationsRateLimited(res, "list_streaks");
      return;
    }
    const streaks = await listMyConversationStreaks(callerUserId);
    conversationsRequestsTotal.inc({ action: "list_streaks", outcome: "success" });
    res.status(200).json({ success: true, streaks });
  })().catch(next);
});

conversationsRouter.get("/conversations", requireJwtAuth, (req: Request, res: Response, next: NextFunction) => {
  const callerUserId = req.authUser!.userId;

  (async () => {
    const allowed = await conversationsReadLimiter.consume(callerUserId, CONVERSATIONS_READ_RATE_LIMIT);
    if (!allowed) {
      logWarn("Conversation list rate limited", { callerUserId });
      conversationsRateLimited(res, "list");
      return;
    }

    const conversations = await listConversationsForUser(callerUserId);
    conversationsRequestsTotal.inc({ action: "list", outcome: "success" });
    res.status(200).json({ success: true, conversations });
  })().catch(next);
});

// -----------------------------------------------------------------------------
// POST /conversations
// -----------------------------------------------------------------------------

conversationsRouter.post("/conversations", requireJwtAuth, (req: Request, res: Response, next: NextFunction) => {
  const bodyParsed = createConversationSchema.safeParse(req.body);
  if (!bodyParsed.success) {
    sendValidationError(res, bodyParsed.error.issues[0]?.message ?? "Invalid request body");
    return;
  }
  const callerUserId = req.authUser!.userId;

  (async () => {
    const allowed = await conversationsWriteLimiter.consume(callerUserId, CONVERSATIONS_WRITE_RATE_LIMIT);
    if (!allowed) {
      logWarn("Conversation create rate limited", { callerUserId });
      conversationsRateLimited(res, "create");
      return;
    }

    const { participantUserId, participantUserIds, name } = bodyParsed.data;

    if (participantUserId !== undefined) {
      const result = await createOneToOneConversation(callerUserId, participantUserId);

      if (result.outcome === "self") {
        conversationsRequestsTotal.inc({ action: "create", outcome: "invalid" });
        res.status(400).json({ success: false, error: "You cannot start a conversation with yourself." });
        return;
      }

      if (result.outcome === "blocked") {
        conversationsRequestsTotal.inc({ action: "create", outcome: "forbidden" });
        res.status(403).json({ success: false, code: "USER_BLOCKED", error: "You cannot start a conversation with this user." });
        return;
      }

      if (result.outcome === "requires_request") {
        conversationsRequestsTotal.inc({ action: "create", outcome: "requires_request" });
        res.status(403).json({
          success: false,
          code: "MESSAGE_REQUEST_REQUIRED",
          error: "You don't follow each other yet. Send a message request first via POST /message-requests.",
        });
        return;
      }

      const conversation = await getConversationSummary(result.conversationId, callerUserId);
      if (result.isNew) {
        logInfo("1:1 conversation created", { callerUserId, participantUserId, conversationId: result.conversationId });
        logAudit("conversation_created", { actorUserId: callerUserId, conversationId: result.conversationId, isGroup: false }, true);
      }
      conversationsRequestsTotal.inc({ action: "create", outcome: "success" });
      res.status(result.isNew ? 201 : 200).json({ success: true, conversation });
      return;
    }

    // Group shape — createConversationSchema's .refine already guarantees
    // participantUserIds is present whenever participantUserId is not.
    const { conversationId } = await createGroupConversation(callerUserId, participantUserIds!, name);
    const conversation = await getConversationSummary(conversationId, callerUserId);
    logInfo("Group conversation created", { callerUserId, conversationId, memberCount: (participantUserIds?.length ?? 0) + 1 });
    logAudit("conversation_created", { actorUserId: callerUserId, conversationId, isGroup: true }, true);
    conversationsRequestsTotal.inc({ action: "create", outcome: "success" });
    res.status(201).json({ success: true, conversation });
  })().catch(next);
});

// -----------------------------------------------------------------------------
// PATCH /conversations/:conversationId/read
// -----------------------------------------------------------------------------

conversationsRouter.patch(
  "/conversations/:conversationId/read",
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
      const allowed = await conversationsWriteLimiter.consume(callerUserId, CONVERSATIONS_WRITE_RATE_LIMIT);
      if (!allowed) {
        logWarn("Conversation mark-read rate limited", { conversationId, callerUserId });
        conversationsRateLimited(res, "mark_read");
        return;
      }

      const result = await markConversationRead(conversationId, callerUserId);

      if (result.outcome === "not_found") {
        conversationsRequestsTotal.inc({ action: "mark_read", outcome: "not_found" });
        res.status(404).json({ success: false, error: `No conversation found with id '${conversationId}'.` });
        return;
      }
      if (result.outcome === "forbidden") {
        conversationsRequestsTotal.inc({ action: "mark_read", outcome: "forbidden" });
        res.status(403).json({ success: false, error: "You are not a member of this conversation." });
        return;
      }

      conversationsRequestsTotal.inc({ action: "mark_read", outcome: "success" });
      res.status(200).json({ success: true, lastReadAt: result.lastReadAt });
    })().catch(next);
  },
);

// -----------------------------------------------------------------------------
// Connect real-features pass — GET /conversations/:conversationId/streak
// -----------------------------------------------------------------------------

conversationsRouter.get(
  "/conversations/:conversationId/streak",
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
      const allowed = await conversationsReadLimiter.consume(callerUserId, CONVERSATIONS_READ_RATE_LIMIT);
      if (!allowed) {
        logWarn("Conversation streak read rate limited", { conversationId, callerUserId });
        conversationsRateLimited(res, "get_streak");
        return;
      }

      const membership = await checkConversationMembership(conversationId, callerUserId);
      if (membership === "not_found") {
        conversationsRequestsTotal.inc({ action: "get_streak", outcome: "not_found" });
        res.status(404).json({ success: false, error: `No conversation found with id '${conversationId}'.` });
        return;
      }
      if (membership === "forbidden") {
        conversationsRequestsTotal.inc({ action: "get_streak", outcome: "forbidden" });
        res.status(403).json({ success: false, error: "You are not a member of this conversation." });
        return;
      }

      const streak = await getConversationStreak(conversationId);
      conversationsRequestsTotal.inc({ action: "get_streak", outcome: "success" });
      res.status(200).json({ success: true, ...streak });
    })().catch(next);
  },
);

// -----------------------------------------------------------------------------
// POST /message-requests
// -----------------------------------------------------------------------------

conversationsRouter.post("/message-requests", requireJwtAuth, (req: Request, res: Response, next: NextFunction) => {
  const bodyParsed = createMessageRequestSchema.safeParse(req.body);
  if (!bodyParsed.success) {
    sendValidationError(res, bodyParsed.error.issues[0]?.message ?? "Invalid request body");
    return;
  }
  const callerUserId = req.authUser!.userId;
  const { recipientId, introText } = bodyParsed.data;

  (async () => {
    const allowed = await messageRequestsCreateLimiter.consume(callerUserId, MESSAGE_REQUESTS_CREATE_RATE_LIMIT);
    if (!allowed) {
      logWarn("Message request create rate limited", { recipientId, callerUserId });
      messageRequestsRateLimited(res, "create");
      return;
    }

    const result = await createMessageRequest(callerUserId, recipientId, introText || undefined);

    if (result.outcome === "self") {
      messageRequestsRequestsTotal.inc({ action: "create", outcome: "invalid" });
      res.status(400).json({ success: false, error: "You cannot send a message request to yourself." });
      return;
    }
    if (result.outcome === "blocked") {
      messageRequestsRequestsTotal.inc({ action: "create", outcome: "forbidden" });
      res.status(403).json({ success: false, code: "USER_BLOCKED", error: "You cannot send a message request to this user." });
      return;
    }
    if (result.outcome === "already_mutual_follow") {
      messageRequestsRequestsTotal.inc({ action: "create", outcome: "invalid" });
      res.status(400).json({
        success: false,
        code: "ALREADY_MUTUAL_FOLLOW",
        error: "You already follow each other — call POST /conversations directly instead.",
      });
      return;
    }
    if (result.outcome === "already_accepted") {
      messageRequestsRequestsTotal.inc({ action: "create", outcome: "success" });
      res.status(200).json({ success: true, request: result.request });
      return;
    }

    logInfo("Message request created", { callerUserId, recipientId, requestId: result.request.id });
    logAudit("message_request_created", { actorUserId: callerUserId, recipientId, requestId: result.request.id }, true);
    messageRequestsRequestsTotal.inc({ action: "create", outcome: "success" });
    res.status(201).json({ success: true, request: result.request });
  })().catch(next);
});

// -----------------------------------------------------------------------------
// GET /message-requests
// -----------------------------------------------------------------------------

conversationsRouter.get("/message-requests", requireJwtAuth, (req: Request, res: Response, next: NextFunction) => {
  const callerUserId = req.authUser!.userId;

  (async () => {
    const allowed = await messageRequestsManageLimiter.consume(callerUserId, MESSAGE_REQUESTS_MANAGE_RATE_LIMIT);
    if (!allowed) {
      logWarn("Message request list rate limited", { callerUserId });
      messageRequestsRateLimited(res, "list");
      return;
    }

    const requests = await listIncomingMessageRequests(callerUserId);
    messageRequestsRequestsTotal.inc({ action: "list", outcome: "success" });
    res.status(200).json({ success: true, requests });
  })().catch(next);
});

// -----------------------------------------------------------------------------
// POST /message-requests/:requestId/accept | /decline
// -----------------------------------------------------------------------------

function respondRoute(action: "accept" | "decline") {
  return (req: Request, res: Response, next: NextFunction) => {
    const paramsParsed = requestIdParamSchema.safeParse(req.params);
    if (!paramsParsed.success) {
      sendValidationError(res, "Invalid requestId");
      return;
    }
    const { requestId } = paramsParsed.data;
    const callerUserId = req.authUser!.userId;

    (async () => {
      const allowed = await messageRequestsManageLimiter.consume(callerUserId, MESSAGE_REQUESTS_MANAGE_RATE_LIMIT);
      if (!allowed) {
        logWarn(`Message request ${action} rate limited`, { requestId, callerUserId });
        messageRequestsRateLimited(res, action);
        return;
      }

      const result = await respondToMessageRequest(requestId, callerUserId, action === "accept");

      if (result.outcome === "not_found") {
        messageRequestsRequestsTotal.inc({ action, outcome: "not_found" });
        res.status(404).json({ success: false, error: `No message request found with id '${requestId}'.` });
        return;
      }
      if (result.outcome === "forbidden") {
        messageRequestsRequestsTotal.inc({ action, outcome: "forbidden" });
        res.status(403).json({ success: false, error: "You are not the recipient of this message request." });
        return;
      }
      if (result.outcome === "conflict") {
        messageRequestsRequestsTotal.inc({ action, outcome: "conflict" });
        res.status(409).json({ success: false, error: "This message request has already been responded to." });
        return;
      }
      if (result.outcome === "blocked") {
        messageRequestsRequestsTotal.inc({ action, outcome: "forbidden" });
        res.status(403).json({ success: false, code: "USER_BLOCKED", error: "You cannot accept a message request from this user." });
        return;
      }

      logAudit(`message_request_${action === "accept" ? "accepted" : "declined"}`, { actorUserId: callerUserId, requestId }, true);
      messageRequestsRequestsTotal.inc({ action, outcome: "success" });

      if (result.outcome === "declined") {
        res.status(200).json({ success: true });
        return;
      }

      const conversation = await getConversationSummary(result.conversationId, callerUserId);
      res.status(200).json({ success: true, conversation });
    })().catch(next);
  };
}

conversationsRouter.post("/message-requests/:requestId/accept", requireJwtAuth, respondRoute("accept"));
conversationsRouter.post("/message-requests/:requestId/decline", requireJwtAuth, respondRoute("decline"));

export { conversationsRouter };
