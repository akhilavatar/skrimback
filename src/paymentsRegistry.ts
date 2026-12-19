// -----------------------------------------------------------------------------
// src/paymentsRegistry.ts
//
// Real Razorpay payment verification. Before this, no payment backend
// existed anywhere in this repo (confirmed: zero Razorpay code, no order
// creation, no signature verification) — main-app's /payments/verify
// pointed at an unverifiable third backend instead. This router replaces
// that reliance with real, server-side-verified order creation + payment
// confirmation.
//
// Routes (both requireJwtAuth — accessToken-only, no idToken fallback,
// the same single checkpoint every other authenticated route in this repo
// uses):
//   POST /payments/create-order — creates a real Razorpay order
//     (src/services/razorpayClient.ts) and persists it
//     (payment_orders — migration 1732300000000) BEFORE ever returning it
//     to the caller.
//   POST /payments/verify — verifies razorpay_payment_id/razorpay_order_id/
//     razorpay_signature per Razorpay's documented HMAC-SHA256 scheme,
//     server-side, against the account's key secret. Only marks an order
//     paid on success; rejects (a) any order_id with no matching row
//     created via create-order above — closes the client-fabricated
//     order_id gap — (b) a replay of an already-verified order
//     (idempotency), and (c) an invalid/tampered signature. See
//     src/services/paymentsService.ts's verifyAndMarkPaid doc comment for
//     the full defense-by-defense breakdown.
//
// Rate limiting: a dedicated pair of buckets (config.paymentsRateLimits),
// same TokenBucketRateLimiter machinery as every other HTTP route in this
// repo, keyed by the authenticated requester's userId (not IP — every
// caller here already has a real, verified identity, unlike backup-code
// redeem/QR-pairing's public routes, which key on IP+a public identifier).
// -----------------------------------------------------------------------------

import { Router } from "express";
import type { NextFunction, Request, Response } from "express";
import { config } from "./config.js";
import { requireJwtAuth } from "./middleware/requireJwtAuth.js";
import { TokenBucketRateLimiter } from "./ratelimit/tokenBucket.js";
import { logWarn, logAudit } from "./logger.js";
import { createOrderSchema, verifyPaymentSchema } from "./validators/paymentSchemas.js";
import { AdCampaignNotPayableError, AlreadyPaidError, createOrder, verifyAndMarkPaid, WorldNotForSaleError } from "./services/paymentsService.js";
import { maybeCreditCoinPackPurchase, UnknownCoinPackError } from "./services/coinsService.js";
import { maybeActivateAdCampaignPurchase } from "./services/promoteService.js";
import { maybeActivatePassPurchase, PASS_PURCHASE_TYPE } from "./services/jyotish/passService.js";
import { paymentOrdersCreatedTotal, paymentVerificationsTotal } from "./metrics/definitions.js";

const createOrderLimiter = new TokenBucketRateLimiter("http-payments-create-order");
const verifyLimiter = new TokenBucketRateLimiter("http-payments-verify");
const CREATE_ORDER_RATE_LIMIT = config.paymentsRateLimits.createOrder;
const VERIFY_RATE_LIMIT = config.paymentsRateLimits.verify;

// See metrics/definitions.ts's paymentOrdersCreatedTotal doc comment for why
// this bounding exists — the validator allows an open purchaseType string,
// but the metric label must stay bounded cardinality.
const KNOWN_PURCHASE_TYPES = new Set(["world_subscription", "ad_campaign", "coin_pack", "jyotish_pass"]);
function purchaseTypeMetricLabel(purchaseType: string): string {
  return KNOWN_PURCHASE_TYPES.has(purchaseType) ? purchaseType : "other";
}

function sendZodValidationError(res: Response, error: { issues: { path: (string | number)[]; message: string }[] }): void {
  const issue = error.issues[0];
  res.status(400).json({
    success: false,
    error: issue ? `${issue.path.join(".") || "body"}: ${issue.message}` : "Invalid request body",
  });
}

const paymentsRouter = Router();

paymentsRouter.post("/payments/create-order", requireJwtAuth, (req: Request, res: Response, next: NextFunction) => {
  const parsed = createOrderSchema.safeParse(req.body);
  if (!parsed.success) {
    sendZodValidationError(res, parsed.error);
    return;
  }
  const userId = req.authUser!.userId;
  const { amount, currency, purchaseType, referenceId } = parsed.data;

  (async () => {
    const allowed = await createOrderLimiter.consume(userId, CREATE_ORDER_RATE_LIMIT);
    if (!allowed) {
      logWarn("Payment order creation rate limited", { userId });
      res.status(429).json({ success: false, error: "Too many requests. Try again later." });
      return;
    }

    let order;
    try {
      order = await createOrder(userId, amount, currency, purchaseType, referenceId);
    } catch (err) {
      // Fix: Coin Wallet real-money/fake-balance gap — an unrecognized
      // coin_pack amount is rejected here, before any Razorpay order is
      // created (see paymentsService.ts's createOrder doc comment).
      if (err instanceof AlreadyPaidError && purchaseType === PASS_PURCHASE_TYPE) {
        res.status(409).json({ success: false, code: "ALREADY_PAID", alreadyPaid: true, error: "You already have the Jyotish Mitra pass." });
        return;
      }
      if (err instanceof AlreadyPaidError) {
        res.status(409).json({
          success: false,
          code: "ALREADY_PAID",
          alreadyPaid: true,
          error: "You've already paid for this World. You can join without paying again.",
        });
        return;
      }
      if (err instanceof AdCampaignNotPayableError) {
        res.status(404).json({ success: false, error: "Campaign not found or already paid." });
        return;
      }
      if (err instanceof WorldNotForSaleError) {
        res.status(400).json({ success: false, error: "This World isn't charging to join right now." });
        return;
      }
      if (err instanceof UnknownCoinPackError) {
        res.status(400).json({
          success: false,
          error: "This amount does not match any available coin pack. Please select a pack from the Coin Wallet screen.",
        });
        return;
      }
      throw err;
    }

    paymentOrdersCreatedTotal.inc({ purchase_type: purchaseTypeMetricLabel(purchaseType) });
    logAudit("payment_order_created", { actorUserId: req.authUser!.userId, orderId: order.orderId, amount: order.amount, currency: order.currency, purchaseType: order.purchaseType }, true);
    res.json({
      success: true,
      orderId: order.orderId,
      amount: order.amount,
      currency: order.currency,
      purchaseType: order.purchaseType,
      referenceId: order.referenceId,
      // Razorpay Checkout needs the account's public key id client-side to
      // initialize the payment widget — this is the "publishable" half,
      // safe to return (see config.ts's RazorpayConfig doc comment).
      keyId: config.razorpay.keyId,
    });
  })().catch(next);
});

paymentsRouter.post("/payments/verify", requireJwtAuth, (req: Request, res: Response, next: NextFunction) => {
  const parsed = verifyPaymentSchema.safeParse(req.body);
  if (!parsed.success) {
    sendZodValidationError(res, parsed.error);
    return;
  }
  const userId = req.authUser!.userId;
  const { razorpay_order_id, razorpay_payment_id, razorpay_signature } = parsed.data;

  (async () => {
    const allowed = await verifyLimiter.consume(userId, VERIFY_RATE_LIMIT);
    if (!allowed) {
      logWarn("Payment verification rate limited", { userId });
      paymentVerificationsTotal.inc({ outcome: "rate_limited" });
      res.status(429).json({ success: false, error: "Too many requests. Try again later." });
      return;
    }

    const result = await verifyAndMarkPaid(userId, razorpay_order_id, razorpay_payment_id, razorpay_signature);

    switch (result.outcome) {
      case "already_paid_same_payment":
      case "success": {
        const repeat = result.outcome === "already_paid_same_payment";
        paymentVerificationsTotal.inc({ outcome: repeat ? "already_verified" : "success" });

        // Fix: Coin Wallet real-money/fake-balance gap. Only reached once
        // per order (verifyAndMarkPaid's own status='created' guard makes
        // this branch unreachable on a replay) — no-op for every
        // purchaseType other than "coin_pack" (see
        // coinsService.ts's maybeCreditCoinPackPurchase doc comment).
        const creditResult = await maybeCreditCoinPackPurchase(
          userId,
          razorpay_order_id,
          result.amount,
          result.currency,
          result.purchaseType,
        );

        // Phase 17A — real Promote/Ads backend. Only ever reached once per
        // order (same status='created' guard as the coin_pack credit
        // above); no-op for any purchaseType other than "ad_campaign" —
        // see promoteService.ts's maybeActivateAdCampaignPurchase doc
        // comment.
        const adCampaignResult = await maybeActivateAdCampaignPurchase(userId, razorpay_order_id, result.purchaseType);
        // Jyotish Mitra round 19: the lifetime pass. No-op for other purchase types.
        const passResult = await maybeActivatePassPurchase(userId, razorpay_order_id, result.amount, result.purchaseType);
        logAudit("payment_verified", { actorUserId: userId, orderId: razorpay_order_id, amount: result.amount, currency: result.currency, purchaseType: result.purchaseType, coinsCredited: creditResult.credited ? creditResult.coins : 0 }, true);

        res.json({
          success: true,
          ...(repeat ? { alreadyVerified: true } : {}),
          ...(creditResult.credited ? { coinsCredited: creditResult.coins, balance: creditResult.balance } : {}),
          ...(adCampaignResult.activated ? { campaignActivated: true, campaign: adCampaignResult.campaign } : {}),
          ...(passResult.activated ? { jyotishPassActivated: true } : {}),
        });
        return;
      }
      case "order_not_found":
        paymentVerificationsTotal.inc({ outcome: "order_not_found" });
        res.status(404).json({ success: false, error: "Order not found." });
        return;
      case "already_verified":
        paymentVerificationsTotal.inc({ outcome: "already_verified" });
        res.status(409).json({ success: false, error: "This order has already been verified." });
        return;
      case "invalid_signature":
        paymentVerificationsTotal.inc({ outcome: "invalid_signature" });
        res.status(400).json({ success: false, error: "Payment signature verification failed." });
        return;
    }
  })().catch(next);
});

export { paymentsRouter };
