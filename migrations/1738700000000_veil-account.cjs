/**
 * Veil fixes part 2 — your Veil PIN, decoy PIN and Veil settings follow you
 * to a new phone. PINs are stored only as salted scrypt hashes (never the
 * PIN), checked by the server with a strict attempt limit.
 */
exports.up = (pgm) => {
  pgm.createTable("veil_accounts", {
    user_id: { type: "text", primaryKey: true },
    pin_hash: { type: "text" },
    decoy_hash: { type: "text" },
    settings: { type: "jsonb" },
    settings_updated_at: { type: "timestamptz" },
    updated_at: { type: "timestamptz", notNull: true, default: pgm.func("now()") },
  });
};

exports.down = (pgm) => {
  pgm.dropTable("veil_accounts");
};
