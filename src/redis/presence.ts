// -----------------------------------------------------------------------------
// Redis-backed user presence (Signaling Phase 2).
//
// Separate from room MEMBERSHIP (src/redis/roomState.ts) — presence tracks
// a user's overall availability, independent of which (if any) room
// they're currently in.
//
// Key: `presence:{userId}` -> JSON {status, updatedAt, instanceId}, with a
// TTL tied to the heartbeat interval (config.wsHeartbeatIntervalMs). If
// nothing refreshes that TTL, the key simply expires — read back as
// "offline" implicitly, since there's no separate row to flip to
// not-online. This is a deliberate design choice: no separate
// offline-detection job is needed anywhere in this codebase — the absence
// of the key IS "offline".
//
// Status transitions this module supports (callers decide WHEN to invoke
// these — see src/server.ts for the actual call sites):
//   - "online": set on WS connect.
//   - "in_call": set when a user joins a room (this signaling server's
//     rooms are call/streaming rooms — see server.ts's handleJoin).
//   - "busy" / "away": set on an explicit client-sent "presence-update"
//     message (src/validators/messageSchemas.ts) — the only two statuses
//     a client can request directly; "online"/"in_call"/"offline" are all
//     server-driven and never accepted from the wire.
//   - "offline": never written explicitly by this module — it's the
//     ABSENCE of a `presence:{userId}` key (natural TTL expiry on
//     disconnect or heartbeat timeout). `clearPresence` exists for
//     completeness but isn't on the critical path of any current call
//     site.
// -----------------------------------------------------------------------------

import { redis, INSTANCE_ID } from "./client.js";
import { config } from "../config.js";
import { logError } from "../logger.js";

export type PresenceStatus = "online" | "offline" | "busy" | "in_call" | "away";

/** The subset of statuses a client is allowed to request directly via a "presence-update" message. */
export const CLIENT_SETTABLE_PRESENCE_STATUSES: ReadonlySet<PresenceStatus> = new Set(["busy", "away"]);

export interface PresenceInfo {
  status: PresenceStatus;
  updatedAt: string; // ISO timestamp; epoch (1970-...) if no record exists.
}

interface PresenceRecord {
  status: PresenceStatus;
  updatedAt: string;
  instanceId: string;
}

const OFFLINE_INFO: PresenceInfo = { status: "offline", updatedAt: new Date(0).toISOString() };

function presenceKey(userId: string): string {
  return `presence:${userId}`;
}

/**
 * TTL for a presence key: a couple of heartbeat cycles — long enough to
 * survive normal gaps between heartbeats (the server pings every
 * `wsHeartbeatIntervalMs`, and a client may also send its own app-level
 * "heartbeat" message on roughly that cadence), short enough that a
 * connection that vanishes without a clean disconnect reads back as
 * "offline" within a bounded, small window rather than lingering.
 */
function presenceTtlSeconds(): number {
  return Math.max(5, Math.ceil((config.wsHeartbeatIntervalMs * 2) / 1000));
}

/** Sets (or overwrites) a user's presence status, with a fresh TTL. */
export async function setPresence(userId: string, status: PresenceStatus): Promise<void> {
  const record: PresenceRecord = {
    status,
    updatedAt: new Date().toISOString(),
    instanceId: INSTANCE_ID,
  };
  try {
    await redis.set(presenceKey(userId), JSON.stringify(record), "EX", presenceTtlSeconds());
  } catch (err) {
    logError("Failed to set presence in Redis", {
      userId,
      status,
      message: err instanceof Error ? err.message : String(err),
    });
  }
}

/**
 * Bumps a user's presence TTL without changing their recorded status — the
 * heartbeat-driven "keep this user's current status alive" signal. A
 * no-op (not an error) if the user currently has no presence record: there
 * is nothing to keep alive, and their next explicit `setPresence` call
 * (typically on their next WS connect) creates one.
 */
export async function refreshPresence(userId: string): Promise<void> {
  try {
    await redis.expire(presenceKey(userId), presenceTtlSeconds());
  } catch (err) {
    logError("Failed to refresh presence TTL in Redis", {
      userId,
      message: err instanceof Error ? err.message : String(err),
    });
  }
}

/**
 * Reads a user's current presence. Returns `{ status: "offline", ... }` if
 * the key doesn't exist (expired or never set) or can't be parsed —
 * "offline" is always a safe default to report rather than surfacing a
 * Redis error to whatever's asking.
 */
export async function getPresence(userId: string): Promise<PresenceInfo> {
  try {
    const raw = await redis.get(presenceKey(userId));
    if (!raw) return OFFLINE_INFO;

    const parsed = JSON.parse(raw) as Partial<PresenceRecord>;
    if (typeof parsed.status !== "string" || typeof parsed.updatedAt !== "string") {
      return OFFLINE_INFO;
    }
    return { status: parsed.status as PresenceStatus, updatedAt: parsed.updatedAt };
  } catch (err) {
    logError("Failed to read presence from Redis", {
      userId,
      message: err instanceof Error ? err.message : String(err),
    });
    return OFFLINE_INFO;
  }
}

/**
 * Explicitly clears a user's presence. Rarely needed — per the module doc
 * above, the normal path is to let a presence key expire naturally — but
 * kept available (e.g. an explicit "sign out everywhere" action might want
 * this) rather than only ever supporting the passive TTL path.
 */
export async function clearPresence(userId: string): Promise<void> {
  try {
    await redis.del(presenceKey(userId));
  } catch (err) {
    logError("Failed to clear presence in Redis", {
      userId,
      message: err instanceof Error ? err.message : String(err),
    });
  }
}
