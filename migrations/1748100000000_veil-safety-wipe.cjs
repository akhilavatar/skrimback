/**
 * Connect & Veil round 5 — Veil safety wipe. If you don't open Veil (with
 * your real PIN or passkey) for the number of days you picked, the server
 * clears your Veil: ends your Veil chats, cancels invites, deletes waiting
 * Veil messages and your Veil PIN/settings. veil_wipes remembers when that
 * happened, so each of your phones deletes its own Veil copy next time.
 */
exports.up = (pgm) => {
  pgm.addColumns("veil_accounts", {
    last_opened_at: { type: "timestamptz" },
    wipe_after_days: { type: "integer" },
  });
  pgm.createTable("veil_wipes", {
    user_id: { type: "text", primaryKey: true },
    wiped_at: { type: "timestamptz", notNull: true, default: pgm.func("now()") },
  });
  pgm.createIndex("veil_accounts", ["wipe_after_days"], { where: "wipe_after_days IS NOT NULL", name: "veil_accounts_wipe_idx" });
};

exports.down = (pgm) => {
  pgm.dropIndex("veil_accounts", ["wipe_after_days"], { name: "veil_accounts_wipe_idx" });
  pgm.dropTable("veil_wipes");
  pgm.dropColumns("veil_accounts", ["last_opened_at", "wipe_after_days"]);
};
