/* eslint-disable camelcase */

/**
 * Coin Wallet backend — real, server-persisted Skrim Coins balance/ledger.
 *
 * Root cause (confirmed live before this task): buying a coin pack already
 * runs a REAL Razorpay charge (purchaseType: "coin_pack", the existing
 * src/paymentsRegistry.ts POST /payments/create-order + /payments/verify
 * flow) — but the resulting coin balance was only ever persisted
 * client-side (main-app's src/lib/coinsWallet.ts calls GET/POST
 * `/skrimchat-coins/*`, all of which 404 today and silently fall back to
 * localStorage). Real money was being charged for a balance that only
 * exists on one device and would vanish on reinstall/new device — a real
 * financial-integrity bug, fixed by this migration + src/coinsRegistry.ts +
 * src/services/coinsService.ts + the crediting hook added to
 * src/paymentsRegistry.ts's POST /payments/verify handler.
 *
 * `coin_balances` — one row per user, lazily created on first credit/debit
 * (no row yet == an implicit zero balance, same "zeroed default" posture
 * GET /skrimchat-coins/balance returns for a user with no row — see
 * coinsService.ts's getBalance). `user_id` has no FK — same
 * no-local-users-table-guarantee convention as every other user-keyed
 * column in this repo (e.g. calendar_events.owner_user_id). `balance` can
 * never go negative (CHECK), enforced by a single atomic
 * `UPDATE ... WHERE balance >= $amount` in debitCoins — never a
 * read-then-write, which would be able to race under concurrent spends and
 * momentarily observe a stale balance. `total_earned`/`total_spent` are
 * running lifetime totals (never decremented), matching the
 * CoinWalletScreen.tsx UI's own "X earned / Y spent" summary, which is
 * computed from the FULL transaction log client-side today but is provided
 * here as real, persisted, race-safe running counters instead.
 *
 * `coin_transactions` — an append-only ledger, one row per credit/debit.
 * `amount` is SIGNED (positive for a credit, negative for a debit) — the
 * DB-natural representation for "sum this column to get the balance
 * delta" — even though the real client's own CoinsLogEntry shape
 * (main-app's src/lib/coinsWallet.ts) represents direction via a separate
 * `type: "earn"|"spend"` field with an always-positive `amount`; the
 * signed-integer-in, direction-field-out mapping happens at the read layer
 * (coinsService.ts's listTransactions), not in this table, since a signed
 * ledger is the correct storage shape and the client-facing shape is a
 * presentation concern layered on top (same "store the real shape, map to
 * what the client expects at the API boundary" precedent as
 * worldPostsService.ts's combineEventDateTime/splitEventDateTime split).
 * `reason` is free text (e.g. "purchased_10k_pack",
 * "spent_on_promote_campaign") — no fixed enum, matching this repo's own
 * `purchase_type`/`category` convention for open, human-readable
 * classification strings that don't need a migration to extend.
 *
 * `related_payment_id` is a REAL foreign key to `payment_orders.order_id`
 * (migration 1732300000000) — unlike the no-FK convention used for
 * user-keyed columns (no local `users` table guarantee), `payment_orders`
 * IS a table this same repo owns, so a real FK is both possible and
 * correct here: it's how a coin_transactions row created by an
 * automatic coin-pack credit (src/paymentsRegistry.ts's POST
 * /payments/verify) is traceable back to the exact Razorpay order that
 * paid for it, without inventing a second payments table. Nullable and
 * `ON DELETE SET NULL` — most transactions (e.g. spends, or a future
 * "earned by playing a game" credit) have no associated payment at all.
 *
 * @param {import('node-pg-migrate').MigrationBuilder} pgm
 */
exports.up = (pgm) => {
  pgm.createTable("coin_balances", {
    user_id: { type: "text", primaryKey: true },
    balance: { type: "bigint", notNull: true, default: 0 },
    total_earned: { type: "bigint", notNull: true, default: 0 },
    total_spent: { type: "bigint", notNull: true, default: 0 },
    updated_at: { type: "timestamptz", notNull: true, default: pgm.func("now()") },
  });
  pgm.addConstraint("coin_balances", "coin_balances_balance_nonnegative_check", {
    check: "balance >= 0",
  });

  pgm.createTable("coin_transactions", {
    id: { type: "uuid", primaryKey: true, default: pgm.func("gen_random_uuid()") },
    user_id: { type: "text", notNull: true },
    amount: { type: "bigint", notNull: true },
    reason: { type: "text", notNull: true },
    related_payment_id: {
      type: "text",
      references: "payment_orders(order_id)",
      onDelete: "SET NULL",
    },
    created_at: { type: "timestamptz", notNull: true, default: pgm.func("now()") },
  });
  pgm.addConstraint("coin_transactions", "coin_transactions_amount_nonzero_check", {
    check: "amount <> 0",
  });

  // Powers listTransactions' "this user's history, most recent first" query
  // (src/services/coinsService.ts) — the sole read pattern this table needs
  // to serve.
  pgm.createIndex("coin_transactions", ["user_id", "created_at"], {
    name: "coin_transactions_user_created_idx",
  });
};

exports.down = (pgm) => {
  pgm.dropTable("coin_transactions");
  pgm.dropTable("coin_balances");
};
