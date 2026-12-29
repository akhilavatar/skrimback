/* eslint-disable camelcase */

/**
 * Vikram aur Betaal round 10: the nightly "Betaal is waiting" reminder. Off
 * unless the player turns it on in the game. One row per player: whether it
 * is on, the India hour to send it (default 9 pm), and the last India date it
 * was sent, so it goes out at most once a night.
 */
exports.up = (pgm) => {
  pgm.createTable("betaal_reminders", {
    user_id: { type: "text", primaryKey: true },
    enabled: { type: "boolean", notNull: true, default: false },
    hour: { type: "smallint", notNull: true, default: 21 },
    last_sent_date: { type: "date" },
    updated_at: { type: "timestamptz", notNull: true, default: pgm.func("now()") },
  });
  pgm.addConstraint("betaal_reminders", "betaal_reminders_hour_check", { check: "hour BETWEEN 0 AND 23" });
  pgm.createIndex("betaal_reminders", ["enabled"], { where: "enabled = true", name: "betaal_reminders_on" });
};

exports.down = (pgm) => {
  pgm.dropTable("betaal_reminders");
};
