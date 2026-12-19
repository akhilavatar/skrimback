/* eslint-disable camelcase */
// Jyotish Mitra round 19: the lifetime pass.
// The pass was taken out of Jyotish Mitra again (everything is free). This
// file stays because databases that already ran it expect to find it; the
// table is unused and can be dropped by a later migration if wanted.
// One row per person who has the pass. It comes from a Razorpay payment, a
// coin payment, or an admin gift (order_id says which). An admin can take it
// away (revoked_at), for example after refunding the money in Razorpay.
exports.shorthands = undefined;

exports.up = (pgm) => {
  pgm.createTable("jyotish_passes", {
    user_id: { type: "text", primaryKey: true },
    kind: { type: "text", notNull: true, default: "lifetime" },
    source: { type: "text", notNull: true }, // 'razorpay' | 'coins' | 'admin'
    order_id: { type: "text" },
    amount_paise: { type: "integer" },
    coins: { type: "integer" },
    granted_by: { type: "text" },
    granted_at: { type: "timestamptz", notNull: true, default: pgm.func("now()") },
    revoked_at: { type: "timestamptz" },
    revoked_by: { type: "text" },
    revoke_reason: { type: "text" },
  });
  pgm.addConstraint("jyotish_passes", "jyotish_passes_source_check", "CHECK (source IN ('razorpay','coins','admin'))");
  pgm.createIndex("jyotish_passes", ["granted_at"]);
};

exports.down = (pgm) => {
  pgm.dropTable("jyotish_passes");
};
