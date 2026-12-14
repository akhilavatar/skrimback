// -----------------------------------------------------------------------------
// src/groupChatRegistry.ts
//
// Real group-membership backend. Closes two previously-scoped gaps at
// once: group calling had no real member roster (ad hoc call joins send
// `inviteIds: []` — Fix P1.1e — because nothing in this repo tracked "who
// is actually in this group"), and main-app's group chat had no way to
// attribute a message's sender to a role (only a plaintext userId, no
// admin/member concept). This is a NEW table (`group_chats`/
// `group_chat_members`, migration 1732400000000) — deliberately separate
// from the pre-existing `group_members` E2E key-distribution table
// (Encryption Phase E3, src/groupKeyRegistry.ts), which tracks per-DEVICE
// Sender Key membership, not per-user chat roles. See that migration's
// doc comment for the full distinction.
//
// Routes (all requireJwtAuth — accessToken-only, same single checkpoint
// every other authenticated route in this repo uses):
//   POST   /group-chats                          — create a group; the
//     creator becomes 'admin'. `chatId` is optional (server-generates one
//     if omitted, same convention as POST /streams's `roomId` —
//     src/streamRegistry.ts).
//   POST   /group-chats/:chatId/members           — add (or, for an
//     existing member, upsert the role of) a member. Admin-only — enforced
//     server-side in src/services/groupChatService.ts's addMember, not
//     just here.
//   DELETE /group-chats/:chatId/members/:userId   — remove a member.
//     Admin-only, UNLESS the caller is removing themselves (self-removal /
//     "leave", always allowed for an existing member).
//   GET    /group-chats/:chatId/members            — returns the real
//     {userId, role, joinedAt}[] roster. Restricted to existing members —
//     a non-member (even if authenticated) is rejected 403, exactly like
//     they can't `join` a private ad hoc room they were never invited to
//     (Fix P1.1e).
//
// This table is now the real source of truth for group chat membership —
// usable both for group calling (populating `join`'s `inviteIds` field
// correctly from a real roster instead of `[]`) and for chat (main-app
// resolves a message's senderId against this roster's role for
// attribution; display name/avatar are NOT denormalized here — this
// service only tracks membership/role, matching how every other userId
// this repo relays is left for main-app to resolve against its own user
// profile store, e.g. GET /users/resolve never returns a display name
// either).
//
// Rate limiting: a dedicated pair (config.groupChatRateLimits), same
// TokenBucketRateLimiter machinery as every other HTTP route in this repo,
// keyed by the authenticated requester's userId — every caller here
// already has a real, verified identity, same reasoning as
// paymentsRegistry.ts/userResolveRegistry.ts.
// -----------------------------------------------------------------------------

import { Router } from "express";
import type { NextFunction, Request, Response } from "express";
import { config } from "./config.js";
import { requireJwtAuth } from "./middleware/requireJwtAuth.js";
import { TokenBucketRateLimiter } from "./ratelimit/tokenBucket.js";
import { logInfo, logWarn, logAudit } from "./logger.js";
import { sendValidationError } from "./utils/httpResponse.js";
import { chatIdParamSchema, chatIdUserIdParamSchema, createGroupChatSchema, addMemberSchema } from "./validators/groupChatSchemas.js";
import { createGroupChat, getGroupChat, getMember, listMembers, addMember, removeMember } from "./services/groupChatService.js";
import { groupChatRequestsTotal } from "./metrics/definitions.js";

const createLimiter = new TokenBucketRateLimiter("http-groupchats-create");
const manageLimiter = new TokenBucketRateLimiter("http-groupchats-manage");
const CREATE_RATE_LIMIT = config.groupChatRateLimits.create;
const MANAGE_RATE_LIMIT = config.groupChatRateLimits.manage;

const groupChatRouter = Router();

groupChatRouter.post("/group-chats", requireJwtAuth, (req: Request, res: Response, next: NextFunction) => {
  const parsed = createGroupChatSchema.safeParse(req.body);
  if (!parsed.success) {
    sendValidationError(res, parsed.error.issues[0]?.message ?? "Invalid request body");
    return;
  }
  const createdBy = req.authUser!.userId;
  const resolvedChatId = parsed.data.chatId ?? `group-${createdBy}-${Date.now()}`;

  (async () => {
    const allowed = await createLimiter.consume(createdBy, CREATE_RATE_LIMIT);
    if (!allowed) {
      logWarn("Group chat creation rate limited", { createdBy });
      groupChatRequestsTotal.inc({ action: "create", outcome: "rate_limited" });
      res.status(429).json({ success: false, error: "Too many requests. Try again later." });
      return;
    }

    const result = await createGroupChat(resolvedChatId, createdBy);
    if (result.outcome === "conflict") {
      groupChatRequestsTotal.inc({ action: "create", outcome: "conflict" });
      res.status(409).json({ success: false, error: `A group chat with id '${resolvedChatId}' already exists.` });
      return;
    }

    logInfo("Group chat created", { chatId: resolvedChatId, createdBy });
    logAudit("group_chat_created", { chatId: resolvedChatId, actorUserId: createdBy }, true);
    groupChatRequestsTotal.inc({ action: "create", outcome: "success" });
    res.status(201).json({
      success: true,
      chatId: result.group.chatId,
      createdBy: result.group.createdBy,
      createdAt: result.group.createdAt,
    });
  })().catch(next);
});

groupChatRouter.post("/group-chats/:chatId/members", requireJwtAuth, (req: Request, res: Response, next: NextFunction) => {
  const paramsParsed = chatIdParamSchema.safeParse(req.params);
  if (!paramsParsed.success) {
    sendValidationError(res, "Invalid chatId");
    return;
  }
  const bodyParsed = addMemberSchema.safeParse(req.body);
  if (!bodyParsed.success) {
    sendValidationError(res, bodyParsed.error.issues[0]?.message ?? "Invalid request body");
    return;
  }
  const { chatId } = paramsParsed.data;
  const { userId: targetUserId, role } = bodyParsed.data;
  const requesterId = req.authUser!.userId;

  (async () => {
    const allowed = await manageLimiter.consume(requesterId, MANAGE_RATE_LIMIT);
    if (!allowed) {
      logWarn("Group chat member-add rate limited", { chatId, requesterId });
      groupChatRequestsTotal.inc({ action: "add_member", outcome: "rate_limited" });
      res.status(429).json({ success: false, error: "Too many requests. Try again later." });
      return;
    }

    const result = await addMember(chatId, requesterId, targetUserId, role);
    switch (result.outcome) {
      case "not_found":
        groupChatRequestsTotal.inc({ action: "add_member", outcome: "not_found" });
        res.status(404).json({ success: false, error: `Group chat '${chatId}' not found.` });
        return;
      case "forbidden":
        logWarn("Rejected group chat member-add: requester is not an admin", { chatId, requesterId, targetUserId });
        groupChatRequestsTotal.inc({ action: "add_member", outcome: "forbidden" });
        res.status(403).json({ success: false, error: "Only group admins can add members." });
        return;
      case "added":
        logInfo("Group chat member added", { chatId, requesterId, targetUserId, role });
        logAudit("group_chat_member_added", { chatId, actorUserId: requesterId, targetUserId, role }, true);
        groupChatRequestsTotal.inc({ action: "add_member", outcome: "success" });
        res.status(200).json({
          success: true,
          member: { userId: result.member.userId, role: result.member.role, joinedAt: result.member.joinedAt },
        });
        return;
    }
  })().catch(next);
});

groupChatRouter.delete(
  "/group-chats/:chatId/members/:userId",
  requireJwtAuth,
  (req: Request, res: Response, next: NextFunction) => {
    const paramsParsed = chatIdUserIdParamSchema.safeParse(req.params);
    if (!paramsParsed.success) {
      sendValidationError(res, "Invalid chatId or userId");
      return;
    }
    const { chatId, userId: targetUserId } = paramsParsed.data;
    const requesterId = req.authUser!.userId;

    (async () => {
      const allowed = await manageLimiter.consume(requesterId, MANAGE_RATE_LIMIT);
      if (!allowed) {
        logWarn("Group chat member-remove rate limited", { chatId, requesterId });
        groupChatRequestsTotal.inc({ action: "remove_member", outcome: "rate_limited" });
        res.status(429).json({ success: false, error: "Too many requests. Try again later." });
        return;
      }

      const result = await removeMember(chatId, requesterId, targetUserId);
      switch (result.outcome) {
        case "not_found":
          groupChatRequestsTotal.inc({ action: "remove_member", outcome: "not_found" });
          res.status(404).json({ success: false, error: `Group chat '${chatId}' or member '${targetUserId}' not found.` });
          return;
        case "forbidden":
          logWarn("Rejected group chat member-remove: requester is not an admin", { chatId, requesterId, targetUserId });
          groupChatRequestsTotal.inc({ action: "remove_member", outcome: "forbidden" });
          res.status(403).json({ success: false, error: "Only group admins can remove other members." });
          return;
        case "last_admin":
          groupChatRequestsTotal.inc({ action: "remove_member", outcome: "conflict" });
          res.status(409).json({
            success: false,
            error: "Cannot remove the last remaining admin while other members are still in this group.",
          });
          return;
        case "removed":
          logInfo("Group chat member removed", { chatId, requesterId, targetUserId });
          logAudit(
            requesterId === targetUserId ? "group_chat_member_left" : "group_chat_member_removed",
            { chatId, actorUserId: requesterId, targetUserId },
            true,
          );
          groupChatRequestsTotal.inc({ action: "remove_member", outcome: "success" });
          res.status(200).json({ success: true });
          return;
      }
    })().catch(next);
  },
);

groupChatRouter.get("/group-chats/:chatId/members", requireJwtAuth, (req: Request, res: Response, next: NextFunction) => {
  const paramsParsed = chatIdParamSchema.safeParse(req.params);
  if (!paramsParsed.success) {
    sendValidationError(res, "Invalid chatId");
    return;
  }
  const { chatId } = paramsParsed.data;
  const requesterId = req.authUser!.userId;

  (async () => {
    const allowed = await manageLimiter.consume(requesterId, MANAGE_RATE_LIMIT);
    if (!allowed) {
      logWarn("Group chat members-list rate limited", { chatId, requesterId });
      groupChatRequestsTotal.inc({ action: "get_members", outcome: "rate_limited" });
      res.status(429).json({ success: false, error: "Too many requests. Try again later." });
      return;
    }

    const group = await getGroupChat(chatId);
    if (!group) {
      groupChatRequestsTotal.inc({ action: "get_members", outcome: "not_found" });
      res.status(404).json({ success: false, error: `Group chat '${chatId}' not found.` });
      return;
    }

    // Membership-gated, same "can't see what you're not part of" posture
    // as room joins (Fix P1.1e) — an authenticated but non-member caller
    // is rejected 403, not silently handed the roster.
    const requesterMembership = await getMember(chatId, requesterId);
    if (!requesterMembership) {
      logWarn("Rejected group chat members-list: requester is not a member", { chatId, requesterId });
      groupChatRequestsTotal.inc({ action: "get_members", outcome: "forbidden" });
      res.status(403).json({ success: false, error: `Not a member of group chat '${chatId}'.` });
      return;
    }

    const members = await listMembers(chatId);
    groupChatRequestsTotal.inc({ action: "get_members", outcome: "success" });
    res.json({
      success: true,
      chatId,
      members: members.map((m) => ({ userId: m.userId, role: m.role, joinedAt: m.joinedAt })),
    });
  })().catch(next);
});

export { groupChatRouter };
