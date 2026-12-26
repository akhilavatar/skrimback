// -----------------------------------------------------------------------------
// src/worldsRegistry.ts
//
// Phase 14 — Worlds v1 membership & roles backend. Real REST routes behind
// main-app's useWorldMembership.ts, which today calls these endpoints,
// gets an exception on every call (none of them existed before this
// task), and silently falls back to a localStorage mock (see that file's
// try/catch-and-fall-back-to-localStorage shape on every exported
// function). This closes that gap for real.
//
// Wire contract CONFIRMED against main-app source
// (srkskrimv15-main-merged/src/hooks/useWorldMembership.ts) before writing
// this file, not guessed — in particular: approve/deny operate on
// `:worldId` (never a separate join-request id) with `requesterId` in the
// body (`approveJoinRequest`/`denyJoinRequest`), and branding sends
// `{ atmosphere: atmosphereId }` (`updateWorldAtmosphere`). This is also
// why src/services/worldsService.ts's world_join_requests table has no
// synthetic id column — its real PK is (world_id, requester_user_id),
// matching this exact call shape.
//
// Routes (all requireJwtAuth — accessToken-only, same single checkpoint
// every other authenticated route in this repo uses):
//   POST   /worlds                                    — create a world;
//     the creator becomes 'owner'. New route, not in main-app's original
//     6-endpoint list — CommunityCreateFlow.tsx currently writes a world
//     straight to localStorage with zero backend call (confirmed by
//     reading that file); this is the real backend for it. Not yet wired
//     up on the main-app side (out of scope for this signaling-side task).
//   GET    /skrimchat-world-members/communities        — browse/discovery
//     list. Field names match main-app's real consumption (`paid`,
//     `atmosphere`, `rules`, `cover`, `members`, `joined`, `initials` —
//     see listCommunities's doc comment, src/services/worldsService.ts).
//     A private world is only included for a caller who is already a
//     member of it (same filter main-app's own localStorage fallback
//     already applied).
//   POST   /skrimchat-world-members/join               — {worldId}. OPEN
//     WORLDS ONLY (see the follow-up-pass correction below) — a private
//     world with no existing membership is rejected 409, directing the
//     caller to request-join instead. Already-a-member rejoin is always a
//     safe idempotent no-op regardless of privacy. Fix (payment-enforcement
//     gap, 2026-07-16): a PAID open world with no valid payment_orders row
//     for the caller is rejected 402 (WORLD_PAYMENT_REQUIRED), distinct
//     from the 409 above.
//   POST   /skrimchat-world-members/request-join       — {worldId}. The
//     REAL endpoint main-app calls for private worlds (confirmed against
//     source: WorldDetailScreen.tsx/WorldsScreen.tsx branch on
//     `world.isPrivate` to call this, never `join`, for a private world).
//     Private world, not yet a member -> a world_join_requests row
//     (pending) — NOT payment-gated here even for a private+paid world,
//     see requestJoinWorld's doc comment (worldsService.ts) for why. Open
//     world -> direct 'member' row (defensive, same payment gate as join
//     above). Already a member -> idempotent success.
//   POST   /skrimchat-world-members/cancel-request     — {worldId}.
//     Withdraws the CALLER's own pending request. Only a 'pending' row is
//     ever removed (an approved request is now real membership — use
//     leave; a denied one is already terminal).
//   GET    /skrimchat-world-members/:worldId/pending    — owner/admin
//     only (same gate as approve/deny). `name` in each item is the
//     requester's own userId, not a display name — this server has no
//     display-name store, and main-app's own WorldDetailScreen.tsx calls
//     `req.name.slice(0, 1)` with no null-guard, so this is a
//     non-negotiable non-null placeholder, not decoration.
//   GET    /skrimchat-world-members/:worldId/status     — the caller's
//     own joined/pending/role status. `level` is NOT decorative — main-app
//     gates its admin-only UI with `isAdmin={level === "admin"}` — see
//     getMembershipStatus's/mapRoleToLevel's doc comments.
//   POST   /skrimchat-world-members/leave              — {worldId}.
//     Self-removal only, sole-owner-protected.
//   POST   /skrimchat-world-members/:worldId/approve    — {requesterId}.
//     owner/admin only. Fix (payment-enforcement gap): for a paid world,
//     also requires the target to have a valid payment_orders row —
//     rejected 402 (WORLD_PAYMENT_REQUIRED) otherwise, leaving the request
//     'pending' for a retry once paid. This is the real payment-gate point
//     for a private+paid world (see requestJoinWorld's doc comment).
//   POST   /skrimchat-world-members/:worldId/deny       — {requesterId}.
//     owner/admin only.
//   POST   /skrimchat-world-members/:worldId/branding   — {atmosphere?,
//     cover?}, at least one required. owner/admin only.
//   POST   /skrimchat-world-members/:worldId/role       — {userId, role}.
//     New — promote/demote, not in main-app's original list but required
//     to make the owner/admin/moderator/member role enum meaningful (this
//     task's own framing). owner/admin only (granting 'owner' itself is
//     owner-only — see changeRole's doc comment).
//   DELETE /skrimchat-world-members/:worldId            — owner only,
//     cascades to world_members/world_join_requests via the migration's
//     ON DELETE CASCADE foreign keys.
//
// Follow-up pass (2026-07-16): the initial build treated `join` as
// handling BOTH open and private worlds internally. Re-confirmed against
// main-app source that this was never actually exercised that way by real
// client code — WorldDetailScreen.tsx/WorldsScreen.tsx branch on
// `world.isPrivate` BEFORE calling anything, and call request-join (a
// route that didn't exist yet) for private worlds, never join. `join` is
// now restricted to open worlds only (see joinWorld's doc comment,
// src/services/worldsService.ts) and the five routes that main-app also
// calls but were out of this repo's first pass — communities/pending/
// status/request-join/cancel-request — are now all built.
//
// Monetization Pass A (Phase 17b, 2026-07-17) — two new routes, both under
// the `/worlds/:worldId/...` prefix (matching Phase 15/17a's convention
// for new non-hook-based sub-resource routes, not the original
// `/skrimchat-world-members/...` namespace):
//   GET  /worlds/:worldId/earnings           — owner/admin only. Real
//     totalPaidMembers/grossRevenuePaise/members[], derived live from
//     payment_orders + world_members — see getWorldEarnings's doc comment
//     (src/services/worldsService.ts) for exactly what is and isn't
//     returned (no trial/cancelled/payout fields — none of those concepts
//     exist in this schema).
//   POST /worlds/:worldId/disable-paid-access — owner only. Flips
//     worlds.is_paid to false. Existing paid members keep access
//     PERMANENTLY (no subscription/expiry concept exists here to do
//     otherwise) — see disablePaidAccess's doc comment for the full
//     reasoning; the response's `note` field states this explicitly so
//     it's never left ambiguous to a caller.
// -----------------------------------------------------------------------------

import { randomUUID } from "node:crypto";
import { Router } from "express";
import type { NextFunction, Request, Response } from "express";
import { config } from "./config.js";
import { requireJwtAuth } from "./middleware/requireJwtAuth.js";
import { TokenBucketRateLimiter } from "./ratelimit/tokenBucket.js";
import { logInfo, logWarn, logAudit } from "./logger.js";
import { requireMoneyAge } from "./services/moneyAgeGate.js";
import { sendValidationError } from "./utils/httpResponse.js";
import {
  worldIdParamSchema,
  createWorldSchema,
  joinWorldSchema,
  leaveWorldSchema,
  requestJoinSchema,
  cancelRequestSchema,
  requesterIdBodySchema,
  updateBrandingSchema,
  changeRoleSchema,
} from "./validators/worldsSchemas.js";
import {
  WORLD_SUBSCRIPTION_PURCHASE_TYPE,
  createWorld,
  getWorld,
  joinWorld,
  requestJoinWorld,
  cancelJoinRequest,
  leaveWorld,
  approveJoinRequest,
  denyJoinRequest,
  listPendingRequests,
  getMembershipStatus,
  canSeePrivateWorld,
  updateBranding,
  deleteWorld,
  changeRole,
  listCommunities,
  getWorldEarnings,
  disablePaidAccess,
  toClientWorld,
} from "./services/worldsService.js";
import { worldsRequestsTotal } from "./metrics/definitions.js";
import { purchaseWithCoins, coinPriceForPaise, getBalance } from "./services/coinsService.js";
import { pool } from "./db/pool.js";

const createLimiter = new TokenBucketRateLimiter("http-worlds-create");
const manageLimiter = new TokenBucketRateLimiter("http-worlds-manage");
// Membership status is a cheap read that every World card makes, so it gets
// its own, larger bucket (sharing `manage` made owners see "Join World"
// after browsing a handful of Worlds).
const statusLimiter = new TokenBucketRateLimiter("http-worlds-status");
const STATUS_RATE_LIMIT = config.worldsRateLimits.status;
const CREATE_RATE_LIMIT = config.worldsRateLimits.create;
const MANAGE_RATE_LIMIT = config.worldsRateLimits.manage;

const worldsRouter = Router();

function rateLimited(res: Response, action: string): void {
  worldsRequestsTotal.inc({ action, outcome: "rate_limited" });
  res.status(429).json({ success: false, error: "Too many requests. Try again later." });
}

worldsRouter.post("/worlds", requireJwtAuth, (req: Request, res: Response, next: NextFunction) => {
  const parsed = createWorldSchema.safeParse(req.body);
  if (!parsed.success) {
    sendValidationError(res, parsed.error.issues[0]?.message ?? "Invalid request body");
    return;
  }
  const ownerUserId = req.authUser!.userId;
  const resolvedWorldId = `world-${randomUUID()}`;

  (async () => {
    const allowed = await createLimiter.consume(ownerUserId, CREATE_RATE_LIMIT);
    if (!allowed) {
      logWarn("World creation rate limited", { ownerUserId });
      rateLimited(res, "create");
      return;
    }

    // Creator round 3: charging to join a World needs an 18+ date of birth.
    if (parsed.data.isPaid && !(await requireMoneyAge(ownerUserId, res))) {
      worldsRequestsTotal.inc({ action: "create", outcome: "age_check" });
      return;
    }

    const result = await createWorld({ ...parsed.data, worldId: resolvedWorldId }, ownerUserId);
    if (result.outcome === "conflict") {
      worldsRequestsTotal.inc({ action: "create", outcome: "conflict" });
      res.status(409).json({ success: false, error: `A world with id '${resolvedWorldId}' already exists.` });
      return;
    }

    logInfo("World created", { worldId: resolvedWorldId, ownerUserId });
    logAudit("world_created", { worldId: resolvedWorldId, actorUserId: ownerUserId }, true);
    worldsRequestsTotal.inc({ action: "create", outcome: "success" });
    res.status(201).json({ success: true, world: toClientWorld(result.world, ownerUserId) });
  })().catch(next);
});

worldsRouter.get("/skrimchat-world-members/communities", requireJwtAuth, (req: Request, res: Response, next: NextFunction) => {
  const callerUserId = req.authUser!.userId;

  (async () => {
    const allowed = await statusLimiter.consume(callerUserId, STATUS_RATE_LIMIT);
    if (!allowed) {
      logWarn("World communities list rate limited", { callerUserId });
      rateLimited(res, "communities");
      return;
    }

    const communities = await listCommunities(callerUserId);
    worldsRequestsTotal.inc({ action: "communities", outcome: "success" });
    res.status(200).json(communities);
  })().catch(next);
});

/**
 * Paying for a paid World with coins.
 *   GET  /worlds/:worldId/coin-price     → { coins, balance, isPaid, alreadyPaid }
 *   POST /worlds/:worldId/pay-with-coins → spends the coins and records a paid
 *        order in one step (so the normal join check accepts it), then joins
 *        an open World. 402 when the balance is too low. Paying twice never
 *        charges twice.
 * The coin price is always worked out here from the World's real price —
 * never taken from the app.
 */
worldsRouter.get("/worlds/:worldId/coin-price", requireJwtAuth, (req: Request, res: Response, next: NextFunction) => {
  const paramsParsed = worldIdParamSchema.safeParse(req.params);
  if (!paramsParsed.success) { sendValidationError(res, "Invalid worldId"); return; }
  const { worldId } = paramsParsed.data;
  const userId = req.authUser!.userId;
  (async () => {
    const world = await getWorld(worldId);
    // Medium round 7 (WLD-B18): a private World's price is only for members and people who asked to join.
    if (!world || (world.isPrivate && !(await canSeePrivateWorld(worldId, userId)))) {
      res.status(404).json({ success: false, error: "World not found." });
      return;
    }
    const balance = await getBalance(userId);
    const paid = await pool.query(
      `SELECT 1 FROM payment_orders WHERE user_id = $1 AND purchase_type = $2 AND reference_id = $3 AND status = 'paid' LIMIT 1`,
      [userId, WORLD_SUBSCRIPTION_PURCHASE_TYPE, worldId],
    );
    res.status(200).json({
      success: true,
      isPaid: !!world.isPaid,
      pricePaise: world.pricePaise ?? 0,
      coins: world.isPaid && world.pricePaise ? coinPriceForPaise(world.pricePaise) : 0,
      balance: balance.balance,
      alreadyPaid: (paid.rowCount ?? 0) > 0,
    });
  })().catch(next);
});

worldsRouter.post("/worlds/:worldId/pay-with-coins", requireJwtAuth, (req: Request, res: Response, next: NextFunction) => {
  const paramsParsed = worldIdParamSchema.safeParse(req.params);
  if (!paramsParsed.success) { sendValidationError(res, "Invalid worldId"); return; }
  const { worldId } = paramsParsed.data;
  const userId = req.authUser!.userId;
  (async () => {
    const allowed = await manageLimiter.consume(userId, MANAGE_RATE_LIMIT);
    if (!allowed) { rateLimited(res, "pay_with_coins"); return; }
    const world = await getWorld(worldId);
    // Medium round 7 (WLD-B18): no coins are taken for a private World you haven't asked to join.
    if (!world || (world.isPrivate && !(await canSeePrivateWorld(worldId, userId)))) {
      res.status(404).json({ success: false, error: "World not found." });
      return;
    }
    if (!world.isPaid || !world.pricePaise) { sendValidationError(res, "This World is free — just join it."); return; }

    const purchase = await purchaseWithCoins(userId, { purchaseType: WORLD_SUBSCRIPTION_PURCHASE_TYPE, referenceId: worldId, pricePaise: world.pricePaise });
    if (purchase.outcome === "insufficient") {
      res.status(402).json({ success: false, code: "INSUFFICIENT_COINS", error: `You need ${purchase.needed.toLocaleString("en-IN")} coins (you have ${purchase.balance.toLocaleString("en-IN")}).`, needed: purchase.needed, balance: purchase.balance });
      return;
    }
    if (purchase.outcome === "paid") {
      logAudit("world_paid_with_coins", { worldId, actorUserId: userId, coinsSpent: purchase.coinsSpent }, true);
    }
    // Paid (now or before): join an open World right away; a private World
    // still needs the owner's approval, which now sees the payment.
    const joined = world.isPrivate ? null : await joinWorld(worldId, userId);
    const balance = await getBalance(userId);
    res.status(200).json({
      success: true,
      alreadyPaid: purchase.outcome === "already_paid",
      coinsSpent: purchase.outcome === "paid" ? purchase.coinsSpent : 0,
      balance: balance.balance,
      joined: joined?.outcome === "joined",
      needsApproval: !!world.isPrivate,
    });
  })().catch(next);
});

worldsRouter.post("/skrimchat-world-members/join", requireJwtAuth, (req: Request, res: Response, next: NextFunction) => {
  const parsed = joinWorldSchema.safeParse(req.body);
  if (!parsed.success) {
    sendValidationError(res, parsed.error.issues[0]?.message ?? "Invalid request body");
    return;
  }
  const { worldId } = parsed.data;
  const userId = req.authUser!.userId;

  (async () => {
    const allowed = await manageLimiter.consume(userId, MANAGE_RATE_LIMIT);
    if (!allowed) {
      logWarn("World join rate limited", { worldId, userId });
      rateLimited(res, "join");
      return;
    }

    const result = await joinWorld(worldId, userId);
    switch (result.outcome) {
      case "not_found":
        worldsRequestsTotal.inc({ action: "join", outcome: "not_found" });
        res.status(404).json({ success: false, error: `World '${worldId}' not found.` });
        return;
      case "requires_request":
        // Corrected in the Phase 14 follow-up pass: `join` no longer
        // branches into creating a pending request for a private world —
        // see joinWorld's doc comment (src/services/worldsService.ts) for
        // why. Confirmed against main-app source that real client code
        // never actually calls `join` against a private world in the
        // first place (it calls request-join instead), so this is a
        // defensive fail-closed guard, not a path any current UI hits.
        worldsRequestsTotal.inc({ action: "join", outcome: "conflict" });
        res.status(409).json({
          success: false,
          error: `World '${worldId}' is private. Use POST /skrimchat-world-members/request-join instead.`,
          code: "PRIVATE_WORLD_REQUIRES_REQUEST_JOIN",
        });
        return;
      case "payment_required":
        // Fix: Phase 14 payment-enforcement gap. Distinct code/status from
        // PRIVATE_WORLD_REQUIRES_REQUEST_JOIN above so main-app can tell
        // the two cases apart and drive different UI (open a payment flow
        // vs. send a join request).
        logWarn("Rejected world join: no valid payment for paid world", { worldId, userId });
        worldsRequestsTotal.inc({ action: "join", outcome: "payment_required" });
        res.status(402).json({
          success: false,
          error: `World '${worldId}' requires payment. Complete checkout via POST /payments/create-order (purchaseType: 'world_subscription', referenceId: '${worldId}') and POST /payments/verify first.`,
          code: "WORLD_PAYMENT_REQUIRED",
        });
        return;
      case "joined":
        logInfo("World joined", { worldId, userId, isRejoin: result.isRejoin });
        logAudit("world_joined", { worldId, actorUserId: userId, isRejoin: result.isRejoin }, true);
        worldsRequestsTotal.inc({ action: "join", outcome: "success" });
        res.status(200).json({ success: true, joined: true, isRejoin: result.isRejoin, member: result.member });
        return;
    }
  })().catch(next);
});

worldsRouter.post("/skrimchat-world-members/request-join", requireJwtAuth, (req: Request, res: Response, next: NextFunction) => {
  const parsed = requestJoinSchema.safeParse(req.body);
  if (!parsed.success) {
    sendValidationError(res, parsed.error.issues[0]?.message ?? "Invalid request body");
    return;
  }
  const { worldId } = parsed.data;
  const userId = req.authUser!.userId;

  (async () => {
    const allowed = await manageLimiter.consume(userId, MANAGE_RATE_LIMIT);
    if (!allowed) {
      logWarn("World request-join rate limited", { worldId, userId });
      rateLimited(res, "request_join");
      return;
    }

    const result = await requestJoinWorld(worldId, userId);
    switch (result.outcome) {
      case "not_found":
        worldsRequestsTotal.inc({ action: "request_join", outcome: "not_found" });
        res.status(404).json({ success: false, error: `World '${worldId}' not found.` });
        return;
      case "pending":
        logInfo("World join request created", { worldId, userId });
        logAudit("world_join_requested", { worldId, actorUserId: userId }, true);
        worldsRequestsTotal.inc({ action: "request_join", outcome: "pending" });
        res.status(202).json({ success: true, joined: false, pending: true });
        return;
      case "recently_denied":
        worldsRequestsTotal.inc({ action: "request_join", outcome: "recently_denied" });
        res.status(409).json({
          success: false,
          code: "JOIN_REQUEST_DECLINED",
          error: "Your last request to join was declined. You can ask again in a few days.",
          retryAfter: result.retryAfter,
        });
        return;
      case "payment_required":
        // Fix: Phase 14 payment-enforcement gap — same open+paid-world
        // gate as POST .../join above, reached via request-join's own
        // defensive open-world branch (see requestJoinWorld's doc comment).
        logWarn("Rejected world request-join: no valid payment for paid world", { worldId, userId });
        worldsRequestsTotal.inc({ action: "request_join", outcome: "payment_required" });
        res.status(402).json({
          success: false,
          error: `World '${worldId}' requires payment. Complete checkout via POST /payments/create-order (purchaseType: 'world_subscription', referenceId: '${worldId}') and POST /payments/verify first.`,
          code: "WORLD_PAYMENT_REQUIRED",
        });
        return;
      case "joined":
        logInfo("World joined via request-join (open world)", { worldId, userId, isRejoin: result.isRejoin });
        logAudit("world_joined", { worldId, actorUserId: userId, isRejoin: result.isRejoin }, true);
        worldsRequestsTotal.inc({ action: "request_join", outcome: "success" });
        res.status(200).json({ success: true, joined: true, isRejoin: result.isRejoin, member: result.member });
        return;
    }
  })().catch(next);
});

worldsRouter.post("/skrimchat-world-members/cancel-request", requireJwtAuth, (req: Request, res: Response, next: NextFunction) => {
  const parsed = cancelRequestSchema.safeParse(req.body);
  if (!parsed.success) {
    sendValidationError(res, parsed.error.issues[0]?.message ?? "Invalid request body");
    return;
  }
  const { worldId } = parsed.data;
  const userId = req.authUser!.userId;

  (async () => {
    const allowed = await manageLimiter.consume(userId, MANAGE_RATE_LIMIT);
    if (!allowed) {
      logWarn("World cancel-request rate limited", { worldId, userId });
      rateLimited(res, "cancel_request");
      return;
    }

    const result = await cancelJoinRequest(worldId, userId);
    switch (result.outcome) {
      case "not_found":
        worldsRequestsTotal.inc({ action: "cancel_request", outcome: "not_found" });
        res.status(404).json({ success: false, error: `No pending join request from you for world '${worldId}'.` });
        return;
      case "cancelled":
        logInfo("World join request cancelled", { worldId, userId });
        logAudit("world_join_request_cancelled", { worldId, actorUserId: userId }, true);
        worldsRequestsTotal.inc({ action: "cancel_request", outcome: "success" });
        res.status(200).json({ success: true });
        return;
    }
  })().catch(next);
});

worldsRouter.get(
  "/skrimchat-world-members/:worldId/pending",
  requireJwtAuth,
  (req: Request, res: Response, next: NextFunction) => {
    const paramsParsed = worldIdParamSchema.safeParse(req.params);
    if (!paramsParsed.success) {
      sendValidationError(res, "Invalid worldId");
      return;
    }
    const { worldId } = paramsParsed.data;
    const requesterId = req.authUser!.userId;

    (async () => {
      const allowed = await manageLimiter.consume(requesterId, MANAGE_RATE_LIMIT);
      if (!allowed) {
        logWarn("World pending-requests list rate limited", { worldId, requesterId });
        rateLimited(res, "pending");
        return;
      }

      const result = await listPendingRequests(worldId, requesterId);
      switch (result.outcome) {
        case "not_found":
          worldsRequestsTotal.inc({ action: "pending", outcome: "not_found" });
          res.status(404).json({ success: false, error: `World '${worldId}' not found.` });
          return;
        case "forbidden":
          logWarn("Rejected world pending-requests list: requester is not owner/admin", { worldId, requesterId });
          worldsRequestsTotal.inc({ action: "pending", outcome: "forbidden" });
          res.status(403).json({ success: false, error: "Only world owners/admins can view pending join requests." });
          return;
        case "listed":
          worldsRequestsTotal.inc({ action: "pending", outcome: "success" });
          res.status(200).json(result.requests);
          return;
      }
    })().catch(next);
  },
);

worldsRouter.get(
  "/skrimchat-world-members/:worldId/status",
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
      const allowed = await statusLimiter.consume(userId, STATUS_RATE_LIMIT);
      if (!allowed) {
        logWarn("World status rate limited", { worldId, userId });
        rateLimited(res, "status");
        return;
      }

      const result = await getMembershipStatus(worldId, userId);
      switch (result.outcome) {
        case "not_found":
          worldsRequestsTotal.inc({ action: "status", outcome: "not_found" });
          res.status(404).json({ success: false, error: `World '${worldId}' not found.` });
          return;
        case "found":
          worldsRequestsTotal.inc({ action: "status", outcome: "success" });
          res.status(200).json(result.status);
          return;
      }
    })().catch(next);
  },
);

worldsRouter.post("/skrimchat-world-members/leave", requireJwtAuth, (req: Request, res: Response, next: NextFunction) => {
  const parsed = leaveWorldSchema.safeParse(req.body);
  if (!parsed.success) {
    sendValidationError(res, parsed.error.issues[0]?.message ?? "Invalid request body");
    return;
  }
  const { worldId } = parsed.data;
  const userId = req.authUser!.userId;

  (async () => {
    const allowed = await manageLimiter.consume(userId, MANAGE_RATE_LIMIT);
    if (!allowed) {
      logWarn("World leave rate limited", { worldId, userId });
      rateLimited(res, "leave");
      return;
    }

    const result = await leaveWorld(worldId, userId);
    switch (result.outcome) {
      case "not_found":
        worldsRequestsTotal.inc({ action: "leave", outcome: "not_found" });
        res.status(404).json({ success: false, error: `Not a member of world '${worldId}'.` });
        return;
      case "last_owner":
        worldsRequestsTotal.inc({ action: "leave", outcome: "conflict" });
        res.status(409).json({
          success: false,
          error: "Cannot leave while you are the sole remaining owner and other members are still in this world. Promote a co-owner first.",
        });
        return;
      case "left":
        logInfo("World left", { worldId, userId });
        logAudit("world_left", { worldId, actorUserId: userId }, true);
        worldsRequestsTotal.inc({ action: "leave", outcome: "success" });
        res.status(200).json({ success: true });
        return;
    }
  })().catch(next);
});

worldsRouter.post(
  "/skrimchat-world-members/:worldId/approve",
  requireJwtAuth,
  (req: Request, res: Response, next: NextFunction) => {
    const paramsParsed = worldIdParamSchema.safeParse(req.params);
    if (!paramsParsed.success) {
      sendValidationError(res, "Invalid worldId");
      return;
    }
    const bodyParsed = requesterIdBodySchema.safeParse(req.body);
    if (!bodyParsed.success) {
      sendValidationError(res, bodyParsed.error.issues[0]?.message ?? "Invalid request body");
      return;
    }
    const { worldId } = paramsParsed.data;
    const { requesterId: targetUserId } = bodyParsed.data;
    const approverId = req.authUser!.userId;

    (async () => {
      const allowed = await manageLimiter.consume(approverId, MANAGE_RATE_LIMIT);
      if (!allowed) {
        logWarn("World approve rate limited", { worldId, approverId });
        rateLimited(res, "approve");
        return;
      }

      const result = await approveJoinRequest(worldId, approverId, targetUserId);
      switch (result.outcome) {
        case "not_found":
          worldsRequestsTotal.inc({ action: "approve", outcome: "not_found" });
          res.status(404).json({ success: false, error: `No pending join request from '${targetUserId}' for world '${worldId}'.` });
          return;
        case "forbidden":
          logWarn("Rejected world approve: requester is not owner/admin", { worldId, approverId, targetUserId });
          worldsRequestsTotal.inc({ action: "approve", outcome: "forbidden" });
          res.status(403).json({ success: false, error: "Only world owners/admins can approve join requests." });
          return;
        case "payment_required":
          // Fix: Phase 14 payment-enforcement gap — the actual
          // membership-granting moment for a private+paid world; the
          // request stays 'pending' (approveJoinRequest rolls back the
          // status change), so the approver can retry once the target has
          // paid.
          logWarn("Rejected world approve: target has no valid payment for paid world", { worldId, approverId, targetUserId });
          worldsRequestsTotal.inc({ action: "approve", outcome: "payment_required" });
          res.status(402).json({
            success: false,
            error: `User '${targetUserId}' has not completed payment for paid world '${worldId}'. They must complete checkout via POST /payments/create-order (purchaseType: 'world_subscription', referenceId: '${worldId}') and POST /payments/verify before this request can be approved.`,
            code: "WORLD_PAYMENT_REQUIRED",
          });
          return;
        case "approved":
          logInfo("World join request approved", { worldId, approverId, targetUserId });
          logAudit("world_join_approved", { worldId, actorUserId: approverId, targetUserId }, true);
          worldsRequestsTotal.inc({ action: "approve", outcome: "success" });
          res.status(200).json({ success: true, member: result.member });
          return;
      }
    })().catch(next);
  },
);

worldsRouter.post(
  "/skrimchat-world-members/:worldId/deny",
  requireJwtAuth,
  (req: Request, res: Response, next: NextFunction) => {
    const paramsParsed = worldIdParamSchema.safeParse(req.params);
    if (!paramsParsed.success) {
      sendValidationError(res, "Invalid worldId");
      return;
    }
    const bodyParsed = requesterIdBodySchema.safeParse(req.body);
    if (!bodyParsed.success) {
      sendValidationError(res, bodyParsed.error.issues[0]?.message ?? "Invalid request body");
      return;
    }
    const { worldId } = paramsParsed.data;
    const { requesterId: targetUserId } = bodyParsed.data;
    const denierId = req.authUser!.userId;

    (async () => {
      const allowed = await manageLimiter.consume(denierId, MANAGE_RATE_LIMIT);
      if (!allowed) {
        logWarn("World deny rate limited", { worldId, denierId });
        rateLimited(res, "deny");
        return;
      }

      const result = await denyJoinRequest(worldId, denierId, targetUserId);
      switch (result.outcome) {
        case "not_found":
          worldsRequestsTotal.inc({ action: "deny", outcome: "not_found" });
          res.status(404).json({ success: false, error: `No pending join request from '${targetUserId}' for world '${worldId}'.` });
          return;
        case "forbidden":
          logWarn("Rejected world deny: requester is not owner/admin", { worldId, denierId, targetUserId });
          worldsRequestsTotal.inc({ action: "deny", outcome: "forbidden" });
          res.status(403).json({ success: false, error: "Only world owners/admins can deny join requests." });
          return;
        case "denied":
          logInfo("World join request denied", { worldId, denierId, targetUserId });
          logAudit("world_join_denied", { worldId, actorUserId: denierId, targetUserId }, true);
          worldsRequestsTotal.inc({ action: "deny", outcome: "success" });
          res.status(200).json({ success: true });
          return;
      }
    })().catch(next);
  },
);

worldsRouter.post(
  "/skrimchat-world-members/:worldId/branding",
  requireJwtAuth,
  (req: Request, res: Response, next: NextFunction) => {
    const paramsParsed = worldIdParamSchema.safeParse(req.params);
    if (!paramsParsed.success) {
      sendValidationError(res, "Invalid worldId");
      return;
    }
    const bodyParsed = updateBrandingSchema.safeParse(req.body);
    if (!bodyParsed.success) {
      sendValidationError(res, bodyParsed.error.issues[0]?.message ?? "Invalid request body");
      return;
    }
    const { worldId } = paramsParsed.data;
    const requesterId = req.authUser!.userId;

    (async () => {
      const allowed = await manageLimiter.consume(requesterId, MANAGE_RATE_LIMIT);
      if (!allowed) {
        logWarn("World branding update rate limited", { worldId, requesterId });
        rateLimited(res, "branding");
        return;
      }

      const result = await updateBranding(worldId, requesterId, {
        atmosphereId: bodyParsed.data.atmosphere,
        coverUrl: bodyParsed.data.cover,
        lobbyTheme: bodyParsed.data.lobbyTheme,
      });
      switch (result.outcome) {
        case "not_found":
          worldsRequestsTotal.inc({ action: "branding", outcome: "not_found" });
          res.status(404).json({ success: false, error: `World '${worldId}' not found.` });
          return;
        case "forbidden":
          logWarn("Rejected world branding update: requester is not owner/admin", { worldId, requesterId });
          worldsRequestsTotal.inc({ action: "branding", outcome: "forbidden" });
          res.status(403).json({ success: false, error: "Only world owners/admins can update branding." });
          return;
        case "updated":
          logInfo("World branding updated", { worldId, requesterId });
          logAudit("world_branding_updated", { worldId, actorUserId: requesterId }, true);
          worldsRequestsTotal.inc({ action: "branding", outcome: "success" });
          res.status(200).json({ success: true, world: toClientWorld(result.world, requesterId) });
          return;
      }
    })().catch(next);
  },
);

worldsRouter.post(
  "/skrimchat-world-members/:worldId/role",
  requireJwtAuth,
  (req: Request, res: Response, next: NextFunction) => {
    const paramsParsed = worldIdParamSchema.safeParse(req.params);
    if (!paramsParsed.success) {
      sendValidationError(res, "Invalid worldId");
      return;
    }
    const bodyParsed = changeRoleSchema.safeParse(req.body);
    if (!bodyParsed.success) {
      sendValidationError(res, bodyParsed.error.issues[0]?.message ?? "Invalid request body");
      return;
    }
    const { worldId } = paramsParsed.data;
    const { userId: targetUserId, role } = bodyParsed.data;
    const requesterId = req.authUser!.userId;

    (async () => {
      const allowed = await manageLimiter.consume(requesterId, MANAGE_RATE_LIMIT);
      if (!allowed) {
        logWarn("World role change rate limited", { worldId, requesterId });
        rateLimited(res, "role_change");
        return;
      }

      const result = await changeRole(worldId, requesterId, targetUserId, role);
      switch (result.outcome) {
        case "not_found":
          worldsRequestsTotal.inc({ action: "role_change", outcome: "not_found" });
          res.status(404).json({ success: false, error: `World '${worldId}' or member '${targetUserId}' not found.` });
          return;
        case "forbidden":
          logWarn("Rejected world role change", { worldId, requesterId, targetUserId, role });
          worldsRequestsTotal.inc({ action: "role_change", outcome: "forbidden" });
          res.status(403).json({
            success: false,
            error: "Only world owners/admins can change roles, and only an owner can grant the owner role.",
          });
          return;
        case "last_owner":
          worldsRequestsTotal.inc({ action: "role_change", outcome: "conflict" });
          res.status(409).json({
            success: false,
            error: "Cannot demote the sole remaining owner while other members are still in this world.",
          });
          return;
        case "changed":
          logInfo("World member role changed", { worldId, requesterId, targetUserId, role });
          logAudit("world_role_changed", { worldId, actorUserId: requesterId, targetUserId, role }, true);
          worldsRequestsTotal.inc({ action: "role_change", outcome: "success" });
          res.status(200).json({ success: true, member: result.member });
          return;
      }
    })().catch(next);
  },
);

worldsRouter.delete(
  "/skrimchat-world-members/:worldId",
  requireJwtAuth,
  (req: Request, res: Response, next: NextFunction) => {
    const paramsParsed = worldIdParamSchema.safeParse(req.params);
    if (!paramsParsed.success) {
      sendValidationError(res, "Invalid worldId");
      return;
    }
    const { worldId } = paramsParsed.data;
    const requesterId = req.authUser!.userId;

    (async () => {
      const allowed = await manageLimiter.consume(requesterId, MANAGE_RATE_LIMIT);
      if (!allowed) {
        logWarn("World delete rate limited", { worldId, requesterId });
        rateLimited(res, "delete");
        return;
      }

      const result = await deleteWorld(worldId, requesterId);
      switch (result.outcome) {
        case "not_found":
          worldsRequestsTotal.inc({ action: "delete", outcome: "not_found" });
          res.status(404).json({ success: false, error: `World '${worldId}' not found.` });
          return;
        case "forbidden":
          logWarn("Rejected world delete: requester is not owner", { worldId, requesterId });
          worldsRequestsTotal.inc({ action: "delete", outcome: "forbidden" });
          res.status(403).json({ success: false, error: "Only the world owner can delete this world." });
          return;
        case "deleted":
          logInfo("World deleted", { worldId, requesterId });
          logAudit("world_deleted", { worldId, actorUserId: requesterId }, true);
          worldsRequestsTotal.inc({ action: "delete", outcome: "success" });
          res.status(200).json({ success: true });
          return;
      }
    })().catch(next);
  },
);

// -----------------------------------------------------------------------------
// Monetization Pass A (Phase 17b) — new. Both use the `/worlds/:worldId/...`
// prefix (not `/skrimchat-world-members/:worldId/...`) — matching the
// convention Phase 15/17a already established for new, non-hook-based
// worlds sub-resource routes (posts, wiki), since neither of these two is
// part of main-app's original useWorldMembership.ts endpoint list either.
// -----------------------------------------------------------------------------

worldsRouter.get("/worlds/:worldId/earnings", requireJwtAuth, (req: Request, res: Response, next: NextFunction) => {
  const paramsParsed = worldIdParamSchema.safeParse(req.params);
  if (!paramsParsed.success) {
    sendValidationError(res, "Invalid worldId");
    return;
  }
  const { worldId } = paramsParsed.data;
  const requesterId = req.authUser!.userId;

  (async () => {
    const allowed = await manageLimiter.consume(requesterId, MANAGE_RATE_LIMIT);
    if (!allowed) {
      logWarn("World earnings rate limited", { worldId, requesterId });
      rateLimited(res, "earnings");
      return;
    }

    const result = await getWorldEarnings(worldId, requesterId);
    switch (result.outcome) {
      case "not_found":
        worldsRequestsTotal.inc({ action: "earnings", outcome: "not_found" });
        res.status(404).json({ success: false, error: `World '${worldId}' not found.` });
        return;
      case "forbidden":
        logWarn("Rejected world earnings: requester is not owner/admin", { worldId, requesterId });
        worldsRequestsTotal.inc({ action: "earnings", outcome: "forbidden" });
        res.status(403).json({ success: false, error: "Only world owners/admins can view earnings." });
        return;
      case "found":
        worldsRequestsTotal.inc({ action: "earnings", outcome: "success" });
        res.status(200).json({ success: true, earnings: result.earnings });
        return;
    }
  })().catch(next);
});

worldsRouter.post(
  "/worlds/:worldId/disable-paid-access",
  requireJwtAuth,
  (req: Request, res: Response, next: NextFunction) => {
    const paramsParsed = worldIdParamSchema.safeParse(req.params);
    if (!paramsParsed.success) {
      sendValidationError(res, "Invalid worldId");
      return;
    }
    const { worldId } = paramsParsed.data;
    const requesterId = req.authUser!.userId;

    (async () => {
      const allowed = await manageLimiter.consume(requesterId, MANAGE_RATE_LIMIT);
      if (!allowed) {
        logWarn("World disable-paid-access rate limited", { worldId, requesterId });
        rateLimited(res, "disable_paid_access");
        return;
      }

      const result = await disablePaidAccess(worldId, requesterId);
      switch (result.outcome) {
        case "not_found":
          worldsRequestsTotal.inc({ action: "disable_paid_access", outcome: "not_found" });
          res.status(404).json({ success: false, error: `World '${worldId}' not found.` });
          return;
        case "forbidden":
          logWarn("Rejected world disable-paid-access: requester is not owner", { worldId, requesterId });
          worldsRequestsTotal.inc({ action: "disable_paid_access", outcome: "forbidden" });
          res.status(403).json({ success: false, error: "Only the world owner can disable paid access." });
          return;
        case "disabled":
          logInfo("World paid access disabled", { worldId, requesterId });
          logAudit("world_paid_access_disabled", { worldId, actorUserId: requesterId }, true);
          worldsRequestsTotal.inc({ action: "disable_paid_access", outcome: "success" });
          res.status(200).json({
            success: true,
            world: result.world,
            note:
              "Paid access has been disabled for this world. Existing members who already joined keep their access permanently " +
              "(this schema has no subscription/expiry concept, so nothing is revoked). New members joining from now on will not be asked to pay.",
          });
          return;
      }
    })().catch(next);
  },
);

export { worldsRouter };
