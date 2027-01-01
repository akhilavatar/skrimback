import { Router } from "express";
import type { NextFunction, Request, Response } from "express";
import { config } from "./config.js";
import { logInfo, logWarn, logAudit } from "./logger.js";
import { pool } from "./db/pool.js";
import { TokenBucketRateLimiter } from "./ratelimit/tokenBucket.js";
import { verifyEd25519Signature } from "./services/keyCryptoService.js";
import { requireJwtAuth } from "./middleware/requireJwtAuth.js";
import {
  deviceRegisterSchema,
  deviceRevokeSchema,
  devicesListQuerySchema,
  keysRotateSchema,
  userIdSchema,
  registerKeySchema,
  keysBundleSchema,
  keysReplenishSchema,
} from "./validators/keySchemas.js";
import { revokeSession, sessionKeyOf } from "./auth/revocation.js";
import { closeSessionSockets } from "./redis/userNotify.js";
import { createNotification } from "./services/notificationsService.js";

// -----------------------------------------------------------------------------
// Types
// -----------------------------------------------------------------------------

interface StoredBundle {
  identityPublicKey: string;
  signingIdentityPublicKey: string;
  signedPrekey: string;
  signedPreKeySignature: string;
  oneTimePrekeys: string[];
}

interface DeviceRow {
  device_id: string;
  device_name: string;
  device_type: string;
  platform: string;
  registered_at: string;
  last_seen_at: string;
  status: "active" | "revoked" | "deactivated";
}

// -----------------------------------------------------------------------------
// Encryption Phase E1: identity & key management.
//
// Scope reminder: this file (and everything it calls into) is key
// INFRASTRUCTURE only — registering/rotating/revoking device identity keys
// and prekey bundles. There is no X3DH, Double Ratchet, Sender Keys, MLS,
// or message/call encryption anywhere in this module.
//
// EXTENDS (does not replace or duplicate) the existing `public_keys` /
// `prekey_bundles` tables from Phase 6b, per the E1 migration
// (migrations/1731500000000_e1-devices-and-key-rotation.cjs):
//   - Both tables gained a `device_id` column and their primary key
//     widened from (user_id) to (user_id, device_id) — each device has its
//     own identity key + prekey bundle, not one per user.
//   - `prekey_bundles` gained signed-prekey rotation/expiration columns.
//   - A new `devices` table tracks registered devices and their lifecycle
//     status; `key_rotation_history` / `device_audit_logs` are append-only
//     metadata logs (no key material) for rotations and device actions.
//
// Backward compatibility: the pre-E1 routes (/register-key, /keys/bundle,
// GET /keys/bundle/:userId, /keys/replenish, GET /key/:userId) keep their
// exact request/response shapes, but now accept an OPTIONAL `deviceId`
// (body field for POST routes, `?deviceId=` query param for GET routes).
// When omitted, they fall back to `defaultDeviceId(userId)` — a
// per-user synthetic id that both the migration's backfill and this file
// treat as "this user's one legacy/primary device" — so old clients that
// have never heard of devices keep reading/writing the same row they
// always have.
// -----------------------------------------------------------------------------

/** Per-user synthetic device id used when no explicit deviceId is given. */
function defaultDeviceId(userId: string): string {
  return `legacy-${userId}`;
}

/** Resolves the effective device id for a pre-E1 route call. */
function resolveDeviceId(userId: string, deviceId: unknown): string {
  return typeof deviceId === "string" && deviceId.trim().length > 0 ? deviceId : defaultDeviceId(userId);
}

/** Postgres foreign-key-violation SQLSTATE. */
const FOREIGN_KEY_VIOLATION = "23503";

function isForeignKeyViolation(err: unknown): boolean {
  return typeof err === "object" && err !== null && (err as { code?: unknown }).code === FOREIGN_KEY_VIOLATION;
}

/** Thrown when a write targets a device_id that has no row in `devices` yet. */
class DeviceNotRegisteredError extends Error {
  constructor(public readonly deviceId: string) {
    super(`Device '${deviceId}' is not registered`);
    this.name = "DeviceNotRegisteredError";
  }
}

/**
 * Safety numbers round 1: thrown when a device that is already active tries
 * to swap its identity keys. A device keeps the keys it registered with; new
 * keys mean a new device (new deviceId), which other devices of the account
 * hear about (new_device_sign_in) and which changes that person's safety
 * number in every chat. Without this a stolen login could quietly put its
 * own keys under an existing device id.
 */
class IdentityKeyChangedError extends Error {
  constructor(public readonly deviceId: string) {
    super(`Device '${deviceId}' already has different identity keys`);
    this.name = "IdentityKeyChangedError";
  }
}

// Default validity window for a freshly (re)submitted signed prekey, and
// how long a just-rotated-away key stays acceptable afterwards. Not env
// vars: these are key-management POLICY constants, not deployment config —
// same category as the existing rate-limit defaults below, but these two
// have no operational reason to differ per-environment.
const SIGNED_PREKEY_VALIDITY_MS = 30 * 24 * 60 * 60 * 1000; // 30 days
const SIGNED_PREKEY_GRACE_PERIOD_MS = 7 * 24 * 60 * 60 * 1000; // 7 days

// -----------------------------------------------------------------------------
// Postgres-backed storage (Phase 6b, extended for device-awareness in E1)
//
// `one_time_prekeys` is stored as a jsonb array. The "consume one on read"
// behavior (previously `Array.prototype.shift()` on the in-memory array) is
// now done inside a transaction with `SELECT ... FOR UPDATE`, so concurrent
// requests for the same user's bundle can't both pop the same key.
// -----------------------------------------------------------------------------

async function getPublicKey(userId: string, deviceId: string): Promise<string | undefined> {
  const result = await pool.query<{ public_key: string }>(
    "SELECT public_key FROM public_keys WHERE user_id = $1 AND device_id = $2",
    [userId, deviceId],
  );
  return result.rows[0]?.public_key;
}

/**
 * Auto-provisions the synthetic legacy device row for a user the FIRST
 * time a pre-E1 route writes without an explicit device_id — so a
 * brand-new user hitting /register-key or /keys/bundle (never having
 * called /devices/register) doesn't fail the device_id foreign key. Only
 * ever provisions the LEGACY sentinel id; an explicitly-supplied deviceId
 * that isn't already registered is a real error (see DeviceNotRegisteredError),
 * not something to silently create.
 */
async function ensureLegacyDevice(userId: string, deviceId: string): Promise<void> {
  if (deviceId !== defaultDeviceId(userId)) return;
  await pool.query(
    `INSERT INTO devices (device_id, user_id, device_name, device_type, platform, status)
     VALUES ($1, $2, 'Primary device (legacy)', 'unknown', 'unknown', 'active')
     ON CONFLICT (device_id) DO NOTHING`,
    [deviceId, userId],
  );
}

async function setPublicKey(userId: string, deviceId: string, publicKey: string): Promise<void> {
  await ensureLegacyDevice(userId, deviceId);
  try {
    await pool.query(
      `INSERT INTO public_keys (user_id, device_id, public_key, updated_at)
       VALUES ($1, $2, $3, now())
       ON CONFLICT (user_id, device_id) DO UPDATE SET public_key = EXCLUDED.public_key, updated_at = now()`,
      [userId, deviceId, publicKey],
    );
  } catch (err) {
    if (isForeignKeyViolation(err)) throw new DeviceNotRegisteredError(deviceId);
    throw err;
  }
}

async function getPublicKeyRegistrySize(): Promise<number> {
  const result = await pool.query<{ count: string }>("SELECT COUNT(*)::text AS count FROM public_keys");
  return Number(result.rows[0]?.count ?? 0);
}

function rowToBundle(row: {
  identity_public_key: string;
  signing_identity_public_key: string;
  signed_prekey: string;
  signed_prekey_signature: string;
  one_time_prekeys: string[];
}): StoredBundle {
  return {
    identityPublicKey: row.identity_public_key,
    signingIdentityPublicKey: row.signing_identity_public_key,
    signedPrekey: row.signed_prekey,
    signedPreKeySignature: row.signed_prekey_signature,
    oneTimePrekeys: Array.isArray(row.one_time_prekeys) ? row.one_time_prekeys : [],
  };
}

/**
 * Writes a full prekey bundle for (userId, deviceId), stamping fresh
 * rotation-tracking columns: `signed_prekey_created_at` = now,
 * `signed_prekey_expires_at` = now + validity window, and
 * `signed_prekey_grace_period_ends_at` reset to NULL (a freshly-submitted
 * bundle isn't "replacing" anything from this route's point of view — that
 * bookkeeping only applies to POST /keys/rotate, see rotateSignedPrekey
 * below).
 */
async function setBundle(
  userId: string,
  deviceId: string,
  bundle: StoredBundle,
  opts: { allowIdentityChange?: boolean } = {},
): Promise<void> {
  await ensureLegacyDevice(userId, deviceId);

  const now = new Date();
  const expiresAt = new Date(now.getTime() + SIGNED_PREKEY_VALIDITY_MS);

  let written: number;
  try {
    const result = await pool.query(
      `INSERT INTO prekey_bundles (
         user_id, device_id, identity_public_key, signing_identity_public_key,
         signed_prekey, signed_prekey_signature, one_time_prekeys,
         signed_prekey_created_at, signed_prekey_expires_at, signed_prekey_grace_period_ends_at,
         updated_at
       ) VALUES ($1, $2, $3, $4, $5, $6, $7::jsonb, $8, $9, NULL, now())
       ON CONFLICT (user_id, device_id) DO UPDATE SET
         identity_public_key = EXCLUDED.identity_public_key,
         signing_identity_public_key = EXCLUDED.signing_identity_public_key,
         signed_prekey = EXCLUDED.signed_prekey,
         signed_prekey_signature = EXCLUDED.signed_prekey_signature,
         one_time_prekeys = EXCLUDED.one_time_prekeys,
         signed_prekey_created_at = EXCLUDED.signed_prekey_created_at,
         signed_prekey_expires_at = EXCLUDED.signed_prekey_expires_at,
         signed_prekey_grace_period_ends_at = NULL,
         updated_at = now()
       WHERE $10::boolean
          OR (prekey_bundles.identity_public_key = EXCLUDED.identity_public_key
              AND prekey_bundles.signing_identity_public_key = EXCLUDED.signing_identity_public_key)`,
      [
        userId,
        deviceId,
        bundle.identityPublicKey,
        bundle.signingIdentityPublicKey,
        bundle.signedPrekey,
        bundle.signedPreKeySignature,
        JSON.stringify(bundle.oneTimePrekeys),
        now,
        expiresAt,
        opts.allowIdentityChange === true,
      ],
    );
    written = result.rowCount ?? 0;
  } catch (err) {
    if (isForeignKeyViolation(err)) throw new DeviceNotRegisteredError(deviceId);
    throw err;
  }
  if (written === 0) throw new IdentityKeyChangedError(deviceId);
}

/**
 * Atomically pops the first one-time prekey off a device's bundle (if any)
 * and persists the remainder, returning the popped key (or null if the
 * bundle exists but has none left) alongside the rest of the bundle fields
 * needed for the response. Returns undefined if no bundle exists for
 * (userId, deviceId).
 */
async function consumeOneTimePrekey(
  userId: string,
  deviceId: string,
): Promise<{ bundle: StoredBundle; oneTimePrekey: string | null } | undefined> {
  const client = await pool.connect();
  try {
    await client.query("BEGIN");
    const result = await client.query(
      `SELECT identity_public_key, signing_identity_public_key, signed_prekey,
              signed_prekey_signature, one_time_prekeys
       FROM prekey_bundles WHERE user_id = $1 AND device_id = $2 FOR UPDATE`,
      [userId, deviceId],
    );
    const row = result.rows[0];
    if (!row) {
      await client.query("ROLLBACK");
      return undefined;
    }

    const bundle = rowToBundle(row);
    const oneTimePrekey = bundle.oneTimePrekeys.length > 0 ? bundle.oneTimePrekeys.shift()! : null;

    if (oneTimePrekey !== null) {
      await client.query(
        "UPDATE prekey_bundles SET one_time_prekeys = $3::jsonb, updated_at = now() WHERE user_id = $1 AND device_id = $2",
        [userId, deviceId, JSON.stringify(bundle.oneTimePrekeys)],
      );
    }

    await client.query("COMMIT");
    return { bundle, oneTimePrekey };
  } catch (err) {
    await client.query("ROLLBACK");
    throw err;
  } finally {
    client.release();
  }
}

async function appendOneTimePrekeys(
  userId: string,
  deviceId: string,
  additional: string[],
): Promise<number | "too_many" | undefined> {
  const client = await pool.connect();
  try {
    await client.query("BEGIN");
    const result = await client.query(
      "SELECT one_time_prekeys FROM prekey_bundles WHERE user_id = $1 AND device_id = $2 FOR UPDATE",
      [userId, deviceId],
    );
    const row = result.rows[0];
    if (!row) {
      await client.query("ROLLBACK");
      return undefined;
    }

    const existing: string[] = Array.isArray(row.one_time_prekeys) ? row.one_time_prekeys : [];
    const updated = [...existing, ...additional];
    if (updated.length > config.maxStoredOneTimePrekeys) {
      await client.query("ROLLBACK");
      return "too_many";
    }

    await client.query(
      "UPDATE prekey_bundles SET one_time_prekeys = $3::jsonb, updated_at = now() WHERE user_id = $1 AND device_id = $2",
      [userId, deviceId, JSON.stringify(updated)],
    );

    await client.query("COMMIT");
    return updated.length;
  } catch (err) {
    await client.query("ROLLBACK");
    throw err;
  } finally {
    client.release();
  }
}

async function getSigningIdentityPublicKey(userId: string, deviceId: string): Promise<string | undefined> {
  const result = await pool.query<{ signing_identity_public_key: string }>(
    "SELECT signing_identity_public_key FROM prekey_bundles WHERE user_id = $1 AND device_id = $2",
    [userId, deviceId],
  );
  return result.rows[0]?.signing_identity_public_key;
}

// -----------------------------------------------------------------------------
// Device management storage (E1)
// -----------------------------------------------------------------------------

async function upsertDevice(
  userId: string,
  deviceId: string,
  deviceName: string,
  deviceType: string,
  platform: string,
  tokenIssuedAtSec: number,
): Promise<{ owned: boolean; isNew: boolean; revoked: boolean }> {
  // Medium round 11: a device id that already belongs to another account is
  // not taken over (owned: false). isNew is true for a first registration or
  // a device coming back after it was revoked (SET-B18).
  // Medium round 12 (JRN-B50): a revoked device comes back only with a sign-in
  // made AFTER the revoke. A token from before the revoke can't un-revoke it.
  // (A revoked row's last_seen_at is the moment it was revoked: nothing else
  // writes to revoked rows.)
  const result = await pool.query<{ inserted: boolean; was_active: boolean | null }>(
    `WITH prev AS (SELECT status FROM devices WHERE device_id = $1 AND user_id = $2)
     INSERT INTO devices (device_id, user_id, device_name, device_type, platform, registered_at, last_seen_at, status)
     VALUES ($1, $2, $3, $4, $5, now(), now(), 'active')
     ON CONFLICT (device_id) DO UPDATE SET
       device_name = EXCLUDED.device_name,
       device_type = EXCLUDED.device_type,
       platform = EXCLUDED.platform,
       last_seen_at = now(),
       status = 'active'
     WHERE devices.user_id = EXCLUDED.user_id
       AND NOT (devices.status = 'revoked' AND devices.last_seen_at >= to_timestamp($6))
     RETURNING (xmax = 0) AS inserted, (SELECT status = 'active' FROM prev) AS was_active`,
    [deviceId, userId, deviceName, deviceType, platform, Number.isFinite(tokenIssuedAtSec) ? tokenIssuedAtSec : 0],
  );
  const row = result.rows[0];
  if (!row) {
    const owner = await pool.query<{ user_id: string }>(`SELECT user_id FROM devices WHERE device_id = $1`, [deviceId]);
    const mine = owner.rows[0]?.user_id === userId;
    return { owned: mine, isNew: false, revoked: mine };
  }
  return { owned: true, isNew: row.inserted || row.was_active === false, revoked: false };
}

/** SET-B18: tell the account's other devices about a new sign-in. */
async function notifyNewDevice(userId: string, deviceId: string, deviceName: string, platform: string): Promise<void> {
  const others = await pool.query(
    `SELECT 1 FROM devices WHERE user_id = $1 AND device_id <> $2 AND status = 'active' LIMIT 1`,
    [userId, deviceId],
  );
  if (others.rowCount === 0) return;
  await createNotification({
    recipientUserId: userId,
    actorUserId: null,
    type: "new_device_sign_in",
    metadata: { deviceName: deviceName.slice(0, 80), platform: platform.slice(0, 40), at: new Date().toISOString() },
  });
}

/**
 * @returns whether a device row for (deviceId, userId) was found and revoked,
 * and the sign-in it last used (fix round 4, TRM-B01), so that login can be
 * ended too.
 */
async function revokeDeviceRow(userId: string, deviceId: string): Promise<{ found: boolean; sessionKey: string | null }> {
  const result = await pool.query<{ session_key: string | null }>(
    `UPDATE devices d SET status = 'revoked', last_seen_at = now(), session_key = NULL
     FROM (SELECT device_id, session_key FROM devices WHERE device_id = $1 AND user_id = $2 FOR UPDATE) old
     WHERE d.device_id = old.device_id
     RETURNING old.session_key`,
    [deviceId, userId],
  );
  return { found: (result.rowCount ?? 0) > 0, sessionKey: result.rows[0]?.session_key ?? null };
}

/** Records which sign-in a device is using now (fix round 4, TRM-B01). */
async function bindDeviceSession(userId: string, deviceId: string, sessionKey: string | undefined): Promise<void> {
  if (!sessionKey) return;
  await pool.query(`UPDATE devices SET session_key = $3 WHERE device_id = $1 AND user_id = $2 AND status <> 'revoked'`, [
    deviceId,
    userId,
    sessionKey,
  ]);
}

async function listDevices(
  userId: string,
  page: number,
  pageSize: number,
): Promise<{ devices: DeviceRow[]; total: number }> {
  const offset = (page - 1) * pageSize;
  const [rowsResult, countResult] = await Promise.all([
    pool.query<DeviceRow>(
      `SELECT device_id, device_name, device_type, platform, registered_at, last_seen_at, status
       FROM devices WHERE user_id = $1
       ORDER BY registered_at DESC
       LIMIT $2 OFFSET $3`,
      [userId, pageSize, offset],
    ),
    pool.query<{ count: string }>("SELECT COUNT(*)::text AS count FROM devices WHERE user_id = $1", [userId]),
  ]);
  return { devices: rowsResult.rows, total: Number(countResult.rows[0]?.count ?? 0) };
}

interface PeerDeviceRow {
  device_id: string;
  status: DeviceRow["status"];
  /** Safety numbers round 1: public keys only (never secret), null if the device has no bundle yet. */
  signing_identity_public_key: string | null;
  identity_public_key: string | null;
}

/**
 * Signaling Phase 6: cross-device message sync — a sender needs to
 * discover which of a PEER's (recipient's) devices are active, so it can
 * encrypt separately per device via the existing GET
 * /keys/bundle/:userId?deviceId=... flow. Deliberately a SEPARATE query
 * from `listDevices` above rather than that function with an extra flag:
 * `listDevices` selects full device metadata (name/type/platform/
 * lastSeenAt) for a user's OWN device-management UI, and the peer-scoped
 * route must never return that for someone else's devices (see
 * keyRegistryRouter.get("/devices/:userId") below) — a dedicated
 * `SELECT device_id, status` query makes that impossible to get wrong by
 * a later edit to `listDevices`, rather than relying on every caller to
 * remember to strip fields.
 *
 * Filters to `status = 'active'` only — a sender has no reason to spend
 * effort establishing a session with a revoked/deactivated device, and
 * there's no "include all" option: the only consumer of this route is
 * fan-out session establishment, which only ever wants active devices.
 *
 * No pagination, unlike `listDevices` — a partial/paginated peer device
 * list would be an E2EE correctness hazard (a device on an unfetched
 * "page 2" would silently never receive fanned-out messages). Devices per
 * user is small in practice (unlike e.g. a stream's viewer roster), so a
 * flat capped list is both correct and sufficient; MAX_PEER_DEVICES
 * exists purely as a defensive ceiling against a pathological account,
 * matching devicesListQuerySchema's existing pageSize cap of 100.
 */
const MAX_PEER_DEVICES = 100;

async function listActiveDevices(userId: string): Promise<PeerDeviceRow[]> {
  const result = await pool.query<PeerDeviceRow>(
    `SELECT d.device_id, d.status, b.signing_identity_public_key, b.identity_public_key
     FROM devices d
     LEFT JOIN prekey_bundles b ON b.user_id = d.user_id AND b.device_id = d.device_id
     WHERE d.user_id = $1 AND d.status = 'active'
     ORDER BY d.registered_at DESC
     LIMIT $2`,
    [userId, MAX_PEER_DEVICES],
  );
  return result.rows;
}

async function logDeviceAudit(
  userId: string,
  deviceId: string,
  action: string,
  actorUserId: string | undefined,
  metadata: Record<string, unknown> = {},
): Promise<void> {
  await pool.query(
    `INSERT INTO device_audit_logs (user_id, device_id, action, actor_user_id, metadata)
     VALUES ($1, $2, $3, $4, $5::jsonb)`,
    [userId, deviceId, action, actorUserId ?? null, JSON.stringify(metadata)],
  );
  // Signaling Phase 5: this event already gets a durable Postgres row
  // (device_audit_logs, above) — this structured log line is additive,
  // for log-based filtering/alerting tools that don't query Postgres
  // directly. `hasDurableRecord: true` documents that distinction — see
  // logger.ts's `logAudit` doc comment.
  logAudit(`device_${action}`, { userId, deviceId, actorUserId, ...metadata }, true);
}

/**
 * Rotates a device's signed prekey: logs the OLD key's timing metadata
 * (never its bytes) to `key_rotation_history`, then overwrites
 * `prekey_bundles` with the new signed prekey + a fresh validity window,
 * and sets `signed_prekey_grace_period_ends_at` to mark how long the
 * NOW-REPLACED key should still be treated as acceptable elsewhere (e.g. by
 * a future X3DH implementation reconciling an in-flight handshake started
 * just before this rotation) — this column is intentionally reset to NULL
 * again by the NEXT rotation once its grace window is no longer relevant.
 */
async function rotateSignedPrekey(
  userId: string,
  deviceId: string,
  newSignedPrekey: string,
  newSignature: string,
  reason: string | undefined,
): Promise<{ ok: true } | { ok: false }> {
  const client = await pool.connect();
  try {
    await client.query("BEGIN");
    const result = await client.query(
      `SELECT signed_prekey_created_at, signed_prekey_expires_at
       FROM prekey_bundles WHERE user_id = $1 AND device_id = $2 FOR UPDATE`,
      [userId, deviceId],
    );
    const row = result.rows[0];
    if (!row) {
      await client.query("ROLLBACK");
      return { ok: false };
    }

    const now = new Date();
    const graceDeadline = new Date(now.getTime() + SIGNED_PREKEY_GRACE_PERIOD_MS);
    const newExpiresAt = new Date(now.getTime() + SIGNED_PREKEY_VALIDITY_MS);

    await client.query(
      `INSERT INTO key_rotation_history (user_id, device_id, reason, previous_key_created_at, previous_key_expires_at)
       VALUES ($1, $2, $3, $4, $5)`,
      [userId, deviceId, reason ?? null, row.signed_prekey_created_at, row.signed_prekey_expires_at],
    );

    await client.query(
      `UPDATE prekey_bundles
       SET signed_prekey = $3,
           signed_prekey_signature = $4,
           signed_prekey_created_at = $5,
           signed_prekey_expires_at = $6,
           signed_prekey_grace_period_ends_at = $7,
           updated_at = now()
       WHERE user_id = $1 AND device_id = $2`,
      [userId, deviceId, newSignedPrekey, newSignature, now, newExpiresAt, graceDeadline],
    );

    await client.query("COMMIT");
    return { ok: true };
  } catch (err) {
    await client.query("ROLLBACK");
    throw err;
  } finally {
    client.release();
  }
}

// -----------------------------------------------------------------------------
// HTTP key-registry rate limiter: a continuously-refilling token bucket per
// client key, configured for `config.rateLimitMaxRequests` tokens
// refilling over `config.rateLimitWindowMs` (defaults: 10 tokens /
// 60,000ms).
//
// Unlike a fixed-window counter (which can allow a burst of up to 2x the
// limit right at a window boundary), a token bucket refills gradually and
// continuously, so the maximum burst at any instant is bounded by the
// bucket's capacity (config.rateLimitMaxRequests), regardless of timing.
//
// Backed by the shared Redis-backed `TokenBucketRateLimiter`
// (src/ratelimit/tokenBucket.ts) instead of an in-memory Map, so the limit
// is enforced correctly across every ECS instance rather than per-process.
// Its own `keyPrefix` ("http-keyregistry") keeps its Redis keys separate
// from the WS rate limiters, which use the same class with different
// prefixes. All new E1 routes reuse this SAME limiter instance/prefix —
// no new rate-limit tier was introduced for them.
// -----------------------------------------------------------------------------

const httpRateLimiter = new TokenBucketRateLimiter("http-keyregistry");

/**
 * Fix round 4 (SYS-B03): limits are keyed on the signed-in user, never on
 * the client-supplied X-Forwarded-For header (rotating it used to reset
 * the limit). Every route below runs requireJwtAuth BEFORE its limiter,
 * so `req.authUser` is always set here; the socket address is only a
 * fallback.
 */
function getClientKey(req: Request): string {
  if (req.authUser) return `user:${req.authUser.userId}`;
  return `ip:${req.socket.remoteAddress || "anonymous"}`;
}

function rateLimiterMiddleware(req: Request, res: Response, next: NextFunction): void {
  const clientKey = getClientKey(req);
  httpRateLimiter
    .consume(clientKey, { max: config.rateLimitMaxRequests, windowMs: config.rateLimitWindowMs })
    .then((allowed) => {
      if (!allowed) {
        logWarn("Rate limit exceeded", { clientKey, path: req.path });
        res.status(429).json({
          success: false,
          error: `Too many requests. Rate limit is ${config.rateLimitMaxRequests} requests per ${config.rateLimitWindowMs / 1000} seconds.`,
        });
        return;
      }
      next();
    })
    .catch(next);
}

/**
 * Group messages Part 2: sending to a group needs a prekey bundle for every
 * member device the first time, and a device list for every member — the
 * generic 10-per-minute IP limit above made a group's first message fail
 * with 429 after a handful of members. These two read routes get their own,
 * roomier bucket (env RATE_LIMIT_KEY_LOOKUP_MAX / _WINDOW_MS, default
 * 300 per 60s per client IP), still enforced across instances.
 */
const lookupRateLimiter = new TokenBucketRateLimiter("http-keylookup");
function lookupRateLimiterMiddleware(req: Request, res: Response, next: NextFunction): void {
  const rule = config.keyLookupRateLimit;
  lookupRateLimiter
    .consume(getClientKey(req), rule)
    .then((allowed) => {
      if (!allowed) {
        res.status(429).json({ success: false, error: `Too many requests. Rate limit is ${rule.max} requests per ${rule.windowMs / 1000} seconds.` });
        return;
      }
      next();
    })
    .catch(next);
}

/**
 * Fix round 4 (SYS-B03): fetching someone's prekey bundle uses up one of
 * their one-time prekeys, so each (caller, target) pair gets its own
 * small bucket on top of the caller's overall lookup limit.
 */
const bundlePerTargetLimiter = new TokenBucketRateLimiter("http-keybundle-target");

function sendKeyValidationError(res: Response, issue: { path: (string | number)[]; message: string } | undefined): void {
  res.status(400).json({
    success: false,
    error: issue ? `${issue.path.join(".") || "body"}: ${issue.message}` : "Invalid request body",
  });
}

/** Shared handling for the "wrote to a device_id that isn't registered" case. */
function handleDeviceNotRegistered(err: unknown, res: Response, next: NextFunction): void {
  if (err instanceof IdentityKeyChangedError) {
    res.status(409).json({ success: false, code: "IDENTITY_KEY_CHANGED", error: err.message });
    return;
  }
  if (err instanceof DeviceNotRegisteredError) {
    res.status(400).json({
      success: false,
      error: `${err.message}. Call POST /devices/register for this deviceId first, or omit deviceId to use the default device.`,
    });
    return;
  }
  next(err);
}

// -----------------------------------------------------------------------------
// Routes
//
// Every handler below delegates the actual query to the async storage
// functions above and forwards any error to `next(err)`, which lands in the
// shared centralizedErrorHandler (src/middleware/errorHandler.ts, unchanged)
// mounted in server.ts. A raw Postgres error is never serialized directly
// into a response.
// -----------------------------------------------------------------------------

const keyRegistryRouter = Router();

// ---- Pre-E1 routes: unchanged request/response shape, now device-aware ----

keyRegistryRouter.post(
  "/register-key",
  requireJwtAuth,
  rateLimiterMiddleware,
  (req: Request, res: Response, next: NextFunction) => {
    const userId = req.authUser!.userId;
    const parsed = registerKeySchema.safeParse(req.body);
    if (!parsed.success) {
      logWarn("register-key validation failed", { userId, reason: parsed.error.issues[0]?.message });
      sendKeyValidationError(res, parsed.error.issues[0]);
      return;
    }
    const { publicKey, deviceId } = parsed.data;
    const resolvedDeviceId = resolveDeviceId(userId, deviceId);

    setPublicKey(userId, resolvedDeviceId, publicKey)
      .then(() => {
        logAudit("public_key_registered", { actorUserId: userId, deviceId: resolvedDeviceId }, true);
        res.json({ success: true, message: `Public key for '${userId}' registered successfully` });
      })
      .catch((err: unknown) => handleDeviceNotRegistered(err, res, next));
  },
);

keyRegistryRouter.post(
  "/keys/bundle",
  requireJwtAuth,
  rateLimiterMiddleware,
  (req: Request, res: Response, next: NextFunction) => {
    const userId = req.authUser!.userId;
    const parsed = keysBundleSchema.safeParse(req.body);
    if (!parsed.success) {
      logWarn("keys/bundle validation failed", { userId, reason: parsed.error.issues[0]?.message });
      sendKeyValidationError(res, parsed.error.issues[0]);
      return;
    }
    const { bundle, deviceId } = parsed.data;

    // Fix round 4 (SYS-B03): same check as POST /devices/register — the
    // signed prekey must really be signed by the submitted signing key.
    if (!verifyEd25519Signature(bundle.signingIdentityPublicKey, bundle.signedPrekey, bundle.signedPreKeySignature)) {
      logWarn("keys/bundle signature verification failed", { userId });
      res.status(400).json({ success: false, error: "Signed prekey signature verification failed" });
      return;
    }

    const storedBundle: StoredBundle = {
      identityPublicKey: bundle.identityPublicKey,
      signingIdentityPublicKey: bundle.signingIdentityPublicKey,
      signedPrekey: bundle.signedPrekey,
      signedPreKeySignature: bundle.signedPreKeySignature,
      oneTimePrekeys: bundle.oneTimePrekeys,
    };
    const resolvedDeviceId = resolveDeviceId(userId, deviceId);

    setBundle(userId, resolvedDeviceId, storedBundle)
      .then(() => {
        logAudit("prekey_bundle_set", { actorUserId: userId, deviceId: resolvedDeviceId, oneTimePrekeys: storedBundle.oneTimePrekeys.length }, true);
        res.json({ success: true, message: `Prekey bundle for '${userId}' registered successfully` });
      })
      .catch((err: unknown) => handleDeviceNotRegistered(err, res, next));
  },
);

keyRegistryRouter.get("/keys/bundle/:userId", requireJwtAuth, lookupRateLimiterMiddleware, (req: Request, res: Response, next: NextFunction) => {
  const { userId } = req.params;
  const deviceId = resolveDeviceId(userId, req.query.deviceId);
  const callerUserId = req.authUser!.userId;

  bundlePerTargetLimiter
    .consume(`${callerUserId}:${userId}`, config.keyBundlePerTargetRateLimit)
    .then((allowed) => {
      if (!allowed) {
        logWarn("keys/bundle per-target rate limit exceeded", { callerUserId, userId });
        res.status(429).json({ success: false, error: "Too many requests for this person's keys. Try again in a minute." });
        return undefined;
      }
      return consumeOneTimePrekey(userId, deviceId).then((consumed) => ({ consumed }));
    })
    .then((result) => {
      if (!result) return;
      const { consumed } = result;
      if (!consumed) {
        logWarn("keys/bundle lookup failed", { userId, deviceId, reason: "bundle not found" });
        res.status(404).json({ success: false, error: `Prekey bundle not found for user '${userId}'` });
        return;
      }

      const { bundle, oneTimePrekey } = consumed;
      res.json({
        userId,
        bundle: {
          identityPublicKey: bundle.identityPublicKey,
          signingIdentityPublicKey: bundle.signingIdentityPublicKey,
          signedPrekey: bundle.signedPrekey,
          signedPreKeySignature: bundle.signedPreKeySignature,
          oneTimePrekey,
        },
      });
    })
    .catch(next);
});

keyRegistryRouter.post(
  "/keys/replenish",
  requireJwtAuth,
  rateLimiterMiddleware,
  (req: Request, res: Response, next: NextFunction) => {
    const userId = req.authUser!.userId;
    const parsed = keysReplenishSchema.safeParse(req.body);
    if (!parsed.success) {
      logWarn("keys/replenish validation failed", { userId, reason: parsed.error.issues[0]?.message });
      sendKeyValidationError(res, parsed.error.issues[0]);
      return;
    }
    const { oneTimePrekeys, deviceId } = parsed.data;
    const resolvedDeviceId = resolveDeviceId(userId, deviceId);

    appendOneTimePrekeys(userId, resolvedDeviceId, oneTimePrekeys)
      .then((totalOneTimePrekeys) => {
        if (totalOneTimePrekeys === undefined) {
          logWarn("keys/replenish failed", { userId, reason: "no existing bundle" });
          res.status(404).json({ success: false, error: `No existing bundle registered for user '${userId}'` });
          return;
        }
        if (totalOneTimePrekeys === "too_many") {
          res.status(400).json({
            success: false,
            error: `A device can hold at most ${config.maxStoredOneTimePrekeys} one-time prekeys.`,
          });
          return;
        }

        logAudit("one_time_prekeys_added", { actorUserId: userId, deviceId: resolvedDeviceId, added: oneTimePrekeys.length }, true);
        res.json({ success: true, totalOneTimePrekeys });
      })
      .catch(next);
  },
);

keyRegistryRouter.get("/key/:userId", requireJwtAuth, rateLimiterMiddleware, (req: Request, res: Response, next: NextFunction) => {
  const { userId } = req.params;
  const deviceId = resolveDeviceId(userId, req.query.deviceId);

  getPublicKey(userId, deviceId)
    .then((publicKey) => {
      if (!publicKey) {
        logWarn("key lookup failed", { userId, deviceId, reason: "public key not found" });
        res.status(404).json({ success: false, error: `Public key not found for user '${userId}'` });
        return;
      }

      res.json({ userId, publicKey });
    })
    .catch(next);
});

// ---- E1 routes: devices + key rotation ----

keyRegistryRouter.post(
  "/devices/register",
  requireJwtAuth,
  rateLimiterMiddleware,
  (req: Request, res: Response, next: NextFunction) => {
    const parsed = deviceRegisterSchema.safeParse(req.body);
    if (!parsed.success) {
      const issue = parsed.error.issues[0];
      logWarn("devices/register validation failed", { reason: issue?.message });
      res.status(400).json({
        success: false,
        error: issue ? `${issue.path.join(".") || "body"}: ${issue.message}` : "Invalid request body",
      });
      return;
    }

    const userId = req.authUser!.userId;
    const {
      deviceId,
      deviceName,
      deviceType,
      platform,
      signingIdentityPublicKey,
      identityPublicKey,
      signedPrekey,
      oneTimePrekeys,
    } = parsed.data;

    // The server NEVER generates keys — it only verifies that the
    // submitted signed prekey was actually signed by the submitted
    // signing identity key.
    if (!verifyEd25519Signature(signingIdentityPublicKey, signedPrekey.publicKey, signedPrekey.signature)) {
      logWarn("devices/register signature verification failed", { userId, deviceId });
      res.status(400).json({ success: false, error: "Signed prekey signature verification failed" });
      return;
    }

    (async () => {
      const device = await upsertDevice(userId, deviceId, deviceName, deviceType, platform, Number(req.authUser!.claims.iat));
      if (device.revoked) {
        logWarn("devices/register revoked device with an older sign-in", { userId, deviceId });
        res.status(403).json({ success: false, code: "DEVICE_REVOKED", error: "This device was signed out. Please sign in again." });
        return;
      }
      if (!device.owned) {
        logWarn("devices/register device id belongs to another account", { userId, deviceId });
        res.status(409).json({ success: false, code: "DEVICE_ID_TAKEN", error: "This device id is already in use. Please reinstall or clear app data." });
        return;
      }

      const storedBundle: StoredBundle = {
        identityPublicKey,
        signingIdentityPublicKey,
        signedPrekey: signedPrekey.publicKey,
        signedPreKeySignature: signedPrekey.signature,
        oneTimePrekeys,
      };
      // Safety numbers round 1: an ACTIVE device can't swap its identity
      // keys. A first registration, or a device coming back after it was
      // signed out (isNew, which also sends the new-device notice), may
      // bring new keys.
      try {
        await setBundle(userId, deviceId, storedBundle, { allowIdentityChange: device.isNew });
      } catch (err) {
        if (err instanceof IdentityKeyChangedError) {
          logWarn("devices/register identity key change refused", { userId, deviceId });
          await logDeviceAudit(userId, deviceId, "identity_key_change_refused", userId, {});
          res.status(409).json({
            success: false,
            code: "IDENTITY_KEY_CHANGED",
            error: "This device already has other keys. Sign in again as a new device.",
          });
          return;
        }
        throw err;
      }
      // Keep the simpler public_keys table (pre-E1) populated too, for
      // callers still using GET /key/:userId — it tracks this device's
      // signing identity key.
      await setPublicKey(userId, deviceId, signingIdentityPublicKey);

      await bindDeviceSession(userId, deviceId, sessionKeyOf(req.authUser!.claims));
      await logDeviceAudit(userId, deviceId, "registered", userId, { deviceType, platform });
      if (device.isNew) {
        await notifyNewDevice(userId, deviceId, deviceName, platform).catch((err: unknown) => {
          logWarn("new-device notice failed", { userId, error: err instanceof Error ? err.message : String(err) });
        });
      }

      logInfo("Device registered", { userId, deviceId });
      res.json({ success: true, message: `Device '${deviceId}' registered successfully for user '${userId}'` });
    })().catch(next);
  },
);

keyRegistryRouter.post(
  "/devices/revoke",
  requireJwtAuth,
  rateLimiterMiddleware,
  (req: Request, res: Response, next: NextFunction) => {
    const parsed = deviceRevokeSchema.safeParse(req.body);
    if (!parsed.success) {
      const issue = parsed.error.issues[0];
      logWarn("devices/revoke validation failed", { reason: issue?.message });
      res.status(400).json({
        success: false,
        error: issue ? `${issue.path.join(".") || "body"}: ${issue.message}` : "Invalid request body",
      });
      return;
    }

    const userId = req.authUser!.userId;
    const { deviceId, reason } = parsed.data;

    (async () => {
      const { found, sessionKey } = await revokeDeviceRow(userId, deviceId);
      if (!found) {
        logWarn("devices/revoke failed", { userId, deviceId, reason: "device not found" });
        res.status(404).json({ success: false, error: `Device '${deviceId}' not found for user '${userId}'` });
        return;
      }

      // Fix round 4 (TRM-B01): revoking a device used to only change its
      // label. Now the sign-in it last used stops working and its open
      // sockets close.
      if (sessionKey) {
        await revokeSession(userId, sessionKey, "device_revoked");
        await closeSessionSockets(userId, sessionKey);
      }
      await logDeviceAudit(userId, deviceId, "revoked", userId, { ...(reason ? { reason } : {}), sessionEnded: !!sessionKey });

      logInfo("Device revoked", { userId, deviceId });
      res.json({ success: true, message: `Device '${deviceId}' revoked successfully` });
    })().catch(next);
  },
);

keyRegistryRouter.get(
  "/devices",
  requireJwtAuth,
  lookupRateLimiterMiddleware,
  (req: Request, res: Response, next: NextFunction) => {
    const parsed = devicesListQuerySchema.safeParse(req.query);
    if (!parsed.success) {
      const issue = parsed.error.issues[0];
      logWarn("devices list validation failed", { reason: issue?.message });
      res.status(400).json({
        success: false,
        error: issue ? `${issue.path.join(".") || "query"}: ${issue.message}` : "Invalid query parameters",
      });
      return;
    }

    const userId = req.authUser!.userId;
    const { page, pageSize } = parsed.data;

    listDevices(userId, page, pageSize)
      .then(({ devices, total }) => {
        res.json({
          success: true,
          devices: devices.map((d) => ({
            deviceId: d.device_id,
            deviceName: d.device_name,
            deviceType: d.device_type,
            platform: d.platform,
            registeredAt: d.registered_at,
            lastSeenAt: d.last_seen_at,
            status: d.status,
          })),
          page,
          pageSize,
          total,
        });
      })
      .catch(next);
  },
);

/**
 * Signaling Phase 6: PEER-scoped device listing — deliberately a DIFFERENT
 * route from "/devices" above, not a query-param variant of it, so the
 * self-scoped and peer-scoped response shapes can never accidentally
 * converge (self gets full metadata; peer gets deviceId + status only —
 * see listActiveDevices's doc comment on why that's a separate query, not
 * a flag).
 *
 * requireJwtAuth only — same as this file's other peer-scoped-by-:userId
 * routes (GET /keys/bundle/:userId, GET /key/:userId), which already let
 * any authenticated user fetch another user's public key material /
 * consume their one-time prekeys with no relationship/contact check.
 * Deliberately NOT adding a relationship check here either, for
 * consistency with that existing precedent: gating "which deviceIds
 * exist" behind a contact check while the ACTUAL key material one
 * (deviceId, then GET /keys/bundle/:userId?deviceId=...) call away is
 * already ungated would be security theater, not real protection — and
 * this route discloses much less (an opaque deviceId + status, no
 * metadata) than that already-open endpoint does. If main-app wants to
 * restrict who can discover whose devices, that's a relationship/contact
 * check belonging in main-app's own authorization layer (or a future,
 * deliberately-scoped signaling-side change to ALL of this file's
 * peer-scoped routes together, not just this one) — not something to
 * bolt onto one new route while leaving the rest of this file's identical
 * pattern untouched.
 */
/**
 * Group messages Part 2: active device ids for many users in ONE request
 * (a group sender needs every member's devices). Same exposure as
 * GET /devices/:userId (device ids only, active only), just batched.
 *   POST /devices/lookup {userIds: string[1..256]} -> {devices: {[userId]: deviceId[]}}
 */
// POST /devices/me/seen {deviceId} — Devices & Sessions: "this device was
// used just now". The app calls it once when it opens, so "Last seen" is real
// and the daily stale-devices job (jobs/staleDevicesJob.ts) only retires
// devices nobody uses any more. Only ever touches YOUR OWN device.
const deviceSeenLimiter = new TokenBucketRateLimiter("http-device-seen");
keyRegistryRouter.post("/devices/me/seen", requireJwtAuth, (req: Request, res: Response, next: NextFunction) => {
  const userId = req.authUser!.userId;
  const deviceId = typeof req.body?.deviceId === "string" ? req.body.deviceId.trim() : "";
  if (!/^[A-Za-z0-9_.:-]{1,128}$/.test(deviceId)) {
    res.status(400).json({ success: false, error: "deviceId is required" });
    return;
  }
  (async () => {
    if (!(await deviceSeenLimiter.consume(userId, { max: 20, windowMs: 60_000 }))) {
      res.status(429).json({ success: false, error: "Too many requests." });
      return;
    }
    const r = await pool.query(
      // A device the stale job retired comes back to life when it's used again
      // (a device YOU revoked stays revoked).
      // Fix round 4 (TRM-B01): also remembers which sign-in this device is
      // using, so revoking the device can end it.
      `UPDATE devices SET last_seen_at = now(), status = 'active', session_key = COALESCE($3, session_key)
       WHERE device_id = $1 AND user_id = $2 AND status IN ('active', 'deactivated')`,
      [deviceId, userId, sessionKeyOf(req.authUser!.claims) ?? null],
    );
    res.status(200).json({ success: true, updated: (r.rowCount ?? 0) > 0 });
  })().catch(next);
});

keyRegistryRouter.post("/devices/lookup", requireJwtAuth, lookupRateLimiterMiddleware, (req: Request, res: Response, next: NextFunction) => {
  const raw = (req.body as { userIds?: unknown })?.userIds;
  const ids = Array.isArray(raw) ? Array.from(new Set(raw)) : [];
  if (ids.length === 0 || ids.length > 256 || !ids.every((id) => userIdSchema.safeParse(id).success)) {
    res.status(400).json({ success: false, error: "userIds must be 1-256 valid user ids" });
    return;
  }
  pool
    .query<{ user_id: string; device_id: string }>(
      `SELECT user_id, device_id FROM devices WHERE user_id = ANY($1) AND status = 'active' ORDER BY registered_at DESC`,
      [ids],
    )
    .then((r) => {
      const devices: Record<string, string[]> = Object.fromEntries((ids as string[]).map((id) => [id, [] as string[]]));
      for (const row of r.rows) if (devices[row.user_id].length < MAX_PEER_DEVICES) devices[row.user_id].push(row.device_id);
      res.json({ success: true, devices });
    })
    .catch(next);
});

keyRegistryRouter.get(
  "/devices/:userId",
  requireJwtAuth,
  lookupRateLimiterMiddleware,
  (req: Request, res: Response, next: NextFunction) => {
    const parsed = userIdSchema.safeParse(req.params.userId);
    if (!parsed.success) {
      logWarn("peer devices list validation failed", { reason: parsed.error.issues[0]?.message });
      res.status(400).json({ success: false, error: "userId contains invalid characters or is too long" });
      return;
    }
    const userId = parsed.data;

    // No existence check: a userId with zero active devices (never
    // registered one, or all revoked) is a normal, expected state for a
    // fan-out caller, not an error — 200 with an empty array lets it fall
    // out of the caller's fan-out loop naturally, rather than forcing a
    // 404 special case for "nothing to encrypt for."
    listActiveDevices(userId)
      .then((devices) => {
        res.json({
          success: true,
          userId,
          // Safety numbers round 1: each device's PUBLIC identity keys, so
          // the app can work out a chat's safety number from one request.
          // The same keys are already public through GET /keys/bundle/:userId.
          devices: devices.map((d) => ({
            deviceId: d.device_id,
            status: d.status,
            signingIdentityPublicKey: d.signing_identity_public_key,
            identityPublicKey: d.identity_public_key,
          })),
        });
      })
      .catch(next);
  },
);

keyRegistryRouter.post(
  "/keys/rotate",
  requireJwtAuth,
  rateLimiterMiddleware,
  (req: Request, res: Response, next: NextFunction) => {
    const parsed = keysRotateSchema.safeParse(req.body);
    if (!parsed.success) {
      const issue = parsed.error.issues[0];
      logWarn("keys/rotate validation failed", { reason: issue?.message });
      res.status(400).json({
        success: false,
        error: issue ? `${issue.path.join(".") || "body"}: ${issue.message}` : "Invalid request body",
      });
      return;
    }

    const userId = req.authUser!.userId;
    const { deviceId, signedPrekey, reason } = parsed.data;

    (async () => {
      // Verify against the signing identity key already on file for this
      // device — never a signing key supplied fresh in this request, since
      // that would let anyone "rotate" a key by asserting a new signer.
      const signingIdentityPublicKey = await getSigningIdentityPublicKey(userId, deviceId);
      if (!signingIdentityPublicKey) {
        res.status(404).json({ success: false, error: `No prekey bundle registered for device '${deviceId}'` });
        return;
      }

      if (!verifyEd25519Signature(signingIdentityPublicKey, signedPrekey.publicKey, signedPrekey.signature)) {
        logWarn("keys/rotate signature verification failed", { userId, deviceId });
        res.status(400).json({ success: false, error: "Signed prekey signature verification failed" });
        return;
      }

      const result = await rotateSignedPrekey(userId, deviceId, signedPrekey.publicKey, signedPrekey.signature, reason);
      if (!result.ok) {
        res.status(404).json({ success: false, error: `No prekey bundle registered for device '${deviceId}'` });
        return;
      }

      logInfo("Signed prekey rotated", { userId, deviceId });
      res.json({ success: true, message: `Signed prekey for device '${deviceId}' rotated successfully` });
    })().catch(next);
  },
);

export { keyRegistryRouter, getPublicKeyRegistrySize };
