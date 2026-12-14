/* eslint-disable camelcase */

/**
 * Phase 6b initial schema: rooms, room_members, call_invites, public_keys,
 * prekey_bundles.
 *
 * @param {import('node-pg-migrate').MigrationBuilder} pgm
 */
exports.up = (pgm) => {
  pgm.createTable("rooms", {
    room_id: { type: "text", primaryKey: true },
    created_by: { type: "text", notNull: true },
    created_at: { type: "timestamptz", notNull: true, default: pgm.func("now()") },
    room_type: { type: "text", notNull: true },
    metadata: { type: "jsonb", notNull: true, default: pgm.func("'{}'::jsonb") },
  });

  pgm.createTable("room_members", {
    room_id: {
      type: "text",
      notNull: true,
      references: "rooms",
      onDelete: "CASCADE",
    },
    user_id: { type: "text", notNull: true },
    role: { type: "text", notNull: true },
    invited_at: { type: "timestamptz", notNull: true, default: pgm.func("now()") },
    joined_at: { type: "timestamptz", notNull: false },
  });
  pgm.addConstraint("room_members", "room_members_pkey", {
    primaryKey: ["room_id", "user_id"],
  });
  pgm.createIndex("room_members", "user_id");

  pgm.createTable("call_invites", {
    call_id: { type: "text", primaryKey: true },
    room_id: {
      type: "text",
      notNull: true,
      references: "rooms",
      onDelete: "CASCADE",
    },
    inviter_id: { type: "text", notNull: true },
    invitee_id: { type: "text", notNull: true },
    status: { type: "text", notNull: true },
    created_at: { type: "timestamptz", notNull: true, default: pgm.func("now()") },
  });
  pgm.createIndex("call_invites", "room_id");
  pgm.createIndex("call_invites", "invitee_id");

  pgm.createTable("public_keys", {
    user_id: { type: "text", primaryKey: true },
    public_key: { type: "text", notNull: true },
    updated_at: { type: "timestamptz", notNull: true, default: pgm.func("now()") },
  });

  pgm.createTable("prekey_bundles", {
    user_id: { type: "text", primaryKey: true },
    identity_public_key: { type: "text", notNull: true },
    signing_identity_public_key: { type: "text", notNull: true },
    signed_prekey: { type: "text", notNull: true },
    signed_prekey_signature: { type: "text", notNull: true },
    one_time_prekeys: { type: "jsonb", notNull: true, default: pgm.func("'[]'::jsonb") },
    updated_at: { type: "timestamptz", notNull: true, default: pgm.func("now()") },
  });
};

exports.down = (pgm) => {
  pgm.dropTable("prekey_bundles");
  pgm.dropTable("public_keys");
  pgm.dropTable("call_invites");
  pgm.dropTable("room_members");
  pgm.dropTable("rooms");
};
