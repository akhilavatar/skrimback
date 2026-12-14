// -----------------------------------------------------------------------------
// src/redis/qrPairing.ts
//
// Phase 8 part 3: QR login (WhatsApp/Discord-style device pairing). Redis-
// backed pairing state (ephemeral, no Postgres migration — same "ephemeral
// room sub-state lives in Redis" precedent as polls/tasks/presence, not the
// durable rooms/backup_codes tables) plus the cross-instance relay needed to
// push events to Device A's WebSocket connection from whichever instance
// happens to handle Device B's REST calls (src/qrPairingRegistry.ts).
//
// Confirmed design (relay-authorized passkey enrollment, per CLAUDE.md's
// Phase 8 part 3 section): this server NEVER mints or transports a Cognito
// token for Device B. It only:
//   1. Holds short-lived pairing state (who's pairing, what stage).
//   2. Relays two OPAQUE WebAuthn ceremony blobs (creation options, then an
//      attestation response) between Device A and Device B — same "server
//      relays opaque client-generated blobs it never parses" treatment as
//      offer/answer SDP (src/redis/roomState.ts) — this module never
//      inspects their contents beyond a byte-length bound (enforced in
//      src/validators/messageSchemas.ts / src/validators/qrPairingSchemas.ts,
//      not here).
// Device A calls Cognito's StartWebAuthnRegistration/CompleteWebAuthnRegistration
// itself, client-side, using its own access token — exactly like Phase 8
// part 1's passkey enrollment (see src/services/cognitoAdminService.ts's
// module doc comment for why that's already a main-app-only, no-signaling-
// -repo-involvement call, and why the SAME is true here). This module's
// responsibility stops at relaying the two blobs and gating the human-
// approval step in between.
//
// State machine (one row per pairingId, Redis hash `pairing:{pairingId}`):
//
//   pending -> scanned -> approved -> options-ready -> attestation-ready -> completed
//      |          |
//      +----> rejected (Device A explicitly declines, from pending or scanned)
//
//   Any non-terminal state can also end at `expired` (TTL, or Device A
//   disconnecting/superseding — see cancelPairing) or `failed` (Device A's
//   own CompleteWebAuthnRegistration call failed client-side). Terminal
//   states: completed, rejected, expired, failed.
//
// "Why REST, not WS, for Device B": src/ws/authenticateUpgrade.ts verifies a
// JWT BEFORE the WS upgrade completes, with no exceptions anywhere in this
// repo — an unauthenticated device structurally cannot hold a WS connection
// here. Device B has no Cognito session until this whole flow finishes, so
// its side of the pairing is REST-only (src/qrPairingRegistry.ts), the same
// public-unauthenticated-route posture src/backupCodeRegistry.ts already
// established for its redeem route.
//
// Token model: `pairingId` (a UUID) is a non-secret ROUTING key — safe to
// appear in a REST URL path. `pairingToken` (32 random bytes, base64url) is
// the actual SECRET encoded into the QR payload alongside pairingId; every
// Device-B-originated call must present it, checked with `timingSafeEqual`
// (never `===`) — same defense-in-depth-against-timing-side-channels
// posture as backupCodeService.ts's `verifyCode`. Unlike backup codes, this
// token is NOT hashed at rest: it's server-generated (not a low-entropy
// user-chosen secret), lives at most ~150s in an ephemeral Redis key, and is
// read back on nearly every status poll — scrypt here would add pointless
// CPU cost with no real defense-in-depth benefit for a secret this
// short-lived and this high-entropy.
//
// Expiry: QR_PAIRING_TTL_SECONDS (90s) from creation covers the
// pending->scanned->approved window — the part that requires an actual
// human to notice their phone buzzed and tap "approve". Once approved, the
// remaining WebAuthn ceremony (which involves a biometric prompt on Device
// B) gets a further QR_PAIRING_APPROVED_GRACE_SECONDS (60s) grace window —
// still short, still server-enforced (not client-advisory, unlike e.g.
// poll's `endsAt`). A pairing that reaches a terminal state gets its TTL
// shortened to QR_PAIRING_TERMINAL_GRACE_SECONDS so Device B's LAST poll can
// still observe the final state before the key disappears, rather than
// racing a "not found" against the terminal write.
//
// Cross-instance relay: mirrors src/redis/roomState.ts's dual local-delivery
// + Redis-pub/sub-with-origin-echo-skip pattern, scoped to a single target
// connection (Device A's) instead of a room's member set — there's no
// "room" here, just one already-open, already-authenticated WS connection
// that needs an event pushed to it from whichever instance happens to be
// handling Device B's REST call at that moment.
// -----------------------------------------------------------------------------

import { randomBytes, randomUUID, timingSafeEqual } from "node:crypto";
import { WebSocket } from "ws";
import { redis, redisSub, INSTANCE_ID } from "./client.js";
import { logError, logInfo, logWarn, logAudit } from "../logger.js";
import { qrPairingEventsTotal } from "../metrics/definitions.js";

export type PairingState =
  | "pending"
  | "scanned"
  | "approved"
  | "options-ready"
  | "attestation-ready"
  | "completed"
  | "rejected"
  | "expired"
  | "failed";

const TERMINAL_STATES: ReadonlySet<PairingState> = new Set(["completed", "rejected", "expired", "failed"]);

const QR_PAIRING_TTL_SECONDS = 90;
const QR_PAIRING_APPROVED_GRACE_SECONDS = 60;
const QR_PAIRING_TERMINAL_GRACE_SECONDS = 30;

const PAIRING_CHANNEL_PREFIX = "qr-pairing:";
const PAIRING_KEY_PREFIX = "pairing:";

// Fix 2 (server-pushed expiry notification): the Redis keyevent channel
// pattern for expired-key notifications. `*` matches whatever DB index
// this connection actually uses, so this doesn't need to hardcode a db
// number derived from REDIS_URL. Requires `notify-keyspace-events` to
// include "Ex" on the Redis server — see ensureExpiredKeyeventNotificationsEnabled
// below, which sets that (additively, preserving any other configured
// flags) at startup on a best-effort basis.
const EXPIRED_KEYEVENT_PATTERN = "__keyevent@*__:expired";

function pairingKey(pairingId: string): string {
  return `${PAIRING_KEY_PREFIX}${pairingId}`;
}

function pairingChannel(pairingId: string): string {
  return `${PAIRING_CHANNEL_PREFIX}${pairingId}`;
}

function safeTokenEquals(expected: string, candidate: string): boolean {
  const expectedBuf = Buffer.from(expected);
  const candidateBuf = Buffer.from(candidate);
  if (expectedBuf.length !== candidateBuf.length) return false;
  return timingSafeEqual(expectedBuf, candidateBuf);
}

// -----------------------------------------------------------------------------
// Local (per-instance) relay state + Redis pub/sub plumbing
// -----------------------------------------------------------------------------

const localSocketByPairingId = new Map<string, WebSocket>();
const localConnectionIdByPairingId = new Map<string, string>();
const localPairingIdByConnectionId = new Map<string, string>();
// Kept alongside localSocketByPairingId so audit logging for a passive
// Redis-key expiry (the key itself is already gone by the time that fires
// — see the pmessage handler below) can still record which user's pairing
// timed out, without needing a fresh HGETALL against a key that no longer
// exists.
const localUserIdByPairingId = new Map<string, string>();

export interface CompleteRegistrationOutcome {
  outcome: "completed" | "failed" | "expired" | "timeout";
  /** Only set when outcome === "completed" — see awaitDeviceBCompletion's doc comment. */
  username?: string;
  reason?: string;
}

// Fix 1 (username handed to Device B only after verification): a Device-B
// REST call (src/qrPairingRegistry.ts's complete-registration route) that's
// blocked in awaitDeviceBCompletion, waiting for Device A's own
// CompleteWebAuthnRegistration outcome. Resolved either by
// resolveWaiters (an explicit completeRegistration/failRegistration/
// cancelPairing transition, possibly on a DIFFERENT instance — see
// publishInternalEvent) or by the passive-expiry pmessage handler below.
const waitersByPairingId = new Map<string, Array<(result: CompleteRegistrationOutcome) => void>>();

function addWaiter(pairingId: string, resolve: (result: CompleteRegistrationOutcome) => void): void {
  const existing = waitersByPairingId.get(pairingId);
  if (existing) {
    existing.push(resolve);
  } else {
    waitersByPairingId.set(pairingId, [resolve]);
  }
}

function removeWaiter(pairingId: string, resolve: (result: CompleteRegistrationOutcome) => void): void {
  const existing = waitersByPairingId.get(pairingId);
  if (!existing) return;
  const next = existing.filter((r) => r !== resolve);
  if (next.length === 0) waitersByPairingId.delete(pairingId);
  else waitersByPairingId.set(pairingId, next);
}

function resolveWaiters(pairingId: string, result: CompleteRegistrationOutcome): void {
  const waiters = waitersByPairingId.get(pairingId);
  if (!waiters || waiters.length === 0) return;
  waitersByPairingId.delete(pairingId);
  for (const resolve of waiters) resolve(result);
}

interface PublishedPairingEvent {
  originInstanceId: string;
  payload: unknown;
}

redisSub.on("message", (channel: string, raw: string) => {
  if (!channel.startsWith(PAIRING_CHANNEL_PREFIX)) return;
  const pairingId = channel.slice(PAIRING_CHANNEL_PREFIX.length);

  let envelope: PublishedPairingEvent;
  try {
    envelope = JSON.parse(raw) as PublishedPairingEvent;
  } catch (err) {
    logError("Failed to parse Redis pub/sub message on qr-pairing channel", {
      channel,
      message: err instanceof Error ? err.message : String(err),
    });
    return;
  }

  // Unlike the Device-A socket delivery below, waiter resolution is NOT
  // origin-echo-skipped: a Device-B REST wait may be running on THIS same
  // instance even when the completion happened here too (single-instance
  // dev/test, or Device A and Device B's REST call landing on the same
  // node), and Redis still delivers a published message back to a
  // subscribed publisher — so this must run unconditionally.
  const outcome = parseInternalOutcome(envelope.payload);
  if (outcome) resolveWaiters(pairingId, outcome);

  // Already delivered to our own local socket (if any) at publish time —
  // see notifyPairing below. This is just our own publish echoing back
  // through the subscription; skip it to avoid double-delivery.
  if (envelope.originInstanceId === INSTANCE_ID) return;

  const socket = localSocketByPairingId.get(pairingId);
  if (socket && socket.readyState === WebSocket.OPEN) {
    socket.send(JSON.stringify(envelope.payload));
  }
});

/** Only recognizes the internal shape published by publishInternalEvent — anything else (qr-pairing-scanned/-attestation-ready, meant for Device A's socket only) is left alone. */
function parseInternalOutcome(payload: unknown): CompleteRegistrationOutcome | null {
  if (typeof payload !== "object" || payload === null) return null;
  const candidate = payload as { __internal?: unknown };
  if (candidate.__internal !== true) return null;
  return payload as CompleteRegistrationOutcome;
}

/** Publishes a Device-B-waiter-only notification — deliberately does NOT locally send to Device A's own socket (unlike notifyPairing), since Device A already knows its own action's outcome via its own request/response. */
async function publishInternalEvent(pairingId: string, result: CompleteRegistrationOutcome): Promise<void> {
  const envelope: PublishedPairingEvent = { originInstanceId: INSTANCE_ID, payload: { ...result, __internal: true } };
  try {
    await redis.publish(pairingChannel(pairingId), JSON.stringify(envelope));
  } catch (err) {
    logError("Failed to publish qr-pairing internal completion event to Redis", {
      pairingId,
      message: err instanceof Error ? err.message : String(err),
    });
  }
}

// Reference-counted subscribe/unsubscribe: Device A's own connection (via
// startPairing/cleanupLocal) and a Device-B REST wait (via
// awaitDeviceBCompletion) can both need this instance subscribed to the
// SAME pairing channel at overlapping times, possibly ending in either
// order — a plain subscribe/unsubscribe pair per caller would risk one
// caller's unsubscribe silently killing the channel out from under the
// other.
const channelRefCount = new Map<string, number>();

async function subscribe(pairingId: string): Promise<void> {
  const count = channelRefCount.get(pairingId) ?? 0;
  channelRefCount.set(pairingId, count + 1);
  if (count > 0) return;
  try {
    await redisSub.subscribe(pairingChannel(pairingId));
  } catch (err) {
    logError("Failed to subscribe to Redis qr-pairing channel", {
      pairingId,
      message: err instanceof Error ? err.message : String(err),
    });
  }
}

async function unsubscribe(pairingId: string): Promise<void> {
  const count = channelRefCount.get(pairingId) ?? 0;
  if (count > 1) {
    channelRefCount.set(pairingId, count - 1);
    return;
  }
  channelRefCount.delete(pairingId);
  try {
    await redisSub.unsubscribe(pairingChannel(pairingId));
  } catch (err) {
    logError("Failed to unsubscribe from Redis qr-pairing channel", {
      pairingId,
      message: err instanceof Error ? err.message : String(err),
    });
  }
}

/**
 * Delivers `payload` to Device A's connection, wherever it actually is
 * (this instance or another) — local delivery if this instance owns the
 * socket, ALWAYS also published to the pairing's Redis channel so the
 * OWNING instance (if different) delivers it to its own local socket. The
 * owning instance recognizes and skips its own echo via originInstanceId,
 * same mechanic as src/redis/roomState.ts's broadcastToRoom.
 */
async function notifyPairing(pairingId: string, payload: unknown): Promise<void> {
  const socket = localSocketByPairingId.get(pairingId);
  if (socket && socket.readyState === WebSocket.OPEN) {
    socket.send(JSON.stringify(payload));
  }

  const envelope: PublishedPairingEvent = { originInstanceId: INSTANCE_ID, payload };
  try {
    await redis.publish(pairingChannel(pairingId), JSON.stringify(envelope));
  } catch (err) {
    logError("Failed to publish qr-pairing event to Redis", {
      pairingId,
      message: err instanceof Error ? err.message : String(err),
    });
  }
}

async function cleanupLocal(pairingId: string): Promise<void> {
  localSocketByPairingId.delete(pairingId);
  localUserIdByPairingId.delete(pairingId);
  const connectionId = localConnectionIdByPairingId.get(pairingId);
  localConnectionIdByPairingId.delete(pairingId);
  if (connectionId && localPairingIdByConnectionId.get(connectionId) === pairingId) {
    localPairingIdByConnectionId.delete(connectionId);
  }
  await unsubscribe(pairingId);
}

// -----------------------------------------------------------------------------
// Fix 2 (server-pushed expiry notification): Redis keyspace notifications.
// No existing precedent for this in the codebase (checked — see the task
// this was built from), so this sets it up fresh, defensively: a managed
// Redis deployment that restricts CONFIG SET (some do) just logs a warning
// and this feature silently doesn't fire, rather than crashing the whole
// service — same "degrade, don't crash" posture as redis/client.ts's
// documented Redis-outage handling.
// -----------------------------------------------------------------------------

/**
 * Enables the "Ex" notify-keyspace-events flags (E = keyevent-channel
 * format, x = expired-key events) ADDITIVELY — reads whatever's already
 * configured first and only appends the missing characters, so this never
 * clobbers unrelated keyspace-notification flags some other consumer of
 * the same Redis deployment might already depend on. Best-effort: any
 * failure (including "CONFIG SET not permitted") is logged and swallowed.
 */
async function ensureExpiredKeyeventNotificationsEnabled(): Promise<void> {
  try {
    const current = await redis.config("GET", "notify-keyspace-events");
    const currentFlags = Array.isArray(current) && typeof current[1] === "string" ? current[1] : "";
    const hasKeyevent = currentFlags.includes("E");
    const hasExpired = currentFlags.includes("x") || currentFlags.includes("A");
    if (hasKeyevent && hasExpired) return;

    const nextFlags = currentFlags + (hasKeyevent ? "" : "E") + (hasExpired ? "" : "x");
    await redis.config("SET", "notify-keyspace-events", nextFlags);
    logInfo("Enabled Redis keyspace notifications for expired keys", { previousFlags: currentFlags, newFlags: nextFlags });
  } catch (err) {
    logWarn(
      "Could not enable Redis keyspace notifications (CONFIG SET may be restricted on this Redis deployment) — " +
        "qr-pairing passive-expiry WS push will not fire; Device A's client-side TTL timer remains the only signal",
      { message: err instanceof Error ? err.message : String(err) },
    );
  }
}

void ensureExpiredKeyeventNotificationsEnabled();

redisSub.psubscribe(EXPIRED_KEYEVENT_PATTERN).catch((err) => {
  logError("Failed to psubscribe to Redis expired-keyevent pattern", {
    pattern: EXPIRED_KEYEVENT_PATTERN,
    message: err instanceof Error ? err.message : String(err),
  });
});

redisSub.on("pmessage", (pattern: string, _channel: string, expiredKey: string) => {
  if (pattern !== EXPIRED_KEYEVENT_PATTERN || !expiredKey.startsWith(PAIRING_KEY_PREFIX)) return;
  const pairingId = expiredKey.slice(PAIRING_KEY_PREFIX.length);

  // Resolves any Device-B REST wait pending on THIS instance (see
  // awaitDeviceBCompletion) — harmless no-op if none is registered here.
  resolveWaiters(pairingId, { outcome: "expired" });

  // Every EXPLICIT terminal transition (approve->.../complete, reject,
  // fail, cancel) already calls cleanupLocal (removing this pairingId from
  // localSocketByPairingId) at the moment it happens, well before its own
  // shortened terminal-grace TTL later elapses — so by the time THIS
  // handler fires for one of those, there's no local socket left and
  // nothing below happens. This branch only actually fires for a genuine
  // PASSIVE timeout: pending/scanned/approved/options-ready/
  // attestation-ready, still with a live local socket, whose TTL simply
  // ran out with no explicit action from anyone.
  const socket = localSocketByPairingId.get(pairingId);
  if (socket && socket.readyState === WebSocket.OPEN) {
    socket.send(JSON.stringify({ type: "qr-pairing-expired", pairingId }));
    qrPairingEventsTotal.inc({ event: "expired" });
    const userId = localUserIdByPairingId.get(pairingId);
    logAudit("qr_pairing_expired", { actorUserId: userId, pairingId }, false);
  }
  void cleanupLocal(pairingId);
});

async function readRecord(pairingId: string): Promise<Record<string, string> | null> {
  try {
    const raw = await redis.hgetall(pairingKey(pairingId));
    if (!raw || Object.keys(raw).length === 0) return null;
    return raw;
  } catch (err) {
    logError("Failed to read qr-pairing record from Redis", {
      pairingId,
      message: err instanceof Error ? err.message : String(err),
    });
    return null;
  }
}

// -----------------------------------------------------------------------------
// Public API — Device A's side (called from server.ts's qr-pairing-* WS
// handlers, always with an already-authenticated `authUser.userId`)
// -----------------------------------------------------------------------------

export interface StartedPairing {
  pairingId: string;
  pairingToken: string;
  expiresAt: string;
}

/**
 * Creates a new pairing for `userId`/`connectionId` and displays as a QR
 * code client-side. At most ONE outstanding pairing per INITIATING
 * connection at a time — a stale, still-displayed-on-screen QR from an
 * earlier `qr-pairing-start` on this same connection is invalidated first
 * (same "at most one active X per scope" precedent as Phase 11's
 * one-active-poll-per-room). Throws on a Redis write failure — the caller
 * (server.ts) has no useful pairing to hand back in that case and should
 * surface a generic error to the client, same as any other unexpected
 * failure in the WS message path.
 *
 * `username` — Fix 1: resolved server-side by the caller (server.ts's
 * handleQrPairingStart, via cognitoAdminService.ts's resolveUsernameForSub
 * against Device A's OWN authenticated `userId`) and stored here, in the
 * SAME hash/TTL as the rest of the pairing state. It is NEVER put in the
 * QR payload (`StartedPairing` below carries no username) and is only ever
 * handed to Device B from `completeRegistration`'s stored copy, via
 * awaitDeviceBCompletion, once the pairing has actually completed — see
 * that function's doc comment.
 */
export async function startPairing(userId: string, connectionId: string, socket: WebSocket, username: string): Promise<StartedPairing> {
  const existingPairingId = localPairingIdByConnectionId.get(connectionId);
  if (existingPairingId) {
    await cancelPairing(existingPairingId, "superseded_by_new_pairing");
  }

  const pairingId = randomUUID();
  const pairingToken = randomBytes(32).toString("base64url");
  const now = new Date();
  const expiresAt = new Date(now.getTime() + QR_PAIRING_TTL_SECONDS * 1000).toISOString();

  const fields: Record<string, string> = {
    pairingId,
    pairingToken,
    userId,
    username,
    initiatingConnectionId: connectionId,
    state: "pending",
    createdAt: now.toISOString(),
  };

  await redis.pipeline().hset(pairingKey(pairingId), fields).expire(pairingKey(pairingId), QR_PAIRING_TTL_SECONDS).exec();

  localSocketByPairingId.set(pairingId, socket);
  localConnectionIdByPairingId.set(pairingId, connectionId);
  localPairingIdByConnectionId.set(connectionId, pairingId);
  localUserIdByPairingId.set(pairingId, userId);
  await subscribe(pairingId);

  return { pairingId, pairingToken, expiresAt };
}

/** @returns true if approved, false if the pairing doesn't exist, isn't owned by `userId`, or isn't in the "scanned" state (approval only makes sense after a scan). */
export async function approvePairing(pairingId: string, userId: string): Promise<boolean> {
  const raw = await readRecord(pairingId);
  if (!raw || raw.userId !== userId || raw.state !== "scanned") return false;

  try {
    await redis
      .pipeline()
      .hset(pairingKey(pairingId), { state: "approved", approvedAt: new Date().toISOString() })
      .expire(pairingKey(pairingId), QR_PAIRING_APPROVED_GRACE_SECONDS)
      .exec();
  } catch (err) {
    logError("Failed to approve qr-pairing in Redis", { pairingId, message: err instanceof Error ? err.message : String(err) });
    return false;
  }
  return true;
}

/** @returns true if rejected, false if the pairing doesn't exist, isn't owned by `userId`, or is already past the scanned stage. */
export async function rejectPairing(pairingId: string, userId: string): Promise<boolean> {
  const raw = await readRecord(pairingId);
  if (!raw || raw.userId !== userId || (raw.state !== "pending" && raw.state !== "scanned")) return false;

  try {
    await redis
      .pipeline()
      .hset(pairingKey(pairingId), { state: "rejected" })
      .expire(pairingKey(pairingId), QR_PAIRING_TERMINAL_GRACE_SECONDS)
      .exec();
  } catch (err) {
    logError("Failed to reject qr-pairing in Redis", { pairingId, message: err instanceof Error ? err.message : String(err) });
    return false;
  }
  await cleanupLocal(pairingId);
  return true;
}

/** Device A relays Cognito's StartWebAuthnRegistration response (opaque blob) here; stored for Device B's next status poll to pick up. */
export async function submitRegistrationOptions(pairingId: string, userId: string, creationOptions: unknown): Promise<boolean> {
  const raw = await readRecord(pairingId);
  if (!raw || raw.userId !== userId || raw.state !== "approved") return false;

  try {
    await redis.hset(pairingKey(pairingId), { state: "options-ready", creationOptions: JSON.stringify(creationOptions) });
  } catch (err) {
    logError("Failed to store qr-pairing registration options in Redis", {
      pairingId,
      message: err instanceof Error ? err.message : String(err),
    });
    return false;
  }
  return true;
}

/**
 * @returns true if completed, false if the pairing doesn't exist, isn't
 * owned by `userId`, or Device B hasn't submitted its attestation yet.
 * Also resolves any Device-B REST wait blocked in awaitDeviceBCompletion
 * (possibly on a different instance) with the stored `username` — the
 * ONLY point in this whole flow where that username is released.
 */
export async function completeRegistration(pairingId: string, userId: string): Promise<boolean> {
  const raw = await readRecord(pairingId);
  if (!raw || raw.userId !== userId || raw.state !== "attestation-ready") return false;

  try {
    await redis
      .pipeline()
      .hset(pairingKey(pairingId), { state: "completed" })
      .expire(pairingKey(pairingId), QR_PAIRING_TERMINAL_GRACE_SECONDS)
      .exec();
  } catch (err) {
    logError("Failed to complete qr-pairing in Redis", { pairingId, message: err instanceof Error ? err.message : String(err) });
    return false;
  }
  await publishInternalEvent(pairingId, { outcome: "completed", username: raw.username });
  await cleanupLocal(pairingId);
  return true;
}

/** Device A's own CompleteWebAuthnRegistration call failed client-side — surfaces a clean terminal state to Device B's poll (and resolves any awaitDeviceBCompletion wait) instead of leaving it to time out. */
export async function failRegistration(pairingId: string, userId: string, reason: string | undefined): Promise<boolean> {
  const raw = await readRecord(pairingId);
  if (!raw || raw.userId !== userId) return false;
  if (raw.state !== "approved" && raw.state !== "options-ready" && raw.state !== "attestation-ready") return false;

  const trimmedReason = (reason ?? "").slice(0, 256);
  try {
    await redis
      .pipeline()
      .hset(pairingKey(pairingId), { state: "failed", failureReason: trimmedReason })
      .expire(pairingKey(pairingId), QR_PAIRING_TERMINAL_GRACE_SECONDS)
      .exec();
  } catch (err) {
    logError("Failed to mark qr-pairing failed in Redis", { pairingId, message: err instanceof Error ? err.message : String(err) });
    return false;
  }
  await publishInternalEvent(pairingId, { outcome: "failed", reason: trimmedReason });
  await cleanupLocal(pairingId);
  return true;
}

/**
 * Best-effort terminal transition for a pairing this server is abandoning
 * on Device A's behalf — either a newer `qr-pairing-start` on the same
 * connection superseded it, or Device A's WebSocket connection closed
 * mid-pairing (see server.ts's socket "close"/"error" handlers). No-op if
 * the pairing is already in a terminal state or doesn't exist. Unlike the
 * explicit reject/complete/fail transitions above, this is NOT
 * authorization-checked by userId — it's only ever invoked with a
 * pairingId this instance's OWN local bookkeeping just resolved, never from
 * client input.
 */
export async function cancelPairing(pairingId: string, reason: string): Promise<void> {
  await cleanupLocal(pairingId);
  try {
    const raw = await redis.hgetall(pairingKey(pairingId));
    if (raw && raw.state && !TERMINAL_STATES.has(raw.state as PairingState)) {
      await redis
        .pipeline()
        .hset(pairingKey(pairingId), { state: "expired", failureReason: reason })
        .expire(pairingKey(pairingId), QR_PAIRING_TERMINAL_GRACE_SECONDS)
        .exec();
      qrPairingEventsTotal.inc({ event: "expired" });
      // Releases any Device-B REST wait blocked in awaitDeviceBCompletion —
      // e.g. Device A disconnected or superseded this pairing while Device
      // B's attestation was already submitted and awaiting confirmation.
      await publishInternalEvent(pairingId, { outcome: "expired" });
    }
  } catch (err) {
    logError("Failed to cancel qr-pairing in Redis", { pairingId, message: err instanceof Error ? err.message : String(err) });
  }
}

/** Call from server.ts's socket "close"/"error" handlers — cancels whatever pairing (if any) this connection was the anchor for, so Device B's poll observes a clean terminal state instead of waiting out the full TTL. */
export async function cleanupPairingForConnection(connectionId: string): Promise<void> {
  const pairingId = localPairingIdByConnectionId.get(connectionId);
  if (!pairingId) return;
  await cancelPairing(pairingId, "device_a_disconnected");
}

// -----------------------------------------------------------------------------
// Public API — Device B's side (called from src/qrPairingRegistry.ts's REST
// handlers; Device B is NEVER authenticated, so every function here is
// gated by `pairingToken`, not a JWT — see this module's doc comment)
// -----------------------------------------------------------------------------

export interface ClaimResult {
  userId: string;
  expiresAt: string;
}

/**
 * Marks a pairing "scanned" and notifies Device A in real time. Single-use
 * by construction: only succeeds from the "pending" state, so a replayed or
 * racing second claim on the same pairingId fails once the first has moved
 * it past "pending".
 */
export async function claimPairing(pairingId: string, token: string, deviceBUserAgent: string | undefined): Promise<ClaimResult | null> {
  const raw = await readRecord(pairingId);
  if (!raw || raw.state !== "pending" || !safeTokenEquals(raw.pairingToken, token)) return null;

  const fields: Record<string, string> = { state: "scanned", scannedAt: new Date().toISOString() };
  if (deviceBUserAgent) fields.deviceBUserAgent = deviceBUserAgent.slice(0, 256);

  try {
    await redis.hset(pairingKey(pairingId), fields);
  } catch (err) {
    logError("Failed to mark qr-pairing scanned in Redis", { pairingId, message: err instanceof Error ? err.message : String(err) });
    return null;
  }

  const ttl = await redis.ttl(pairingKey(pairingId));
  const expiresAt = new Date(Date.now() + Math.max(ttl, 0) * 1000).toISOString();

  await notifyPairing(pairingId, {
    type: "qr-pairing-scanned",
    pairingId,
    deviceInfo: deviceBUserAgent ? { userAgent: deviceBUserAgent.slice(0, 256) } : undefined,
    scannedAt: fields.scannedAt,
  });

  return { userId: raw.userId, expiresAt };
}

export interface PairingStatus {
  state: PairingState;
  creationOptions?: unknown;
}

/** Polled by Device B. `token` must match — pairingId alone is a non-secret routing key (see module doc comment), so this is the actual access check for this read. */
export async function getStatusForDeviceB(pairingId: string, token: string): Promise<PairingStatus | null> {
  const raw = await readRecord(pairingId);
  if (!raw || !safeTokenEquals(raw.pairingToken, token)) return null;

  let creationOptions: unknown;
  if (raw.creationOptions) {
    try {
      creationOptions = JSON.parse(raw.creationOptions);
    } catch {
      creationOptions = undefined;
    }
  }
  return { state: raw.state as PairingState, creationOptions };
}

export interface AttestationSubmitResult {
  userId: string;
}

/** Device B submits its WebAuthn attestation response (opaque blob); relayed to Device A in real time so Device A can call CompleteWebAuthnRegistration with its own access token. */
export async function submitAttestation(pairingId: string, token: string, attestationResponse: unknown): Promise<AttestationSubmitResult | null> {
  const raw = await readRecord(pairingId);
  if (!raw || !safeTokenEquals(raw.pairingToken, token) || raw.state !== "options-ready") return null;

  try {
    await redis.hset(pairingKey(pairingId), { state: "attestation-ready", attestationResponse: JSON.stringify(attestationResponse) });
  } catch (err) {
    logError("Failed to store qr-pairing attestation in Redis", {
      pairingId,
      message: err instanceof Error ? err.message : String(err),
    });
    return null;
  }

  await notifyPairing(pairingId, { type: "qr-pairing-attestation-ready", pairingId, attestationResponse });
  return { userId: raw.userId };
}

/**
 * Fix 1: called by src/qrPairingRegistry.ts's complete-registration route
 * immediately after `submitAttestation` succeeds — blocks the HTTP
 * response until Device A's own CompleteWebAuthnRegistration call actually
 * resolves (via `completeRegistration`/`failRegistration`, possibly on a
 * DIFFERENT instance than this one — see publishInternalEvent) or the
 * pairing is abandoned (`cancelPairing`) or its key passively expires (the
 * keyevent-expiry handler above), so the username is only ever handed back
 * AFTER that real verification, never at attestation-submission time.
 *
 * The wait is bounded by the pairing record's OWN live Redis TTL (read via
 * PTTL right before waiting) rather than a separate hardcoded duration —
 * that TTL is already the authoritative "how much longer this ceremony has
 * left" value (set by approvePairing's QR_PAIRING_APPROVED_GRACE_SECONDS),
 * so this reuses it instead of maintaining a second, possibly-drifting
 * number. If the key is already gone (or has no TTL, which shouldn't
 * happen given every write above sets one), this returns "expired"
 * immediately without waiting at all.
 */
export async function awaitDeviceBCompletion(pairingId: string): Promise<CompleteRegistrationOutcome> {
  const raw = await readRecord(pairingId);
  if (!raw) return { outcome: "expired" };
  if (raw.state === "completed") return { outcome: "completed", username: raw.username };
  if (raw.state === "failed") return { outcome: "failed", reason: raw.failureReason };
  if (raw.state === "expired" || raw.state === "rejected") return { outcome: "expired" };

  const remainingMs = await redis.pttl(pairingKey(pairingId));
  if (remainingMs <= 0) return { outcome: "expired" };

  await subscribe(pairingId);
  try {
    return await new Promise<CompleteRegistrationOutcome>((resolvePromise) => {
      const timer = setTimeout(() => {
        removeWaiter(pairingId, waiter);
        resolvePromise({ outcome: "timeout" });
      }, remainingMs);

      const waiter = (result: CompleteRegistrationOutcome): void => {
        clearTimeout(timer);
        resolvePromise(result);
      };

      addWaiter(pairingId, waiter);
    });
  } finally {
    await unsubscribe(pairingId);
  }
}
