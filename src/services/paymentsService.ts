// -----------------------------------------------------------------------------
// src/services/paymentsService.ts
//
// Real Razorpay payment verification. Order creation + persistence
// (createOrder) and signature-verified, idempotent payment confirmation
// (verifyAndMarkPaid) — see migration 1732300000000 for the payment_orders
// table this reads/writes and src/paymentsRegistry.ts's module doc comment
// for the full route-level design (auth, rate limiting).
//
// `userId` throughout is the Cognito `sub` (req.authUser.userId), same
// convention as every other user-keyed table in this repo.
// -----------------------------------------------------------------------------

import { randomUUID } from "node:crypto";
import { pool } from "../db/pool.js";
import { logAudit } from "../logger.js";
import { createRazorpayOrder, verifyPaymentSignature } from "./razorpayClient.js";
import { findCoinPack, UnknownCoinPackError } from "./coinsService.js";
import { config } from "../config.js";
import { hasPass, PASS_PURCHASE_TYPE, PASS_REFERENCE } from "./jyotish/passService.js";

export interface CreatedOrder {
  orderId: string;
  amount: number;
  currency: string;
  purchaseType: string;
  referenceId: string | null;
  status: "created";
}

/**
 * Creates a real Razorpay order, THEN persists it — deliberately in that
 * order: a `payment_orders` row must always correspond to a real order
 * Razorpay actually issued, never the reverse. If the INSERT below were to
 * fail after a real order was created, the result is an order Razorpay
 * knows about that this service has no record of — that's a strictly
 * safer failure mode than the opposite (a persisted row for an order that
 * was never really created), since it's exactly the "no matching row"
 * rejection in verifyAndMarkPaid below that closes the client-fabricated
 * order_id gap.
 *
 * `referenceId` (fix: Phase 14 payment-enforcement gap) is persisted
 * verbatim, unvalidated against any other table here — this service has
 * no opinion on what it means; validators/paymentSchemas.ts's `.refine`
 * is what enforces it's present for `purchaseType === 'world_subscription'`,
 * and worldsService.ts's hasValidWorldPayment is the only reader that
 * gives it meaning (a worldId).
 *
 * Fix: Coin Wallet real-money/fake-balance gap — `purchaseType ===
 * 'coin_pack'` is rejected up front (UnknownCoinPackError, before any
 * Razorpay order is created — no money moves) if `amount`/`currency`
 * doesn't match a known entry in config.coinPacks. Confirmed against
 * main-app's real client (src/screens/CoinWalletScreen.tsx via
 * SharedPaymentModal.tsx) before adding this: no `referenceId` (or any
 * other coin-count field) is ever sent for a coin_pack purchase, so
 * `amount` is the ONLY signal available to determine how many coins a
 * successful purchase should credit — see coinsService.ts's findCoinPack
 * doc comment for why this must never be a client-supplied coin count.
 * Every other purchaseType is unaffected by this check.
 */
export class WorldNotForSaleError extends Error {
  constructor(public readonly worldId: string) {
    super(`World '${worldId}' is not a paid World.`);
    this.name = "WorldNotForSaleError";
  }
}

/** WLD-B38: this person has already paid to join this World. */
export class AlreadyPaidError extends Error {
  constructor(public readonly referenceId: string) {
    super(`Already paid for '${referenceId}'.`);
    this.name = "AlreadyPaidError";
  }
}

/** PRO-B02: the ad campaign isn't the caller's, or isn't waiting for payment. */
export class AdCampaignNotPayableError extends Error {
  constructor(public readonly campaignId: string) {
    super(`Ad campaign '${campaignId}' can't be paid for.`);
    this.name = "AdCampaignNotPayableError";
  }
}

export async function createOrder(
  userId: string,
  amount: number,
  currency: string,
  purchaseType: string,
  referenceId?: string,
): Promise<CreatedOrder> {
  if (purchaseType === "coin_pack" && !findCoinPack(amount, currency)) {
    throw new UnknownCoinPackError(amount, currency);
  }

  // A World's joining price always comes from the World itself, never from
  // the app (the app used to send a fixed ₹99 for every paid World).
  if (purchaseType === "world_subscription") {
    const w = await pool.query<{ is_paid: boolean; price_paise: number | null }>(
      `SELECT is_paid, price_paise FROM worlds WHERE world_id = $1`,
      [referenceId ?? ""],
    );
    const row = w.rows[0];
    if (!row || !row.is_paid || !row.price_paise || row.price_paise <= 0) {
      throw new WorldNotForSaleError(referenceId ?? "");
    }
    amount = row.price_paise;
    currency = "INR";

    // WLD-B38: someone who already paid (and left, or never finished
    // joining) is never charged a second time.
    const paid = await pool.query(
      `SELECT 1 FROM payment_orders
       WHERE user_id = $1 AND purchase_type = 'world_subscription' AND reference_id = $2 AND status = 'paid'
       LIMIT 1`,
      [userId, referenceId ?? ""],
    );
    if ((paid.rowCount ?? 0) > 0) {
      throw new AlreadyPaidError(referenceId ?? "");
    }
  }

  // PRO-B02: an ad campaign's price always comes from the campaign itself,
  // and only its own creator can pay for it while it waits for payment.
  if (purchaseType === "ad_campaign") {
    const c = await pool.query<{ total_paise: number }>(
      `SELECT total_paise FROM ad_campaigns
       WHERE id::text = $1 AND creator_user_id = $2 AND status = 'pending_payment'`,
      [referenceId ?? "", userId],
    );
    const row = c.rows[0];
    if (!row || !row.total_paise || row.total_paise <= 0) {
      throw new AdCampaignNotPayableError(referenceId ?? "");
    }
    amount = row.total_paise;
    currency = "INR";
  }

  // Jyotish Mitra round 19: the pass price always comes from the server's
  // setting, and someone who has the pass is never charged again.
  if (purchaseType === PASS_PURCHASE_TYPE) {
    if (await hasPass(userId)) throw new AlreadyPaidError(PASS_REFERENCE);
    amount = config.jyotish.passPricePaise;
    currency = "INR";
    referenceId = PASS_REFERENCE;
  }

  const receipt = `receipt_${randomUUID()}`;
  const razorpayOrder = await createRazorpayOrder({ amount, currency, receipt });

  await pool.query(
    `INSERT INTO payment_orders (order_id, user_id, purchase_type, amount, currency, status, reference_id)
     VALUES ($1, $2, $3, $4, $5, 'created', $6)`,
    [razorpayOrder.id, userId, purchaseType, amount, currency, referenceId ?? null],
  );

  logAudit(
    "payment_order_created",
    { actorUserId: userId, orderId: razorpayOrder.id, purchaseType, amount, currency, referenceId: referenceId ?? null },
    true,
  );

  return { orderId: razorpayOrder.id, amount, currency, purchaseType, referenceId: referenceId ?? null, status: "created" };
}

export type VerifyOutcome =
  | { outcome: "success"; amount: number; currency: string; purchaseType: string }
  | { outcome: "order_not_found" }
  | { outcome: "already_verified" }
  /** Medium round 10 (COI-B07): the same payment sent again after it was already marked paid. */
  | { outcome: "already_paid_same_payment"; amount: number; currency: string; purchaseType: string }
  | { outcome: "invalid_signature" };

interface OrderRow {
  id: number;
  amount: number;
  currency: string;
  purchase_type: string;
  status: string;
  razorpay_payment_id?: string | null;
}

/**
 * Verifies a Razorpay payment against a specific, previously-persisted
 * order and — only on success — marks it paid. Three independent defenses,
 * all enforced here (never just hoped for from client behavior):
 *
 *  1. `WHERE order_id = $1 AND user_id = $2` — an order_id with no
 *     matching row (a client-fabricated id that was never created via
 *     createOrder above, OR a real order_id that belongs to a DIFFERENT
 *     user) is rejected as "order_not_found". These two cases are
 *     deliberately never distinguished by this function's return value —
 *     see paymentsRegistry.ts, which maps both to the identical response —
 *     so this endpoint can't be used to enumerate other users' real order
 *     ids either.
 *  2. `SELECT ... FOR UPDATE` + `status !== 'created'` — idempotency: a
 *     replay of an already-verified order is rejected outright, and the
 *     row lock serializes concurrent verify attempts for the SAME order so
 *     two racing requests can't both observe status = 'created' and both
 *     mark it paid.
 *  3. `verifyPaymentSignature` — the actual HMAC-SHA256 check, computed
 *     server-side from config.razorpay.keySecret (never trusted from the
 *     client). A failed check does NOT mutate the row — status stays
 *     'created' — so a single bad attempt (e.g. a transient client bug)
 *     doesn't permanently block a legitimate retry with the correct
 *     signature.
 */
export async function verifyAndMarkPaid(
  userId: string,
  orderId: string,
  paymentId: string,
  signature: string,
): Promise<VerifyOutcome> {
  const client = await pool.connect();
  try {
    await client.query("BEGIN");
    const result = await client.query<OrderRow>(
      "SELECT id, amount, currency, purchase_type, status, razorpay_payment_id FROM payment_orders WHERE order_id = $1 AND user_id = $2 FOR UPDATE",
      [orderId, userId],
    );

    if (result.rows.length === 0) {
      await client.query("ROLLBACK");
      return { outcome: "order_not_found" };
    }

    const order = result.rows[0];
    if (order.status !== "created") {
      await client.query("ROLLBACK");
      // Medium round 10 (COI-B07): the app retrying the same successful
      // payment (after a crash or a lost reply) gets the purchase finished
      // again instead of a 409 that reads as "payment failed".
      if (order.status === "paid" && order.razorpay_payment_id === paymentId && verifyPaymentSignature(orderId, paymentId, signature)) {
        return { outcome: "already_paid_same_payment", amount: order.amount, currency: order.currency, purchaseType: order.purchase_type };
      }
      return { outcome: "already_verified" };
    }

    if (!verifyPaymentSignature(orderId, paymentId, signature)) {
      await client.query("ROLLBACK");
      return { outcome: "invalid_signature" };
    }

    await client.query(
      "UPDATE payment_orders SET status = 'paid', razorpay_payment_id = $1, verified_at = now() WHERE id = $2",
      [paymentId, order.id],
    );
    await client.query("COMMIT");

    logAudit(
      "payment_verified",
      {
        actorUserId: userId,
        orderId,
        paymentId,
        amount: order.amount,
        currency: order.currency,
        purchaseType: order.purchase_type,
      },
      true,
    );

    return { outcome: "success", amount: order.amount, currency: order.currency, purchaseType: order.purchase_type };
  } catch (err) {
    await client.query("ROLLBACK");
    throw err;
  } finally {
    client.release();
  }
}
