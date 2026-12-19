// -----------------------------------------------------------------------------
// src/services/coinsService.ts
//
// Coin Wallet backend. Root cause (confirmed before this task): buying a
// coin pack already runs a REAL Razorpay charge (purchaseType: "coin_pack",
// the existing src/paymentsRegistry.ts flow) but the resulting balance was
// only ever persisted client-side (main-app's src/lib/coinsWallet.ts calls
// GET/POST `/skrimchat-coins/*`, all 404 today, silent localStorage
// fallback) — real money charged for a balance that vanishes on
// reinstall/new device. This file owns the real, atomic ledger those
// routes (src/coinsRegistry.ts) and the payments-verify crediting hook
// (src/paymentsRegistry.ts) both read/write.
//
// Every balance mutation goes through creditCoins/debitCoins below, NEVER
// a read-then-write from a caller — both are single, atomic SQL statements
// (an UPSERT for credit, a guarded UPDATE for debit) precisely so two
// concurrent mutations for the same user can't race and produce a wrong
// balance, the same "atomic, not read-then-write" discipline this repo
// already applies to poll-vote counting (server.ts's CAST_VOTE_SCRIPT) and
// group-chat's last-admin guard.
//
// Follow-up (same day): `POST /skrimchat-coins/{earn,spend}`
// (src/coinsRegistry.ts) now also exist, calling straight into
// creditCoins/debitCoins below — the confirmed gap this file's Coin
// Wallet root-cause fix originally flagged as out of scope. `spend`'s
// insufficient-balance case is deliberately reported as a normal `200
// {success: false}`, not a 4xx — main-app's real client (coinsWallet.ts's
// spendCoins) falls back to a LOCAL spend on any non-2xx response, which
// would reintroduce the exact balance-divergence bug this whole file
// exists to close. See src/coinsRegistry.ts's module doc comment for the
// full route-level design.
// -----------------------------------------------------------------------------

import { pool } from "../db/pool.js";
import type { PoolClient } from "pg";
import { config } from "../config.js";
import type { CoinPackDefinition } from "../config.js";
import { logAudit } from "../logger.js";
import { coinsLedgerTotal } from "../metrics/definitions.js";

export interface CoinBalance {
  balance: number;
  totalEarned: number;
  totalSpent: number;
}

interface CoinBalanceDbRow {
  balance: string; // bigint comes back as a string from `pg`
  total_earned: string;
  total_spent: string;
}

const ZERO_BALANCE: CoinBalance = { balance: 0, totalEarned: 0, totalSpent: 0 };

function mapBalanceRow(row: CoinBalanceDbRow): CoinBalance {
  return {
    balance: Number(row.balance),
    totalEarned: Number(row.total_earned),
    totalSpent: Number(row.total_spent),
  };
}

/** Thrown by debitCoins when a debit would take the balance negative (including a user with no coin_balances row at all — an implicit zero balance). */
export class InsufficientCoinsError extends Error {
  constructor(
    public readonly userId: string,
    public readonly requestedAmount: number,
  ) {
    super(`Insufficient coin balance for user '${userId}' to debit ${requestedAmount}`);
    this.name = "InsufficientCoinsError";
  }
}

/** Thrown by createOrder (src/services/paymentsService.ts, via findCoinPack below) when a coin_pack order's amount/currency doesn't match any known catalog entry — see CoinPackDefinition's doc comment in config.ts for why amount is the only trustworthy matching key. */
export class UnknownCoinPackError extends Error {
  constructor(
    public readonly amount: number,
    public readonly currency: string,
  ) {
    super(`No known coin pack matches amount=${amount} currency=${currency}`);
    this.name = "UnknownCoinPackError";
  }
}

/** The server-side coin-pack catalog (config.coinPacks — env-overridable, see config.ts). Exported for paymentsService.ts's createOrder to reject an unrecognized coin_pack amount BEFORE a Razorpay order is ever created. */
export function findCoinPack(amountPaise: number, currency: string): CoinPackDefinition | undefined {
  return config.coinPacks.find((pack) => pack.amountPaise === amountPaise && pack.currency === currency);
}

// -----------------------------------------------------------------------------
// Read — GET /skrimchat-coins/balance
// -----------------------------------------------------------------------------

/** A user with no coin_balances row yet (never credited or debited) is a normal, common state — a first-time user — reported as a zeroed balance, not a 404 (same "absence is a valid empty state" posture as calendarService.ts's listEvents returning [] rather than erroring). */
export async function getBalance(userId: string): Promise<CoinBalance> {
  const result = await pool.query<CoinBalanceDbRow>(
    `SELECT balance, total_earned, total_spent FROM coin_balances WHERE user_id = $1`,
    [userId],
  );
  const row = result.rows[0];
  return row ? mapBalanceRow(row) : ZERO_BALANCE;
}

// -----------------------------------------------------------------------------
// Read — GET /skrimchat-coins/transactions
// -----------------------------------------------------------------------------

const DEFAULT_TRANSACTIONS_LIMIT = 50;
const MAX_TRANSACTIONS_LIMIT = 200;

/**
 * The shape main-app's real client (src/lib/coinsWallet.ts's
 * `getCoinsLog`) actually expects — confirmed by reading that file before
 * choosing this: `getCoinsLog()` does `return await
 * apiClient.get<CoinsLogEntry[]>('/skrimchat-coins/transactions')`
 * directly, with NO `.transactions`/`.data` unwrapping — so
 * src/coinsRegistry.ts's route must return this array AS the raw response
 * body, not wrapped in `{success, transactions}` the way most routes in
 * this repo are (same confirmed real-client deviation
 * src/savedItemsRegistry.ts already documents for its own response shape).
 * `type`/always-positive `amount` (not this table's own signed bigint) and
 * epoch-millisecond `timestamp` are all real fields CoinWalletScreen.tsx
 * reads directly off each entry.
 */
export interface CoinTransactionEntry {
  id: string;
  type: "earn" | "spend";
  amount: number;
  reason: string;
  timestamp: number;
}

interface CoinTransactionDbRow {
  id: string;
  amount: string; // bigint as string
  reason: string;
  created_at: string;
}

function mapTransactionRow(row: CoinTransactionDbRow): CoinTransactionEntry {
  const amount = Number(row.amount);
  return {
    id: row.id,
    type: amount >= 0 ? "earn" : "spend",
    amount: Math.abs(amount),
    reason: row.reason,
    timestamp: new Date(row.created_at).getTime(),
  };
}

export async function listTransactions(
  userId: string,
  options: { limit?: number; offset?: number } = {},
): Promise<CoinTransactionEntry[]> {
  const limit = Math.min(Math.max(options.limit ?? DEFAULT_TRANSACTIONS_LIMIT, 1), MAX_TRANSACTIONS_LIMIT);
  const offset = Math.max(options.offset ?? 0, 0);

  const result = await pool.query<CoinTransactionDbRow>(
    `SELECT id, amount, reason, created_at FROM coin_transactions
     WHERE user_id = $1
     ORDER BY created_at DESC
     LIMIT $2 OFFSET $3`,
    [userId, limit, offset],
  );
  return result.rows.map(mapTransactionRow);
}

// -----------------------------------------------------------------------------
// Write — creditCoins / debitCoins (internal — no direct route in this
// task; see this file's module doc comment for the confirmed-but-deferred
// POST /skrimchat-coins/{earn,spend} gap).
// -----------------------------------------------------------------------------

/**
 * Credits `amount` coins to `userId` — a single atomic UPSERT
 * (`INSERT ... ON CONFLICT (user_id) DO UPDATE SET balance =
 * coin_balances.balance + EXCLUDED.balance`), never a read-then-write, so
 * concurrent credits for the same user can't race and drop one. Runs
 * inside a transaction with the coin_transactions ledger insert so both
 * commit together or neither does — a crash between the two must never
 * leave a ledger entry with no matching balance change or vice versa.
 */
export async function creditCoins(
  userId: string,
  amount: number,
  reason: string,
  relatedPaymentId?: string,
): Promise<CoinBalance> {
  const client = await pool.connect();
  try {
    await client.query("BEGIN");
    const balance = await creditCoinsTx(client, userId, amount, reason, relatedPaymentId);
    await client.query("COMMIT");
    noteCoinsCredited(userId, amount, reason, relatedPaymentId);
    return balance;
  } catch (err) {
    await client.query("ROLLBACK");
    throw err;
  } finally {
    client.release();
  }
}

/**
 * Medium round 10 (COI-B06, PRO-B12): the credit itself, inside a
 * transaction the caller already opened, so marking something done (a
 * mission claimed, a payment paid) and moving the coins commit together or
 * not at all. The caller commits, then calls noteCoinsCredited.
 */
export async function creditCoinsTx(
  client: PoolClient,
  userId: string,
  amount: number,
  reason: string,
  relatedPaymentId?: string,
): Promise<CoinBalance> {
  if (!Number.isInteger(amount) || amount <= 0) {
    throw new Error(`creditCoins: amount must be a positive integer, got ${amount}`);
  }
  await client.query(
    `INSERT INTO coin_transactions (user_id, amount, reason, related_payment_id)
     VALUES ($1, $2, $3, $4)`,
    [userId, amount, reason, relatedPaymentId ?? null],
  );
  const result = await client.query<CoinBalanceDbRow>(
    `INSERT INTO coin_balances (user_id, balance, total_earned, total_spent, updated_at)
     VALUES ($1, $2, $2, 0, now())
     ON CONFLICT (user_id) DO UPDATE SET
       balance = coin_balances.balance + EXCLUDED.balance,
       total_earned = coin_balances.total_earned + EXCLUDED.total_earned,
       updated_at = now()
     RETURNING balance, total_earned, total_spent`,
    [userId, amount],
  );
  return mapBalanceRow(result.rows[0]);
}

export function noteCoinsCredited(userId: string, amount: number, reason: string, relatedPaymentId?: string): void {
  coinsLedgerTotal.inc({ direction: "credit" });
  logAudit("coins_credited", { actorUserId: userId, amount, reason, relatedPaymentId: relatedPaymentId ?? null }, true);
}

export function noteCoinsDebited(userId: string, amount: number, reason: string): void {
  coinsLedgerTotal.inc({ direction: "debit" });
  logAudit("coins_debited", { actorUserId: userId, amount, reason }, true);
}

/**
 * Medium round 10 (COI-B06): credits a paid order's coins at most once.
 * Safe to call again after a crash or a retried verify: a second call for
 * the same order finds the ledger row and credits nothing.
 */
export async function creditCoinsForOrderOnce(
  userId: string,
  amount: number,
  reason: string,
  orderId: string,
): Promise<{ balance: CoinBalance; alreadyCredited: boolean }> {
  const client = await pool.connect();
  try {
    await client.query("BEGIN");
    await client.query(`SELECT pg_advisory_xact_lock(hashtext($1))`, [`coin-order:${orderId}`]);
    const existing = await client.query(
      `SELECT 1 FROM coin_transactions WHERE related_payment_id = $1 AND user_id = $2 AND amount > 0 LIMIT 1`,
      [orderId, userId],
    );
    if ((existing.rowCount ?? 0) > 0) {
      await client.query("COMMIT");
      return { balance: await getBalance(userId), alreadyCredited: true };
    }
    const balance = await creditCoinsTx(client, userId, amount, reason, orderId);
    await client.query("COMMIT");
    noteCoinsCredited(userId, amount, reason, orderId);
    return { balance, alreadyCredited: false };
  } catch (err) {
    await client.query("ROLLBACK");
    throw err;
  } finally {
    client.release();
  }
}

/**
 * Debits `amount` coins from `userId`. Atomic via a single guarded UPDATE
 * (`WHERE user_id = $1 AND balance >= $2`), never a read-then-check.
 */
export async function debitCoins(userId: string, amount: number, reason: string): Promise<CoinBalance> {
  const client = await pool.connect();
  try {
    await client.query("BEGIN");
    const balance = await debitCoinsTx(client, userId, amount, reason);
    await client.query("COMMIT");
    noteCoinsDebited(userId, amount, reason);
    return balance;
  } catch (err) {
    await client.query("ROLLBACK").catch(() => {});
    throw err;
  } finally {
    client.release();
  }
}

/** Medium round 10 (PRO-B12): the debit inside a caller's transaction. Throws InsufficientCoinsError; the caller rolls back. */
export async function debitCoinsTx(client: PoolClient, userId: string, amount: number, reason: string): Promise<CoinBalance> {
  if (!Number.isInteger(amount) || amount <= 0) {
    throw new Error(`debitCoins: amount must be a positive integer, got ${amount}`);
  }
  const result = await client.query<CoinBalanceDbRow>(
    `UPDATE coin_balances
     SET balance = balance - $2, total_spent = total_spent + $2, updated_at = now()
     WHERE user_id = $1 AND balance >= $2
     RETURNING balance, total_earned, total_spent`,
    [userId, amount],
  );
  if (result.rowCount === 0) throw new InsufficientCoinsError(userId, amount);
  await client.query(
    `INSERT INTO coin_transactions (user_id, amount, reason, related_payment_id)
     VALUES ($1, $2, $3, NULL)`,
    [userId, -amount, reason],
  );
  return mapBalanceRow(result.rows[0]);
}

// -----------------------------------------------------------------------------
// The actual real-money/fake-balance fix — called from
// src/paymentsRegistry.ts's POST /payments/verify handler, only on a
// successful verification whose purchaseType is "coin_pack". See
// findCoinPack above for why `amount`/`currency` (not any client-supplied
// coin count) is the sole basis for how many coins get credited.
// -----------------------------------------------------------------------------

/**
 * Fire-and-verified: only ever called after paymentsService.ts's
 * verifyAndMarkPaid has ALREADY marked the order paid (real Razorpay
 * signature verified, idempotency guaranteed by that function's own
 * `status = 'created'` guard) — so this function itself does not need to
 * re-check idempotency; a replay of an already-verified order never
 * reaches this function a second time (paymentsRegistry.ts only calls it
 * from the `case "success"` branch, which fires at most once per order).
 *
 * Returns `null` (not a throw) when the paid amount doesn't match any
 * known coin pack — this should never happen for a real client (createOrder
 * already rejects an unrecognized coin_pack amount up front, see
 * paymentsService.ts), but if it somehow does, the payment has ALREADY
 * succeeded and the money has already moved; rejecting the verify response
 * at this point would be strictly worse (the user paid and got nothing,
 * with no path to retry — a verify call is not retryable once an order is
 * marked 'paid'). Logged loudly instead so it's investigated, never
 * silently swallowed.
 */
export async function maybeCreditCoinPackPurchase(
  userId: string,
  orderId: string,
  amount: number,
  currency: string,
  purchaseType: string,
): Promise<{ credited: true; coins: number; balance: CoinBalance } | { credited: false }> {
  if (purchaseType !== "coin_pack") return { credited: false };

  const pack = findCoinPack(amount, currency);
  if (!pack) {
    logAudit(
      "coins_credit_unmatched_pack",
      { actorUserId: userId, orderId, amount, currency, purchaseType },
      false,
    );
    return { credited: false };
  }

  const { balance } = await creditCoinsForOrderOnce(userId, pack.coins, `purchased_coin_pack_${pack.coins}`, orderId);
  return { credited: true, coins: pack.coins, balance };
}

// -----------------------------------------------------------------------------
// Pay for a paid World with coins
// -----------------------------------------------------------------------------

/**
 * Coins per paisa at the base rate — taken from the smallest coin pack
 * (the one with no bonus), so paying with coins costs exactly what the
 * coins cost to buy. Default catalog: ₹1 = 10,000 coins → 100 per paisa.
 */
export function coinsPerPaise(): number {
  const packs = [...config.coinPacks].sort((a, b) => a.amountPaise - b.amountPaise);
  const base = packs[0];
  return base ? Math.max(1, Math.round(base.coins / base.amountPaise)) : 100;
}

/** The coin price of something that costs `pricePaise`. */
export function coinPriceForPaise(pricePaise: number): number {
  return Math.max(1, Math.round(pricePaise * coinsPerPaise()));
}

export type CoinPurchaseOutcome =
  | { outcome: "paid"; coinsSpent: number; balance: CoinBalance; orderId: string }
  | { outcome: "already_paid" }
  | { outcome: "insufficient"; needed: number; balance: number };

/**
 * Spends coins and records a PAID order for (purchaseType, referenceId) in
 * ONE transaction — coins are never taken without the order existing, and
 * the order never exists without the coins being taken. The order is the
 * same kind a Razorpay payment produces, so everything that checks "has
 * this person paid?" works unchanged.
 */
export async function purchaseWithCoins(
  userId: string,
  input: { purchaseType: string; referenceId: string; pricePaise: number; /** Jyotish round 19: a set coin price instead of the base rate. */ coins?: number },
): Promise<CoinPurchaseOutcome> {
  const coins = input.coins && input.coins > 0 ? Math.round(input.coins) : coinPriceForPaise(input.pricePaise);
  const client = await pool.connect();
  try {
    await client.query("BEGIN");
    // One purchase per person per item, even if two taps race each other.
    await client.query(`SELECT pg_advisory_xact_lock(hashtext($1))`, [`coinbuy:${userId}:${input.purchaseType}:${input.referenceId}`]);
    const already = await client.query(
      `SELECT 1 FROM payment_orders WHERE user_id = $1 AND purchase_type = $2 AND reference_id = $3 AND status = 'paid' LIMIT 1`,
      [userId, input.purchaseType, input.referenceId],
    );
    if ((already.rowCount ?? 0) > 0) { await client.query("ROLLBACK"); return { outcome: "already_paid" }; }

    const debit = await client.query<CoinBalanceDbRow>(
      `UPDATE coin_balances SET balance = balance - $2, total_spent = total_spent + $2, updated_at = now()
        WHERE user_id = $1 AND balance >= $2
        RETURNING balance, total_earned, total_spent`,
      [userId, coins],
    );
    if (debit.rowCount === 0) {
      await client.query("ROLLBACK");
      const current = await getBalance(userId);
      return { outcome: "insufficient", needed: coins, balance: current.balance };
    }
    const orderId = `coins_${input.purchaseType}_${input.referenceId}_${userId}_${Date.now()}`.slice(0, 200);
    await client.query(
      `INSERT INTO payment_orders (order_id, user_id, purchase_type, amount, currency, status, reference_id, verified_at)
       VALUES ($1, $2, $3, $4, 'INR', 'paid', $5, now())`,
      [orderId, userId, input.purchaseType, input.pricePaise, input.referenceId],
    );
    await client.query(
      `INSERT INTO coin_transactions (user_id, amount, reason, related_payment_id) VALUES ($1, $2, $3, $4)`,
      [userId, -coins, `${input.purchaseType}:${input.referenceId}`, orderId],
    );
    await client.query("COMMIT");
    const row = debit.rows[0];
    logAudit("coins_purchase", { actorUserId: userId, purchaseType: input.purchaseType, referenceId: input.referenceId, coins }, true);
    return {
      outcome: "paid",
      coinsSpent: coins,
      orderId,
      balance: { balance: Number(row.balance), totalEarned: Number(row.total_earned), totalSpent: Number(row.total_spent) } as CoinBalance,
    };
  } catch (e) {
    await client.query("ROLLBACK").catch(() => {});
    throw e;
  } finally {
    client.release();
  }
}
