// -----------------------------------------------------------------------------
// src/pushSubscriptionsRegistry.ts
//
// Feature: real Web Push. Phase 6 (notificationsService.ts's
// createNotification) added real notification rows plus an instant WS push
// ONLY when the recipient has an actively open WebSocket connection — that
// file's own module doc comment already flags the gap this closes: "if
// the app/tab is closed, nothing reaches them until they next open it and
// poll." This adds real browser Web Push (RFC 8030/8291, VAPID) — delivery
// that reaches the recipient's OS notification tray even with the app
// fully closed, needing no AWS-specific service and working identically in
// local dev and production (a real browser talks directly to its own
// vendor's push service — Chrome's, Firefox's, etc.).
//
// This implements Web Push specifically (browser-based) — it covers this
// app's current web client. If/when native iOS/Android apps are built,
// FCM/APNs integration would plug into the SAME createNotification() call
// site (src/services/notificationsService.ts) as an ADDITIONAL delivery
// channel alongside Web Push — the notification-creation and
// preference-checking logic there does not need to change, only a second
// delivery mechanism would be added next to
// src/services/pushSubscriptionsService.ts's deliverWebPush.
//
// Routes (all requireJwtAuth — accessToken-only, same single checkpoint
// every other authenticated route in this repo uses; this app has no
// existing "config a fully-anonymous client needs before login" pattern —
// grep-confirmed before defaulting this to authenticated like everything
// else here — so the public key is fetched only once a session already
// exists, same as every other per-user config this repo serves):
//   GET    /push/vapid-public-key — the public half of this environment's
//     VAPID keypair, so the client can call
//     `PushManager.subscribe({applicationServerKey: publicKey})`. 503s if
//     config.webPush is unset in this environment.
//   POST   /push/subscribe — {endpoint, keys: {p256dh, auth}, userAgent?}.
//     Upserts a push_subscriptions row (unique on endpoint — a re-subscribe
//     from the same browser updates in place rather than duplicating).
//   DELETE /push/subscribe — {endpoint}. Removes a subscription (called
//     when the user disables notifications, or after a subscription this
//     server found dead is also removed browser-side).
//   GET    /push/subscriptions — the caller's own registered devices (a
//     real "manage notification devices" settings list).
//
// The actual DELIVERY side (fetching a recipient's subscriptions and
// sending a real Web Push message) is NOT a route here — it's
// src/services/pushSubscriptionsService.ts's deliverWebPush, called
// directly from notificationsService.ts's createNotification. This file
// is subscription-management only.
// -----------------------------------------------------------------------------

import { Router } from "express";
import type { NextFunction, Request, Response } from "express";
import { config } from "./config.js";
import { requireJwtAuth } from "./middleware/requireJwtAuth.js";
import { TokenBucketRateLimiter } from "./ratelimit/tokenBucket.js";
import { logInfo, logWarn, logAudit } from "./logger.js";
import { sendValidationError } from "./utils/httpResponse.js";
import { subscribeSchema, unsubscribeSchema } from "./validators/pushSubscriptionSchemas.js";
import { upsertSubscription, removeSubscription, listSubscriptions } from "./services/pushSubscriptionsService.js";
import { pushSubscriptionsRequestsTotal } from "./metrics/definitions.js";

const subscribeLimiter = new TokenBucketRateLimiter("http-push-subscribe");
const manageLimiter = new TokenBucketRateLimiter("http-push-manage");

const pushSubscriptionsRouter = Router();

function rateLimited(res: Response, action: string): void {
  pushSubscriptionsRequestsTotal.inc({ action, outcome: "rate_limited" });
  res.status(429).json({ success: false, error: "Too many requests. Try again later." });
}

function notConfigured(res: Response, action: string): void {
  pushSubscriptionsRequestsTotal.inc({ action, outcome: "not_configured" });
  res.status(503).json({ success: false, error: "Web Push is not configured in this environment." });
}

// -----------------------------------------------------------------------------
// GET /push/vapid-public-key
// -----------------------------------------------------------------------------

pushSubscriptionsRouter.get("/push/vapid-public-key", requireJwtAuth, (req: Request, res: Response, next: NextFunction) => {
  if (!config.webPush) {
    notConfigured(res, "get_vapid_key");
    return;
  }
  const callerUserId = req.authUser!.userId;

  (async () => {
    const allowed = await manageLimiter.consume(callerUserId, config.pushSubscriptionsRateLimits.manage);
    if (!allowed) {
      logWarn("Web Push vapid-public-key rate limited", { callerUserId });
      rateLimited(res, "get_vapid_key");
      return;
    }

    pushSubscriptionsRequestsTotal.inc({ action: "get_vapid_key", outcome: "success" });
    res.status(200).json({ success: true, publicKey: config.webPush!.publicKey });
  })().catch(next);
});

// -----------------------------------------------------------------------------
// POST /push/subscribe
// -----------------------------------------------------------------------------

pushSubscriptionsRouter.post("/push/subscribe", requireJwtAuth, (req: Request, res: Response, next: NextFunction) => {
  const bodyParsed = subscribeSchema.safeParse(req.body);
  if (!bodyParsed.success) {
    pushSubscriptionsRequestsTotal.inc({ action: "subscribe", outcome: "invalid" });
    sendValidationError(res, bodyParsed.error.issues[0]?.message ?? "Invalid subscription payload");
    return;
  }
  const callerUserId = req.authUser!.userId;
  const { endpoint, keys, userAgent } = bodyParsed.data;

  (async () => {
    const allowed = await subscribeLimiter.consume(callerUserId, config.pushSubscriptionsRateLimits.subscribe);
    if (!allowed) {
      logWarn("Web Push subscribe rate limited", { callerUserId });
      rateLimited(res, "subscribe");
      return;
    }

    const subscription = await upsertSubscription(callerUserId, {
      endpoint,
      p256dhKey: keys.p256dh,
      authKey: keys.auth,
      userAgent,
    });
    logInfo("Web Push subscription registered", { callerUserId, subscriptionId: subscription.id });
    logAudit("push_subscription_registered", { actorUserId: callerUserId, subscriptionId: subscription.id }, true);
    pushSubscriptionsRequestsTotal.inc({ action: "subscribe", outcome: "success" });
    res.status(201).json({ success: true, subscription });
  })().catch(next);
});

// -----------------------------------------------------------------------------
// DELETE /push/subscribe
// -----------------------------------------------------------------------------

pushSubscriptionsRouter.delete("/push/subscribe", requireJwtAuth, (req: Request, res: Response, next: NextFunction) => {
  const bodyParsed = unsubscribeSchema.safeParse(req.body);
  if (!bodyParsed.success) {
    pushSubscriptionsRequestsTotal.inc({ action: "unsubscribe", outcome: "invalid" });
    sendValidationError(res, bodyParsed.error.issues[0]?.message ?? "Invalid unsubscribe payload");
    return;
  }
  const callerUserId = req.authUser!.userId;
  const { endpoint } = bodyParsed.data;

  (async () => {
    const allowed = await subscribeLimiter.consume(callerUserId, config.pushSubscriptionsRateLimits.subscribe);
    if (!allowed) {
      logWarn("Web Push unsubscribe rate limited", { callerUserId });
      rateLimited(res, "unsubscribe");
      return;
    }

    const result = await removeSubscription(callerUserId, endpoint);
    if (result.outcome === "not_found") {
      pushSubscriptionsRequestsTotal.inc({ action: "unsubscribe", outcome: "not_found" });
      res.status(404).json({ success: false, error: "No matching subscription found." });
      return;
    }

    logInfo("Web Push subscription removed", { callerUserId });
    logAudit("push_subscription_removed", { actorUserId: callerUserId }, true);
    pushSubscriptionsRequestsTotal.inc({ action: "unsubscribe", outcome: "success" });
    res.status(200).json({ success: true });
  })().catch(next);
});

// -----------------------------------------------------------------------------
// GET /push/subscriptions
// -----------------------------------------------------------------------------

pushSubscriptionsRouter.get("/push/subscriptions", requireJwtAuth, (req: Request, res: Response, next: NextFunction) => {
  const callerUserId = req.authUser!.userId;

  (async () => {
    const allowed = await manageLimiter.consume(callerUserId, config.pushSubscriptionsRateLimits.manage);
    if (!allowed) {
      logWarn("Web Push list-subscriptions rate limited", { callerUserId });
      rateLimited(res, "list");
      return;
    }

    const subscriptions = await listSubscriptions(callerUserId);
    pushSubscriptionsRequestsTotal.inc({ action: "list", outcome: "success" });
    res.status(200).json({ success: true, subscriptions });
  })().catch(next);
});

export { pushSubscriptionsRouter };
