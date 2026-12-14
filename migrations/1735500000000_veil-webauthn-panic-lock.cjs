/* eslint-disable camelcase */

/**
 * Feature: real WebAuthn biometric unlock for Veil + real Panic Lock
 * settings.
 *
 * Root cause: Veil's "biometric unlock" was a fake animation that always
 * auto-succeeded after ~500ms with no real check (the code's own comments
 * already flagged this as unstarted Phase 8/Passkeys work) — confirmed by
 * grep before this migration: zero webauthn_credentials/biometric-
 * verification code existed anywhere in this repo. Panic Lock was a
 * hardcoded always-on checkmark with no real trigger mechanism and no
 * persisted per-user setting. This migration adds the real backing tables
 * for both — see src/veilWebauthnRegistry.ts and
 * src/veilPanicLockRegistry.ts for the full design built on top of them.
 *
 * `webauthn_credentials` — one row per REGISTERED authenticator, not a
 * 1:1-with-user table (a user may register more than one device, e.g.
 * phone + laptop Windows Hello — see device_label). No FK on user_id —
 * same no-local-users-table-guarantee convention as every other
 * user-keyed column in this repo (conversation_members, follows,
 * room_members, veil_invites, etc.). `credential_id` (the WebAuthn
 * credential ID, base64url-encoded) is globally UNIQUE — a real WebAuthn
 * invariant the authenticator itself guarantees — and is the natural
 * lookup key at authentication time, before the caller's own userId is
 * even known from a bare assertion response alone (see
 * veilWebauthnService.ts's findCredentialForAuthentication). `public_key`
 * is stored as base64 (the raw COSE public key bytes
 * @simplewebauthn/server's verifyRegistrationResponse returns) — never a
 * secret: it's the public half of the keypair, the authenticator alone
 * ever holds the private key, which never leaves the device. `counter`
 * (bigint — WebAuthn signature counters are a 32-bit unsigned value on the
 * wire; bigint gives headroom with no realistic overflow risk) is the
 * REPLAY-PROTECTION signal @simplewebauthn/server's
 * verifyAuthenticationResponse checks against on every authentication
 * attempt (rejecting a presented counter that hasn't strictly advanced)
 * and returns an updated value for on success — see that function's own
 * doc comment ("Should be kept in a DB for later reference to help prevent
 * replay attacks").
 *
 * `veil_security_settings` — a strict 1:1 per-user settings extension
 * (user_id PRIMARY KEY, same convention as notification_preferences/
 * world_wiki_pages — no separate synthetic id column, since this table has
 * no identity of its own beyond "a user's Veil security settings"), holding
 * Panic Lock's two fields. `panic_lock_gesture` is an OPAQUE, client-chosen
 * identifier string (e.g. a key-combination name) — this server never
 * interprets it; the actual panic TRIGGER (keyboard shortcut, shake
 * gesture, etc.) is entirely a client-side detection concern, per this
 * feature's own explicit framing (see veilPanicLockRegistry.ts's module
 * doc comment). This table deliberately does NOT hold any session-level
 * "is Veil currently unlocked right now" state — that's ephemeral,
 * short-lived Redis state (src/redis/veilWebauthn.ts), not a durable
 * Postgres row, matching this repo's established "ephemeral room/session
 * sub-state lives in Redis, not Postgres" convention (QR pairing, polls,
 * presence) — see that file's module doc comment for why, and for the
 * confirmation that no such session-unlock state existed anywhere in this
 * repo before this feature (PIN-gate/clock-mode were previously confirmed
 * pure main-app client-side concerns with no server involvement at all).
 *
 * @param {import('node-pg-migrate').MigrationBuilder} pgm
 */
exports.up = (pgm) => {
  pgm.createTable("webauthn_credentials", {
    id: { type: "uuid", primaryKey: true, default: pgm.func("gen_random_uuid()") },
    user_id: { type: "text", notNull: true },
    credential_id: { type: "text", notNull: true },
    public_key: { type: "text", notNull: true },
    counter: { type: "bigint", notNull: true, default: 0 },
    device_label: { type: "text" },
    created_at: { type: "timestamptz", notNull: true, default: pgm.func("now()") },
    last_used_at: { type: "timestamptz" },
  });
  pgm.addConstraint("webauthn_credentials", "webauthn_credentials_credential_id_unique", {
    unique: ["credential_id"],
  });
  pgm.createIndex("webauthn_credentials", "user_id");

  pgm.createTable("veil_security_settings", {
    user_id: { type: "text", primaryKey: true },
    panic_lock_enabled: { type: "boolean", notNull: true, default: false },
    panic_lock_gesture: { type: "text" },
    created_at: { type: "timestamptz", notNull: true, default: pgm.func("now()") },
    updated_at: { type: "timestamptz", notNull: true, default: pgm.func("now()") },
  });
};

exports.down = (pgm) => {
  pgm.dropTable("veil_security_settings");
  pgm.dropTable("webauthn_credentials");
};
