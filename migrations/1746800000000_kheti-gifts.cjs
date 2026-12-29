/* eslint-disable camelcase */

/**
 * Kheti Duniya round 11: gifts between friends' farms. A friend (someone you
 * follow who follows you back) can leave seed or help water your plot, once a
 * day of each kind; you collect them the next time you open your world.
 */
exports.up = (pgm) => {
  pgm.createTable("kheti_gifts", {
    id: "bigserial primary key",
    from_user: { type: "text", notNull: true },
    to_user: { type: "text", notNull: true },
    kind: { type: "text", notNull: true, check: "kind IN ('seeds', 'water')" },
    crop: { type: "text" },
    day: { type: "date", notNull: true },
    created_at: { type: "timestamptz", notNull: true, default: pgm.func("now()") },
    claimed_at: { type: "timestamptz" },
  });
  pgm.addConstraint("kheti_gifts", "kheti_gifts_once_a_day", { unique: ["from_user", "to_user", "day", "kind"] });
  pgm.addConstraint("kheti_gifts", "kheti_gifts_not_self", { check: "from_user <> to_user" });
  pgm.createIndex("kheti_gifts", "to_user", { where: "claimed_at IS NULL", name: "kheti_gifts_unclaimed_idx" });
};

exports.down = (pgm) => {
  pgm.dropTable("kheti_gifts");
};
