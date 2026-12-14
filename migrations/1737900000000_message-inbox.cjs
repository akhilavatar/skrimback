/* eslint-disable camelcase */

/**
 * Offline delivery (Part 3): an encrypted inbox. Each row is ONE already-
 * encrypted copy of a chat message for ONE device, kept until that device
 * confirms it got it (or it expires). The server cannot read `frame` — it is
 * the same opaque payload it would have relayed live.
 */
exports.up = (pgm) => {
  pgm.createTable("message_inbox", {
    id: "bigserial primary key",
    recipient_user_id: { type: "text", notNull: true },
    recipient_device_id: { type: "text", notNull: true, references: "devices(device_id)", onDelete: "CASCADE" },
    room_id: { type: "text", notNull: true },
    sender_user_id: { type: "text", notNull: true },
    frame: { type: "jsonb", notNull: true },
    created_at: { type: "timestamptz", notNull: true, default: pgm.func("now()") },
    expires_at: { type: "timestamptz", notNull: true },
  });
  pgm.createIndex("message_inbox", ["recipient_device_id", "room_id", "id"]);
  pgm.createIndex("message_inbox", ["expires_at"]);
};

exports.down = (pgm) => {
  pgm.dropTable("message_inbox");
};
