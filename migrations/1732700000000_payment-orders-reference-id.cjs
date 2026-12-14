/* eslint-disable camelcase */

/**
 * Fix: Phase 14 payment-enforcement gap (found during Phase 16 voice-room
 * scoping, 2026-07-16) — worldsService.ts's joinWorld/requestJoinWorld/
 * approveJoinRequest granted a `world_members` row for ANY world
 * regardless of `worlds.is_paid`; main-app's PaymentModal was a UI
 * courtesy only, never enforced server-side. `payment_orders`
 * (migration 1732300000000) had no way to link a specific order to a
 * specific target (e.g. which world it paid for), so there was nothing
 * for a membership-granting check to even query.
 *
 * `reference_id` is a generic, nullable, purchase-type-scoped target
 * identifier — kept generic (not `world_id` with an FK) to match
 * `purchase_type`'s own deliberately-open-string design (see that
 * column's doc comment in 1732300000000): a future purchase type can
 * reuse this same column for its own target entity without a further
 * migration. For `purchase_type = 'world_subscription'`, it holds the
 * target `worlds.world_id` — see worldsService.ts's hasValidWorldPayment,
 * the sole reader of this column for that purchase type.
 *
 * @param {import('node-pg-migrate').MigrationBuilder} pgm
 */
exports.up = (pgm) => {
  pgm.addColumn("payment_orders", {
    reference_id: { type: "text" },
  });

  // Powers hasValidWorldPayment's exact query shape (user_id + purchase_type
  // + reference_id + status='paid') — the payment-enforcement check that
  // now runs on every world-membership-granting path.
  pgm.createIndex("payment_orders", ["user_id", "purchase_type", "reference_id", "status"], {
    name: "payment_orders_user_purchase_reference_status_idx",
  });
};

exports.down = (pgm) => {
  pgm.dropIndex("payment_orders", ["user_id", "purchase_type", "reference_id", "status"], {
    name: "payment_orders_user_purchase_reference_status_idx",
  });
  pgm.dropColumn("payment_orders", "reference_id");
};
