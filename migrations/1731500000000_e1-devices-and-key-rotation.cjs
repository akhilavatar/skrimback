/* eslint-disable camelcase */

/**
 * Encryption Phase E1: identity & key management infrastructure.
 *
 * Extends the EXISTING `public_keys` / `prekey_bundles` tables (from the
 * initial migration) rather than creating a parallel key-storage system:
 *
 *   - Adds a `devices` table: one row per registered client device, with a
 *     lifecycle status ('active' | 'revoked' | 'deactivated').
 *   - Adds a `device_id` column to `public_keys` and `prekey_bundles`, and
 *     widens their primary key from (user_id) to (user_id, device_id) —
 *     each device has its own identity key + prekey bundle, not one per
 *     user.
 *   - Adds signed-prekey rotation/expiration columns to `prekey_bundles`.
 *   - Adds two APPEND-ONLY log tables: `key_rotation_history` and
 *     `device_audit_logs`. Neither stores any key material — metadata
 *     only (who/what/when).
 *
 * Backward compatibility: every row that existed in `public_keys` /
 * `prekey_bundles` before this migration only had a `user_id`, no device
 * concept. Each such row is assigned a synthetic legacy device id
 * (`'legacy-' || user_id`), and a matching `devices` row is backfilled for
 * it, so existing data keeps working (and the new device_id foreign keys
 * are satisfiable) without any client changes. The application layer
 * (src/keyRegistry.ts) uses this same `legacy-{userId}` convention as the
 * default `device_id` for any request that doesn't specify one, so old
 * clients calling the pre-E1 routes without a device_id keep reading and
 * writing the exact row they always have.
 *
 * @param {import('node-pg-migrate').MigrationBuilder} pgm
 */
exports.up = (pgm) => {
  // ---------------------------------------------------------------------
  // devices
  // ---------------------------------------------------------------------
  pgm.createTable("devices", {
    device_id: { type: "text", primaryKey: true },
    user_id: { type: "text", notNull: true },
    device_name: { type: "text", notNull: true },
    device_type: { type: "text", notNull: true },
    platform: { type: "text", notNull: true },
    registered_at: { type: "timestamptz", notNull: true, default: pgm.func("now()") },
    last_seen_at: { type: "timestamptz", notNull: true, default: pgm.func("now()") },
    status: {
      type: "text",
      notNull: true,
      default: "active",
      check: "status IN ('active', 'revoked', 'deactivated')",
    },
  });
  pgm.createIndex("devices", "user_id");

  // ---------------------------------------------------------------------
  // public_keys: add device_id, backfill, widen primary key
  // ---------------------------------------------------------------------
  pgm.addColumn("public_keys", {
    device_id: { type: "text" },
  });
  pgm.sql(`UPDATE public_keys SET device_id = 'legacy-' || user_id WHERE device_id IS NULL;`);
  pgm.alterColumn("public_keys", "device_id", { notNull: true });

  // ---------------------------------------------------------------------
  // prekey_bundles: add device_id + rotation columns, backfill, widen PK
  // ---------------------------------------------------------------------
  pgm.addColumn("prekey_bundles", {
    device_id: { type: "text" },
    signed_prekey_created_at: { type: "timestamptz" },
    signed_prekey_expires_at: { type: "timestamptz" },
    signed_prekey_grace_period_ends_at: { type: "timestamptz" },
  });
  pgm.sql(`UPDATE prekey_bundles SET device_id = 'legacy-' || user_id WHERE device_id IS NULL;`);
  pgm.alterColumn("prekey_bundles", "device_id", { notNull: true });

  // ---------------------------------------------------------------------
  // Backfill a `devices` row for every legacy (pre-E1) user_id found in
  // either table, so the FK constraints added below are satisfiable
  // without touching existing data.
  // ---------------------------------------------------------------------
  pgm.sql(`
    INSERT INTO devices (device_id, user_id, device_name, device_type, platform, status)
    SELECT DISTINCT 'legacy-' || user_id, user_id, 'Primary device (legacy)', 'unknown', 'unknown', 'active'
    FROM (
      SELECT user_id FROM public_keys
      UNION
      SELECT user_id FROM prekey_bundles
    ) legacy_users
    ON CONFLICT (device_id) DO NOTHING;
  `);

  // ---------------------------------------------------------------------
  // Widen primary keys to (user_id, device_id) and add FKs to devices.
  // ---------------------------------------------------------------------
  pgm.dropConstraint("public_keys", "public_keys_pkey");
  pgm.addConstraint("public_keys", "public_keys_pkey", {
    primaryKey: ["user_id", "device_id"],
  });
  pgm.addConstraint("public_keys", "public_keys_device_id_fkey", {
    foreignKeys: {
      columns: "device_id",
      references: "devices(device_id)",
      onDelete: "CASCADE",
    },
  });

  pgm.dropConstraint("prekey_bundles", "prekey_bundles_pkey");
  pgm.addConstraint("prekey_bundles", "prekey_bundles_pkey", {
    primaryKey: ["user_id", "device_id"],
  });
  pgm.addConstraint("prekey_bundles", "prekey_bundles_device_id_fkey", {
    foreignKeys: {
      columns: "device_id",
      references: "devices(device_id)",
      onDelete: "CASCADE",
    },
  });

  // ---------------------------------------------------------------------
  // key_rotation_history — append-only, metadata only (no key material).
  // No FK to devices: a log entry should survive even if the device row
  // it refers to is later hard-deleted (devices are normally only ever
  // soft-status-changed, never deleted, but logs shouldn't depend on it).
  // ---------------------------------------------------------------------
  pgm.createTable("key_rotation_history", {
    id: "id",
    user_id: { type: "text", notNull: true },
    device_id: { type: "text", notNull: true },
    rotated_at: { type: "timestamptz", notNull: true, default: pgm.func("now()") },
    reason: { type: "text" },
    previous_key_created_at: { type: "timestamptz" },
    previous_key_expires_at: { type: "timestamptz" },
  });
  pgm.createIndex("key_rotation_history", ["user_id", "device_id"]);

  // ---------------------------------------------------------------------
  // device_audit_logs — append-only, metadata only (no key material).
  // ---------------------------------------------------------------------
  pgm.createTable("device_audit_logs", {
    id: "id",
    user_id: { type: "text", notNull: true },
    device_id: { type: "text", notNull: true },
    action: { type: "text", notNull: true },
    actor_user_id: { type: "text" },
    created_at: { type: "timestamptz", notNull: true, default: pgm.func("now()") },
    metadata: { type: "jsonb", notNull: true, default: pgm.func("'{}'::jsonb") },
  });
  pgm.createIndex("device_audit_logs", ["user_id", "device_id"]);
  pgm.createIndex("device_audit_logs", "created_at");
};

exports.down = (pgm) => {
  pgm.dropTable("device_audit_logs");
  pgm.dropTable("key_rotation_history");

  pgm.dropConstraint("prekey_bundles", "prekey_bundles_device_id_fkey");
  pgm.dropConstraint("prekey_bundles", "prekey_bundles_pkey");
  pgm.addConstraint("prekey_bundles", "prekey_bundles_pkey", { primaryKey: ["user_id"] });
  pgm.dropColumn("prekey_bundles", [
    "device_id",
    "signed_prekey_created_at",
    "signed_prekey_expires_at",
    "signed_prekey_grace_period_ends_at",
  ]);

  pgm.dropConstraint("public_keys", "public_keys_device_id_fkey");
  pgm.dropConstraint("public_keys", "public_keys_pkey");
  pgm.addConstraint("public_keys", "public_keys_pkey", { primaryKey: ["user_id"] });
  pgm.dropColumn("public_keys", "device_id");

  pgm.dropTable("devices");
};
