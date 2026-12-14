/* Timed chat mute (8 hours, 1 week) — muted_until NULL with muted = true means "always". */
exports.up = (pgm) => {
  pgm.addColumn("conversation_members", { muted_until: { type: "timestamptz", notNull: false } });
};
exports.down = (pgm) => {
  pgm.dropColumn("conversation_members", "muted_until");
};
