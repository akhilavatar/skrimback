/* eslint-disable camelcase */

/**
 * Offline delivery fix: store each encrypted copy EXACTLY as sent.
 * `jsonb` re-orders object keys, and the Double Ratchet authenticates the
 * header's exact JSON text — so copies read back from a jsonb column failed
 * to decrypt ("operation failed"). `json` keeps the original text.
 */
exports.up = (pgm) => {
  pgm.alterColumn("message_inbox", "frame", { type: "json", using: "frame::json" });
};

exports.down = (pgm) => {
  pgm.alterColumn("message_inbox", "frame", { type: "jsonb", using: "frame::jsonb" });
};
