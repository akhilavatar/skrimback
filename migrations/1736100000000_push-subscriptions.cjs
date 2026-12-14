/* eslint-disable camelcase */

/**
 * Feature: real Web Push (browser push notifications that arrive even when
 * the app/tab is fully closed) — the true background-delivery gap the
 * notifications completeness pass's own module doc comment
 * (src/services/notificationsService.ts) explicitly left open: that pass's
 * live WS push only ever reaches a client with a currently-open WebSocket
 * connection; a user whose app is fully closed got nothing until their
 * next poll. This migration adds the one new table that gap needed — the
 * Web Push protocol (VAPID) itself needs no server-side session/state
 * table beyond "which push endpoints does this user have registered."
 *
 * `push_subscriptions` — one row per REGISTERED browser subscription, not
 * 1:1 with a user (the same user may have several: a phone browser, a
 * laptop browser, etc. — same "one row per registered thing, not one row
 * per user" shape as `webauthn_credentials`, migration
 * 1735500000000_veil-webauthn-panic-lock.cjs). No FK on `user_id` — same
 * no-local-`users`-table-guarantee convention as every other user-keyed
 * column in this repo (conversation_members, follows, room_members,
 * veil_invites, webauthn_credentials, etc.).
 *
 * `endpoint` (the browser-push-service-issued URL a real Web Push message
 * is POSTed to — e.g. Chrome's fcm.googleapis.com or Firefox's
 * updates.push.services.mozilla.com endpoint for this specific
 * subscription) is globally UNIQUE — a real Push API invariant (one
 * subscription = one endpoint) and the natural upsert key: a browser
 * re-subscribing (e.g. after a service-worker update) with the SAME
 * endpoint should update the existing row in place, never create a
 * duplicate one a stale send would keep hitting.
 *
 * `p256dh_key`/`auth_key` are the subscription's own public encryption
 * keys (P-256 ECDH public key + auth secret, both base64url, both
 * PushSubscription.getKey()'s own documented output) — never secret
 * material belonging to THIS server; they're what `web-push`'s
 * `sendNotification` uses to encrypt a payload the browser's push service
 * can't read, only the subscribing browser can decrypt. Stored as plain
 * `text`, same as every other opaque client-supplied credential blob in
 * this repo (e.g. `webauthn_credentials.public_key`).
 *
 * `user_agent` is optional, purely for a future "manage notification
 * devices" settings list (GET /push/subscriptions) to render something
 * more recognizable than a bare endpoint URL — never used for anything
 * functional.
 *
 * `last_used_at` is bumped on every successful real Web Push send (see
 * src/services/webPushService.ts) — not on subscribe/list, so it reflects
 * genuine delivery activity, not merely "the row was touched."
 *
 * @param {import('node-pg-migrate').MigrationBuilder} pgm
 */
exports.up = (pgm) => {
  pgm.createTable("push_subscriptions", {
    id: { type: "uuid", primaryKey: true, default: pgm.func("gen_random_uuid()") },
    user_id: { type: "text", notNull: true },
    endpoint: { type: "text", notNull: true },
    p256dh_key: { type: "text", notNull: true },
    auth_key: { type: "text", notNull: true },
    user_agent: { type: "text" },
    created_at: { type: "timestamptz", notNull: true, default: pgm.func("now()") },
    last_used_at: { type: "timestamptz", notNull: true, default: pgm.func("now()") },
  });
  pgm.addConstraint("push_subscriptions", "push_subscriptions_endpoint_unique", {
    unique: ["endpoint"],
  });
  pgm.createIndex("push_subscriptions", "user_id");
};

exports.down = (pgm) => {
  pgm.dropTable("push_subscriptions");
};
