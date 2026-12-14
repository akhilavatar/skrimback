/* eslint-disable camelcase */

/**
 * Payments: real Razorpay order creation + server-side signature
 * verification (src/paymentsRegistry.ts, src/services/paymentsService.ts,
 * src/services/razorpayClient.ts). Previously no payment backend existed
 * anywhere in this repo (confirmed: zero Razorpay code, no order creation,
 * no signature verification) — main-app pointed /payments/verify at an
 * unverifiable third backend instead.
 *
 * `payment_orders` — one row per order created via POST
 * /payments/create-order. `order_id` is Razorpay's OWN order id
 * (order_XXXX...), not a separately-minted identifier of this repo's own —
 * both create-order and verify operate on the same value, and this is what
 * makes rejecting a client-fabricated order_id possible: POST
 * /payments/verify only ever succeeds for an order_id with a matching row
 * here (see paymentsService.ts's verifyAndMarkPaid). `user_id` is the
 * Cognito `sub` (same convention as every other user-keyed table in this
 * repo). `amount` is in the smallest currency unit (paise for INR) —
 * Razorpay's own API contract; no unit conversion happens anywhere in this
 * table or the code that writes it. `status` starts 'created' and is set
 * to 'paid' exactly once, by a successful POST /payments/verify (the
 * `WHERE status = 'created'` guard, enforced via `SELECT ... FOR UPDATE` in
 * application code, is what makes a replayed verify call on an
 * already-paid order a no-op rather than a double-process). `status`
 * never becomes 'failed' from a bad signature alone (a transient/one-off
 * bad verify attempt must not permanently block a legitimate retry) — see
 * that same doc comment for the full reasoning; 'failed' is reserved for a
 * future explicit cancellation/expiry path, not used by this initial
 * implementation.
 *
 * @param {import('node-pg-migrate').MigrationBuilder} pgm
 */
exports.up = (pgm) => {
  pgm.createTable("payment_orders", {
    id: "id",
    order_id: { type: "text", notNull: true },
    user_id: { type: "text", notNull: true },
    purchase_type: { type: "text", notNull: true },
    amount: { type: "integer", notNull: true },
    currency: { type: "text", notNull: true, default: "INR" },
    status: { type: "text", notNull: true, default: "created" },
    razorpay_payment_id: { type: "text" },
    created_at: { type: "timestamptz", notNull: true, default: pgm.func("now()") },
    verified_at: { type: "timestamptz" },
  });

  pgm.addConstraint("payment_orders", "payment_orders_order_id_unique", { unique: ["order_id"] });
  pgm.addConstraint("payment_orders", "payment_orders_status_check", {
    check: "status IN ('created', 'paid', 'failed')",
  });

  pgm.createIndex("payment_orders", "user_id");
  pgm.createIndex("payment_orders", ["user_id", "status"]);
};

exports.down = (pgm) => {
  pgm.dropTable("payment_orders");
};
