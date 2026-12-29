/* eslint-disable camelcase */

/**
 * Vikram aur Betaal round 6: each player's first answer to a tale's question,
 * so the app can show what share of players agreed with you and with the king.
 * One row per player and tale; answering again doesn't change it.
 */
exports.up = (pgm) => {
  pgm.createTable("betaal_tale_votes", {
    user_id: { type: "text", notNull: true },
    tale_id: { type: "smallint", notNull: true },
    choice: { type: "smallint", notNull: true },
    created_at: { type: "timestamptz", notNull: true, default: pgm.func("now()") },
  });
  pgm.addConstraint("betaal_tale_votes", "betaal_tale_votes_pkey", { primaryKey: ["user_id", "tale_id"] });
  pgm.addConstraint("betaal_tale_votes", "betaal_tale_votes_tale_check", { check: "tale_id BETWEEN 1 AND 100" });
  pgm.addConstraint("betaal_tale_votes", "betaal_tale_votes_choice_check", { check: "choice BETWEEN 0 AND 5" });
  pgm.createIndex("betaal_tale_votes", ["tale_id", "choice"]);
};

exports.down = (pgm) => {
  pgm.dropTable("betaal_tale_votes");
};
