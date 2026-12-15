// -----------------------------------------------------------------------------
// src/veilInvitesRegistry.ts
//
// Feature: Veil invite protocol. Root cause + full design: see
// src/services/veilInvitesService.ts's module doc comment and
// migrations/1734900000000_veil-invites.cjs's doc comment.
//
// PRIVACY BOUNDARY: a Veil invite must NEVER be delivered through Phase 6's
// general notification system (createNotification / GET /notifications /
// the Signal feed) — who is attempting to Veil-chat with whom is more
// sensitive than an ordinary follow/reaction/message-request and should
// not appear in the same history a phone-borrower or shoulder-surfer could
// casually see. This is why every route below reads/writes ONLY
// veil_invites and pushes real-time updates via pushToUser directly
// (src/redis/userNotify.ts) — never createNotification. See
// veilInvitesService.ts for exactly where each push happens.
//
// Routes (all requireJwtAuth — accessToken-only, same single checkpoint
// every other authenticated route in this repo uses):
//   POST   /veil-invites                 — {recipientUserId}. Idempotent:
//     an existing pending invite in EITHER direction, or an existing
//     accepted connection, is returned as-is rather than duplicated.
//   GET    /veil-invites/pending         — the caller's own INCOMING
//     pending invites ("Someone sent a Veil invitation").
//   GET    /veil-invites/sent            — the caller's own OUTGOING
//     pending invites.
//   POST   /veil-invites/:id/accept      — recipient-only. Marks accepted
//     and provisions a real, joinable ad hoc room for the pair (see
//     veilInvitesService.ts's respondToVeilInvite).
//   POST   /veil-invites/:id/decline     — recipient-only.
//
// CRITICAL, behavior-change note: this is now the ONLY way a new Veil
// connection is ever established. "search @username -> Invite" (main-app)
// must call POST /veil-invites instead of whatever instant-connect path it
// used before — see veilInvitesService.ts's module doc comment for why
// there was no such real path to migrate away from in THIS repo (the
// `veilChatConnection.ts` file this task's own instructions referenced as
// an existing precedent does not exist anywhere here, confirmed by search
// before writing any of this — the same finding this repo already made
// once for `chatRoomId.ts`/`veilChatConnection.ts`, see
// conversationsRegistry.ts's module doc comment). Consistency is the whole
// point of this task: every entry point for a new Veil connection —
// search-invite today, whatever comes later — must go through the same
// real pending-invite step, never a shortcut that bypasses the
// recipient's consent.
// -----------------------------------------------------------------------------

import { Router } from "express";
import type { NextFunction, Request, Response } from "express";
import { config } from "./config.js";
import { requireJwtAuth } from "./middleware/requireJwtAuth.js";
import { TokenBucketRateLimiter } from "./ratelimit/tokenBucket.js";
import { logInfo, logWarn, logAudit } from "./logger.js";
import { sendValidationError } from "./utils/httpResponse.js";
import { createVeilInviteSchema, veilInviteIdParamSchema } from "./validators/veilInviteSchemas.js";
import { createVeilInvite, listPendingIncoming, listPendingSent, respondToVeilInvite, listVeilConnections, removeVeilConnection,
  clearAllVeilData, counterpartProfiles } from "./services/veilInvitesService.js";
import { veilInvitesRequestsTotal } from "./metrics/definitions.js";

const veilInvitesCreateLimiter = new TokenBucketRateLimiter("http-veil-invites-create");
const veilInvitesManageLimiter = new TokenBucketRateLimiter("http-veil-invites-manage");
const VEIL_INVITES_CREATE_RATE_LIMIT = config.veilInvitesRateLimits.create;
const VEIL_INVITES_MANAGE_RATE_LIMIT = config.veilInvitesRateLimits.manage;

const veilInvitesRouter = Router();

function veilInvitesRateLimited(res: Response, action: string): void {
  veilInvitesRequestsTotal.inc({ action, outcome: "rate_limited" });
  res.status(429).json({ success: false, error: "Too many requests. Try again later." });
}

// -----------------------------------------------------------------------------
// POST /veil-invites
// -----------------------------------------------------------------------------

veilInvitesRouter.post("/veil-invites", requireJwtAuth, (req: Request, res: Response, next: NextFunction) => {
  const bodyParsed = createVeilInviteSchema.safeParse(req.body);
  if (!bodyParsed.success) {
    sendValidationError(res, bodyParsed.error.issues[0]?.message ?? "Invalid request body");
    return;
  }
  const callerUserId = req.authUser!.userId;
  const { recipientUserId } = bodyParsed.data;

  (async () => {
    const allowed = await veilInvitesCreateLimiter.consume(callerUserId, VEIL_INVITES_CREATE_RATE_LIMIT);
    if (!allowed) {
      logWarn("Veil invite create rate limited", { recipientUserId, callerUserId });
      veilInvitesRateLimited(res, "create");
      return;
    }

    const result = await createVeilInvite(callerUserId, recipientUserId);

    if (result.outcome === "self") {
      veilInvitesRequestsTotal.inc({ action: "create", outcome: "invalid" });
      res.status(400).json({ success: false, error: "You cannot send a Veil invite to yourself." });
      return;
    }

    if (result.outcome === "blocked") {
      veilInvitesRequestsTotal.inc({ action: "create", outcome: "forbidden" });
      res.status(403).json({ success: false, code: "USER_BLOCKED", error: "You cannot send a Veil invite to this user." });
      return;
    }

    if (result.outcome === "already_connected") {
      veilInvitesRequestsTotal.inc({ action: "create", outcome: "already_connected" });
      res.status(200).json({ success: true, outcome: "already_connected", roomId: result.roomId });
      return;
    }

    if (result.isNew) {
      logInfo("Veil invite created", { callerUserId, recipientUserId, inviteId: result.invite.id });
      logAudit("veil_invite_created", { actorUserId: callerUserId, recipientUserId, inviteId: result.invite.id }, true);
    }
    veilInvitesRequestsTotal.inc({ action: "create", outcome: "success" });
    res.status(result.isNew ? 201 : 200).json({ success: true, outcome: "pending", invite: result.invite });
  })().catch(next);
});

// -----------------------------------------------------------------------------
// GET /veil-invites/pending, /veil-invites/sent
// -----------------------------------------------------------------------------

veilInvitesRouter.get("/veil-invites/pending", requireJwtAuth, (req: Request, res: Response, next: NextFunction) => {
  const callerUserId = req.authUser!.userId;

  (async () => {
    const allowed = await veilInvitesManageLimiter.consume(callerUserId, VEIL_INVITES_MANAGE_RATE_LIMIT);
    if (!allowed) {
      logWarn("Veil invite pending-list rate limited", { callerUserId });
      veilInvitesRateLimited(res, "list_pending");
      return;
    }

    const invites = await withCounterparts(await listPendingIncoming(callerUserId), callerUserId);
    veilInvitesRequestsTotal.inc({ action: "list_pending", outcome: "success" });
    res.status(200).json({ success: true, invites });
  })().catch(next);
});

veilInvitesRouter.get("/veil-invites/sent", requireJwtAuth, (req: Request, res: Response, next: NextFunction) => {
  const callerUserId = req.authUser!.userId;

  (async () => {
    const allowed = await veilInvitesManageLimiter.consume(callerUserId, VEIL_INVITES_MANAGE_RATE_LIMIT);
    if (!allowed) {
      logWarn("Veil invite sent-list rate limited", { callerUserId });
      veilInvitesRateLimited(res, "list_sent");
      return;
    }

    const invites = await withCounterparts(await listPendingSent(callerUserId), callerUserId);
    veilInvitesRequestsTotal.inc({ action: "list_sent", outcome: "success" });
    res.status(200).json({ success: true, invites });
  })().catch(next);
});

// -----------------------------------------------------------------------------
// Veil fixes — GET /veil-invites/connections (your real Veil chats) and
// DELETE /veil-invites/connections/:userId (leave one). Pending/sent lists
// also carry the other person's name/photo now.
// -----------------------------------------------------------------------------

async function withCounterparts(invites: Awaited<ReturnType<typeof listPendingSent>>, me: string) {
  const profiles = await counterpartProfiles(invites.map((i) => (i.senderUserId === me ? i.recipientUserId : i.senderUserId)));
  return invites.map((i) => ({ ...i, counterpart: profiles.get(i.senderUserId === me ? i.recipientUserId : i.senderUserId) ?? null }));
}

veilInvitesRouter.get("/veil-invites/connections", requireJwtAuth, (req: Request, res: Response, next: NextFunction) => {
  const callerUserId = req.authUser!.userId;
  (async () => {
    if (!(await veilInvitesManageLimiter.consume(callerUserId, VEIL_INVITES_MANAGE_RATE_LIMIT))) {
      veilInvitesRateLimited(res, "list_connections");
      return;
    }
    res.status(200).json({ success: true, connections: await listVeilConnections(callerUserId) });
  })().catch(next);
});

veilInvitesRouter.delete("/veil-invites/all", requireJwtAuth, (req: Request, res: Response, next: NextFunction) => {
  const callerUserId = req.authUser!.userId;
  (async () => {
    if (!(await veilInvitesManageLimiter.consume(callerUserId, VEIL_INVITES_MANAGE_RATE_LIMIT))) {
      veilInvitesRateLimited(res, "clear_all");
      return;
    }
    const cleared = await clearAllVeilData(callerUserId);
    logAudit("veil_all_data_cleared", { actorUserId: callerUserId, ...cleared }, true);
    res.status(200).json({ success: true, ...cleared });
  })().catch(next);
});

veilInvitesRouter.delete("/veil-invites/connections/:userId", requireJwtAuth, (req: Request, res: Response, next: NextFunction) => {
  const callerUserId = req.authUser!.userId;
  const other = String(req.params.userId ?? "");
  if (!/^[A-Za-z0-9_.:-]{1,128}$/.test(other)) {
    res.status(400).json({ success: false, error: "Invalid userId" });
    return;
  }
  (async () => {
    if (!(await veilInvitesManageLimiter.consume(callerUserId, VEIL_INVITES_MANAGE_RATE_LIMIT))) {
      veilInvitesRateLimited(res, "remove_connection");
      return;
    }
    const removed = await removeVeilConnection(callerUserId, other);
    if (!removed) {
      res.status(404).json({ success: false, error: "No Veil chat with that person." });
      return;
    }
    logAudit("veil_connection_removed", { actorUserId: callerUserId, otherUserId: other }, true);
    res.status(200).json({ success: true });
  })().catch(next);
});

// -----------------------------------------------------------------------------
// POST /veil-invites/:id/accept | /decline
// -----------------------------------------------------------------------------

function respondRoute(action: "accept" | "decline") {
  return (req: Request, res: Response, next: NextFunction) => {
    const paramsParsed = veilInviteIdParamSchema.safeParse(req.params);
    if (!paramsParsed.success) {
      sendValidationError(res, "Invalid id");
      return;
    }
    const { id } = paramsParsed.data;
    const callerUserId = req.authUser!.userId;

    (async () => {
      const allowed = await veilInvitesManageLimiter.consume(callerUserId, VEIL_INVITES_MANAGE_RATE_LIMIT);
      if (!allowed) {
        logWarn(`Veil invite ${action} rate limited`, { id, callerUserId });
        veilInvitesRateLimited(res, action);
        return;
      }

      const result = await respondToVeilInvite(id, callerUserId, action === "accept");

      if (result.outcome === "not_found") {
        veilInvitesRequestsTotal.inc({ action, outcome: "not_found" });
        res.status(404).json({ success: false, error: `No Veil invite found with id '${id}'.` });
        return;
      }
      if (result.outcome === "forbidden") {
        veilInvitesRequestsTotal.inc({ action, outcome: "forbidden" });
        res.status(403).json({ success: false, error: "You are not the recipient of this Veil invite." });
        return;
      }
      if (result.outcome === "conflict") {
        veilInvitesRequestsTotal.inc({ action, outcome: "conflict" });
        res.status(409).json({ success: false, error: "This Veil invite has already been responded to." });
        return;
      }

      logAudit(`veil_invite_${action === "accept" ? "accepted" : "declined"}`, { actorUserId: callerUserId, inviteId: id }, true);
      veilInvitesRequestsTotal.inc({ action, outcome: "success" });

      if (result.outcome === "declined") {
        res.status(200).json({ success: true });
        return;
      }

      res.status(200).json({ success: true, roomId: result.roomId, invite: result.invite });
    })().catch(next);
  };
}

veilInvitesRouter.post("/veil-invites/:id/accept", requireJwtAuth, respondRoute("accept"));
veilInvitesRouter.post("/veil-invites/:id/decline", requireJwtAuth, respondRoute("decline"));

export { veilInvitesRouter };
