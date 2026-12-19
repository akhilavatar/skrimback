// -----------------------------------------------------------------------------
// Jyotish Mitra round 19 — the lifetime pass (₹9 by default).
//
// One pass only: lifetime, paid once, never renews. It is bought with
// Razorpay (purchase type "jyotish_pass" through the existing
// /payments/create-order and /payments/verify) or with Skrim coins. An admin
// can give it for free or take it away.
//
// Which features need the pass is a setting (JYOTISH_PASS_FEATURES). An
// empty list makes everything free again. Feature names:
//   report              full report, life areas and the PDF
//   match               Kundli matching
//   personal_horoscope  personal day score, good and bad days, daily push
// -----------------------------------------------------------------------------
import type { Response } from "express";
import { pool } from "../../db/pool.js";
import { config } from "../../config.js";
import { logAudit } from "../../logger.js";
import { coinPriceForPaise, purchaseWithCoins } from "../coinsService.js";

export const PASS_PURCHASE_TYPE = "jyotish_pass";
export const PASS_REFERENCE = "lifetime";
export const PASS_FEATURES = ["report", "match", "personal_horoscope"] as const;
export type PassFeature = (typeof PASS_FEATURES)[number];

export interface PassStatus {
  active: boolean;
  grantedAt: string | null;
  source: "razorpay" | "coins" | "admin" | null;
  pricePaise: number;
  priceCoins: number;
  /** Features that need the pass right now. */
  features: string[];
  /** 0 = no refunds. */
  refundDays: number;
}

export function passPriceCoins(): number {
  return config.jyotish.passCoins > 0 ? config.jyotish.passCoins : coinPriceForPaise(config.jyotish.passPricePaise);
}

export function featureNeedsPass(feature: PassFeature): boolean {
  return config.jyotish.passFeatures.includes(feature);
}

export async function hasPass(userId: string): Promise<boolean> {
  const r = await pool.query(`SELECT 1 FROM jyotish_passes WHERE user_id = $1 AND revoked_at IS NULL`, [userId]);
  return (r.rowCount ?? 0) > 0;
}

/** True when the person may use the feature: it's free, or they have the pass. */
export async function canUse(userId: string, feature: PassFeature): Promise<boolean> {
  if (!featureNeedsPass(feature)) return true;
  return hasPass(userId);
}

export async function passStatus(userId: string): Promise<PassStatus> {
  const r = await pool.query<{ source: PassStatus["source"]; granted_at: Date }>(
    `SELECT source, granted_at FROM jyotish_passes WHERE user_id = $1 AND revoked_at IS NULL`,
    [userId],
  );
  const row = r.rows[0];
  return {
    active: !!row,
    grantedAt: row ? row.granted_at.toISOString() : null,
    source: row?.source ?? null,
    pricePaise: config.jyotish.passPricePaise,
    priceCoins: passPriceCoins(),
    features: [...config.jyotish.passFeatures],
    refundDays: config.jyotish.passRefundDays,
  };
}

async function grant(userId: string, source: "razorpay" | "coins" | "admin", extra: { orderId?: string | null; amountPaise?: number | null; coins?: number | null; by?: string | null }): Promise<void> {
  await pool.query(
    `INSERT INTO jyotish_passes (user_id, kind, source, order_id, amount_paise, coins, granted_by, granted_at)
     VALUES ($1, 'lifetime', $2, $3, $4, $5, $6, now())
     ON CONFLICT (user_id) DO UPDATE SET source = EXCLUDED.source, order_id = EXCLUDED.order_id, amount_paise = EXCLUDED.amount_paise,
       coins = EXCLUDED.coins, granted_by = EXCLUDED.granted_by, granted_at = now(), revoked_at = NULL, revoked_by = NULL, revoke_reason = NULL`,
    [userId, source, extra.orderId ?? null, extra.amountPaise ?? null, extra.coins ?? null, extra.by ?? null],
  );
}

/**
 * Called from /payments/verify after the order is marked paid (at most once
 * per order). A no-op for other purchase types. A wrong amount still grants
 * the pass, because the money has already moved; it is logged to look into.
 */
export async function maybeActivatePassPurchase(userId: string, orderId: string, amount: number, purchaseType: string): Promise<{ activated: boolean }> {
  if (purchaseType !== PASS_PURCHASE_TYPE) return { activated: false };
  if (amount !== config.jyotish.passPricePaise) {
    logAudit("jyotish_pass_amount_mismatch", { actorUserId: userId, orderId, amount }, false);
  }
  // A second verify of the same order (a retry) never brings back a pass an
  // admin took away after refunding that order.
  const r = await pool.query(
    `INSERT INTO jyotish_passes (user_id, kind, source, order_id, amount_paise, granted_at)
     VALUES ($1, 'lifetime', 'razorpay', $2, $3, now())
     ON CONFLICT (user_id) DO UPDATE SET source = 'razorpay', order_id = EXCLUDED.order_id, amount_paise = EXCLUDED.amount_paise,
       coins = NULL, granted_by = NULL, granted_at = now(), revoked_at = NULL, revoked_by = NULL, revoke_reason = NULL
     WHERE jyotish_passes.order_id IS DISTINCT FROM EXCLUDED.order_id`,
    [userId, orderId, amount],
  );
  if ((r.rowCount ?? 0) > 0) logAudit("jyotish_pass_bought", { actorUserId: userId, orderId, amount, source: "razorpay" }, true);
  return { activated: (r.rowCount ?? 0) > 0 };
}

export type CoinPassOutcome =
  | { outcome: "paid"; coinsSpent: number; balance: number }
  | { outcome: "already_active" }
  | { outcome: "paid_before" }
  | { outcome: "insufficient"; needed: number; balance: number };

export async function buyPassWithCoins(userId: string): Promise<CoinPassOutcome> {
  if (await hasPass(userId)) return { outcome: "already_active" };
  const r = await purchaseWithCoins(userId, { purchaseType: PASS_PURCHASE_TYPE, referenceId: PASS_REFERENCE, pricePaise: config.jyotish.passPricePaise, coins: passPriceCoins() });
  if (r.outcome === "insufficient") return r;
  // Paid before and later taken away by an admin (usually after a refund).
  if (r.outcome === "already_paid") return { outcome: "paid_before" };
  await grant(userId, "coins", { orderId: r.orderId, amountPaise: config.jyotish.passPricePaise, coins: r.coinsSpent });
  logAudit("jyotish_pass_bought", { actorUserId: userId, orderId: r.orderId, coins: r.coinsSpent, source: "coins" }, true);
  return { outcome: "paid", coinsSpent: r.coinsSpent, balance: r.balance.balance };
}

// ---- admin ----

export interface PassRow {
  userId: string;
  source: string;
  orderId: string | null;
  amountPaise: number | null;
  coins: number | null;
  grantedBy: string | null;
  grantedAt: string;
  revokedAt: string | null;
  revokedBy: string | null;
  revokeReason: string | null;
}

export async function listPasses(limit: number, before: string | null): Promise<{ passes: PassRow[]; active: number; total: number }> {
  const rows = await pool.query<{
    user_id: string; source: string; order_id: string | null; amount_paise: number | null; coins: number | null; granted_by: string | null;
    granted_at: Date; revoked_at: Date | null; revoked_by: string | null; revoke_reason: string | null;
  }>(
    `SELECT user_id, source, order_id, amount_paise, coins, granted_by, granted_at, revoked_at, revoked_by, revoke_reason
       FROM jyotish_passes WHERE ($2::timestamptz IS NULL OR granted_at < $2::timestamptz)
      ORDER BY granted_at DESC LIMIT $1`,
    [limit, before],
  );
  const counts = await pool.query<{ active: string; total: string }>(
    `SELECT count(*) FILTER (WHERE revoked_at IS NULL) AS active, count(*) AS total FROM jyotish_passes`,
  );
  return {
    passes: rows.rows.map((r) => ({
      userId: r.user_id, source: r.source, orderId: r.order_id, amountPaise: r.amount_paise, coins: r.coins, grantedBy: r.granted_by,
      grantedAt: r.granted_at.toISOString(), revokedAt: r.revoked_at?.toISOString() ?? null, revokedBy: r.revoked_by, revokeReason: r.revoke_reason,
    })),
    active: Number(counts.rows[0].active),
    total: Number(counts.rows[0].total),
  };
}

export async function adminGrant(userId: string, by: string): Promise<void> {
  await grant(userId, "admin", { by });
}

/** Takes the pass away. Money is refunded separately, in the Razorpay dashboard. */
export async function adminRevoke(userId: string, by: string, reason: string): Promise<boolean> {
  const r = await pool.query(
    `UPDATE jyotish_passes SET revoked_at = now(), revoked_by = $2, revoke_reason = $3 WHERE user_id = $1 AND revoked_at IS NULL`,
    [userId, by, reason],
  );
  return (r.rowCount ?? 0) > 0;
}

/** The answer for a feature the person can't use yet: 402 with what it costs, so the app can open the pass page. */
export function sendPassRequired(res: Response, feature: PassFeature): void {
  res.status(402).json({
    success: false,
    code: "PASS_REQUIRED",
    feature,
    pricePaise: config.jyotish.passPricePaise,
    priceCoins: passPriceCoins(),
    error: "This is part of the Jyotish Mitra lifetime pass.",
  });
}
