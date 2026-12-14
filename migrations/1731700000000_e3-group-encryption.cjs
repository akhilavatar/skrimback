/* eslint-disable camelcase */

/**
 * Encryption Phase E3: Group End-to-End Encryption (Signal Sender Keys) —
 * distribution metadata only. This server NEVER sees plaintext key
 * material or plaintext group message content — it stores/relays opaque,
 * already-encrypted blobs (see `sender_key_distributions` below) and
 * tracks epoch/rotation bookkeeping, exactly like the E1 migration's
 * `prekey_bundles` stores opaque key bytes without knowing what they
 * mean cryptographically.
 *
 * New, PARALLEL concept from `rooms`/`room_members` (Phase 6b/3b): this
 * repo's `rooms` are ephemeral WebRTC CALL/signaling rooms (join/leave
 * tied to an active WebSocket connection), not persistent messaging
 * groups. There is no existing "groups"/"communities" table anywhere in
 * this repo's schema to extend — skrimchat-app may have its own
 * community/group concept client-side, in which case `group_id` here is
 * expected to be THE SAME id the app already uses for that group, but
 * this repo has nothing to join against. `group_members.role` reuses
 * `room_members`' role value convention ('host'/'moderator'/'member' —
 * Phase 3b) for consistency, via its OWN check constraint (a separate
 * table, so a separate constraint).
 *
 * @param {import('node-pg-migrate').MigrationBuilder} pgm
 */
exports.up = (pgm) => {
  pgm.createTable("group_sessions", {
    group_id: { type: "text", primaryKey: true },
    created_at: { type: "timestamptz", notNull: true, default: pgm.func("now()") },
    // Nullable: no rekey has happened yet for a brand-new group. Reflects
    // only the MOST RECENT rekey reason — full history lives in
    // group_key_rotation_history below.
    rekey_reason: { type: "text" },
    current_epoch: { type: "integer", notNull: true, default: 0 },
  });

  pgm.createTable("group_members", {
    group_id: {
      type: "text",
      notNull: true,
      references: "group_sessions",
      onDelete: "CASCADE",
    },
    user_id: { type: "text", notNull: true },
    device_id: {
      type: "text",
      notNull: true,
      references: "devices",
      onDelete: "CASCADE",
    },
    joined_at: { type: "timestamptz", notNull: true, default: pgm.func("now()") },
    left_at: { type: "timestamptz" },
    role: { type: "text", notNull: true, default: "member" },
  });
  pgm.addConstraint("group_members", "group_members_pkey", {
    primaryKey: ["group_id", "user_id", "device_id"],
  });
  pgm.addConstraint("group_members", "group_members_role_check", {
    check: "role IN ('host', 'moderator', 'member')",
  });
  pgm.createIndex("group_members", ["group_id", "user_id"]);

  // Stores only CIPHERTEXT (`encrypted_sender_key_blob`) — each blob was
  // already encrypted client-side via the recipient's 1:1 Double Ratchet
  // session (Encryption Phase E2) before it ever reached this server.
  // This table is purely a per-recipient mailbox / relay log; the server
  // has no way to decrypt or interpret its contents.
  pgm.createTable("sender_key_distributions", {
    id: "id",
    group_id: {
      type: "text",
      notNull: true,
      references: "group_sessions",
      onDelete: "CASCADE",
    },
    epoch: { type: "integer", notNull: true },
    sender_user_id: { type: "text", notNull: true },
    sender_device_id: {
      type: "text",
      notNull: true,
      references: "devices",
      onDelete: "CASCADE",
    },
    recipient_user_id: { type: "text", notNull: true },
    recipient_device_id: {
      type: "text",
      notNull: true,
      references: "devices",
      onDelete: "CASCADE",
    },
    encrypted_sender_key_blob: { type: "text", notNull: true },
    distributed_at: { type: "timestamptz", notNull: true, default: pgm.func("now()") },
  });
  // Serves GET /groups/:groupId/sender-keys ("pending distributions
  // addressed to THIS device").
  pgm.createIndex("sender_key_distributions", ["group_id", "recipient_user_id", "recipient_device_id"]);

  // Append-only log, metadata only (no key material) — same philosophy as
  // Phase E1's `key_rotation_history`, but a SEPARATE table rather than a
  // shared one: that table's shape (previous_key_created_at/expires_at)
  // is specific to per-device signed-prekey rotation and doesn't fit a
  // group-wide rekey event (group_id + epoch, no per-device key timing).
  pgm.createTable("group_key_rotation_history", {
    id: "id",
    group_id: {
      type: "text",
      notNull: true,
      references: "group_sessions",
      onDelete: "CASCADE",
    },
    epoch: { type: "integer", notNull: true },
    reason: { type: "text", notNull: true },
    rotated_at: { type: "timestamptz", notNull: true, default: pgm.func("now()") },
  });
  pgm.addConstraint("group_key_rotation_history", "group_key_rotation_history_reason_check", {
    check: "reason IN ('join', 'leave', 'removal', 'manual', 'scheduled', 'compromise')",
  });
  pgm.createIndex("group_key_rotation_history", ["group_id", "epoch"]);
};

exports.down = (pgm) => {
  pgm.dropTable("group_key_rotation_history");
  pgm.dropTable("sender_key_distributions");
  pgm.dropTable("group_members");
  pgm.dropTable("group_sessions");
};
