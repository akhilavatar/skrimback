/* eslint-disable camelcase */

/**
 * Phase 8 part 2: account-recovery backup codes.
 *
 * `backup_codes` — one row per single-use recovery code. `user_id` is the
 * Cognito `sub` (same convention as `devices`/`prekey_bundles`/
 * `key_rotation_history` from the E1 migration). Only a scrypt hash + its
 * salt are ever stored — the plaintext code is generated, hashed, and
 * returned to the caller ONCE (see src/services/backupCodeService.ts's
 * `generateBackupCodes`), never persisted. `used_at` is NULL until the code
 * is redeemed, at which point it's set once and never cleared — single-use,
 * enforced at the query level (WHERE used_at IS NULL), not just by
 * convention. No FK to `devices`: a backup code is an account-level
 * recovery mechanism, not tied to any one device.
 *
 * `backup_code_audit_logs` — append-only, mirrors `device_audit_logs`'s
 * shape (no key material, ever) but keyed on `user_id` alone (no
 * `device_id` — doesn't apply here). Records every generate/redeem
 * attempt, success or failure, for abuse investigation — this is the
 * first unauthenticated, user-input-accepting route in this repo besides
 * /health (see src/backupCodeRegistry.ts), so having a durable trail of
 * every redeem attempt matters more here than for most routes.
 *
 * @param {import('node-pg-migrate').MigrationBuilder} pgm
 */
exports.up = (pgm) => {
  pgm.createTable("backup_codes", {
    id: "id",
    user_id: { type: "text", notNull: true },
    code_hash: { type: "text", notNull: true },
    code_salt: { type: "text", notNull: true },
    created_at: { type: "timestamptz", notNull: true, default: pgm.func("now()") },
    used_at: { type: "timestamptz" },
  });
  pgm.createIndex("backup_codes", "user_id");
  pgm.createIndex("backup_codes", ["user_id", "used_at"]);

  pgm.createTable("backup_code_audit_logs", {
    id: "id",
    user_id: { type: "text", notNull: true },
    action: { type: "text", notNull: true },
    created_at: { type: "timestamptz", notNull: true, default: pgm.func("now()") },
    metadata: { type: "jsonb", notNull: true, default: pgm.func("'{}'::jsonb") },
  });
  pgm.createIndex("backup_code_audit_logs", "user_id");
  pgm.createIndex("backup_code_audit_logs", "created_at");
};

exports.down = (pgm) => {
  pgm.dropTable("backup_code_audit_logs");
  pgm.dropTable("backup_codes");
};
