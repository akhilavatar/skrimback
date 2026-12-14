// -----------------------------------------------------------------------------
// Distributed connection registry (Signaling Phase 2).
//
// EXTENDS (does not replace) the existing per-instance LOCAL `clients` /
// `localRoomMembers` maps in src/redis/roomState.ts with a Redis-backed
// record per WebSocket connection, so any instance — or a future
// operational-visibility tool — can answer "which connections exist right
// now, for which user/device, on which instance, in which room" without
// asking every instance individually.
//
// Not the same thing as `src/ws/connectionRegistry.ts` (the existing
// per-instance in-memory per-user CONCURRENT CONNECTION COUNT limiter used
// at the WS upgrade stage, unrelated and unchanged) — that module answers
// "how many connections does this user have on THIS instance right now?"
// for abuse-prevention purposes; this module answers "what connections
// exist, anywhere, and what do we know about each one?" for observability.
//
// This is purely additive bookkeeping. It does not change any current
// relay/join/leave behavior — nothing in server.ts's message-handling path
// reads from this registry today; that path's own per-device routing
// (Signaling Phase 6) is built directly on roomState.ts's
// connectionId-keyed `room:{roomId}:members` hash instead, which already
// carries deviceId per entry. This registry remains for:
//   - Phase 5 operational visibility (e.g. an ops view of live
//     connections across all instances, independent of room membership).
//
// Key: `connection:{connectionId}` -> Redis HASH with fields `userId`,
// `deviceId` (omitted entirely if not available from the auth context),
// `roomId` (present only while the connection has joined a room),
// `serverInstance` (the owning instance's INSTANCE_ID), `connectedAt`,
// `lastHeartbeatAt`. TTL tied to the heartbeat interval (same story as
// src/redis/presence.ts) and refreshed on every heartbeat/room change, so
// an instance that crashes without a clean disconnect leaves behind a
// record that self-expires instead of lingering in Redis forever.
// -----------------------------------------------------------------------------

import { redis } from "./client.js";
import { config } from "../config.js";
import { logError } from "../logger.js";

export interface ConnectionRegistration {
  connectionId: string;
  userId: string;
  /** Omitted (not written at all) when not available from the auth context. */
  deviceId?: string;
  serverInstance: string;
}

export interface ConnectionRecord {
  connectionId: string;
  userId: string;
  deviceId?: string;
  roomId?: string;
  serverInstance: string;
  connectedAt: string;
  lastHeartbeatAt: string;
}

function connectionKey(connectionId: string): string {
  return `connection:${connectionId}`;
}

/** Same TTL story as src/redis/presence.ts: a couple of heartbeat cycles. */
function connectionTtlSeconds(): number {
  return Math.max(5, Math.ceil((config.wsHeartbeatIntervalMs * 2) / 1000));
}

/** Call once, right when a WebSocket connection is accepted (before any `join`). */
export async function registerConnection(registration: ConnectionRegistration): Promise<void> {
  const now = new Date().toISOString();
  const key = connectionKey(registration.connectionId);
  const fields: Record<string, string> = {
    connectionId: registration.connectionId,
    userId: registration.userId,
    serverInstance: registration.serverInstance,
    connectedAt: now,
    lastHeartbeatAt: now,
  };
  if (registration.deviceId) {
    fields.deviceId = registration.deviceId;
  }

  try {
    // Signaling Phase 6: pipelined into one round trip (was two).
    await redis.pipeline().hset(key, fields).expire(key, connectionTtlSeconds()).exec();
  } catch (err) {
    logError("Failed to register connection in Redis", {
      connectionId: registration.connectionId,
      userId: registration.userId,
      message: err instanceof Error ? err.message : String(err),
    });
  }
}

/** Call on every heartbeat (WS ping/pong AND/OR an app-level "heartbeat" message) to keep the record alive. */
export async function touchConnectionHeartbeat(connectionId: string): Promise<void> {
  const key = connectionKey(connectionId);
  try {
    // Signaling Phase 6: pipelined into one round trip (was two).
    await redis.pipeline().hset(key, "lastHeartbeatAt", new Date().toISOString()).expire(key, connectionTtlSeconds()).exec();
  } catch (err) {
    logError("Failed to update connection heartbeat in Redis", {
      connectionId,
      message: err instanceof Error ? err.message : String(err),
    });
  }
}

/** Call on room join (`roomId` set) and room leave (`roomId` undefined). */
export async function setConnectionRoom(connectionId: string, roomId: string | undefined): Promise<void> {
  const key = connectionKey(connectionId);
  try {
    // Signaling Phase 6: pipelined into one round trip (was two).
    const pipeline = redis.pipeline();
    if (roomId) {
      pipeline.hset(key, "roomId", roomId);
    } else {
      pipeline.hdel(key, "roomId");
    }
    pipeline.expire(key, connectionTtlSeconds());
    await pipeline.exec();
  } catch (err) {
    logError("Failed to update connection room in Redis", {
      connectionId,
      roomId,
      message: err instanceof Error ? err.message : String(err),
    });
  }
}

/** Call on a clean WS disconnect. */
export async function removeConnection(connectionId: string): Promise<void> {
  try {
    await redis.del(connectionKey(connectionId));
  } catch (err) {
    logError("Failed to remove connection from Redis", {
      connectionId,
      message: err instanceof Error ? err.message : String(err),
    });
  }
}

/** Reads a single connection record. Not called from any current relay/join/leave path — for future operational tooling (Phase 5). */
export async function getConnection(connectionId: string): Promise<ConnectionRecord | undefined> {
  try {
    const raw = await redis.hgetall(connectionKey(connectionId));
    if (!raw || Object.keys(raw).length === 0) return undefined;
    return {
      connectionId: raw.connectionId,
      userId: raw.userId,
      deviceId: raw.deviceId || undefined,
      roomId: raw.roomId || undefined,
      serverInstance: raw.serverInstance,
      connectedAt: raw.connectedAt,
      lastHeartbeatAt: raw.lastHeartbeatAt,
    };
  } catch (err) {
    logError("Failed to read connection from Redis", {
      connectionId,
      message: err instanceof Error ? err.message : String(err),
    });
    return undefined;
  }
}
