// -----------------------------------------------------------------------------
// Redis-backed room/session state + cross-instance pub/sub relay (Phase 6c).
//
// Replaces the in-memory `rooms` / `clients` / `lastSequenceMap` Maps that
// used to live directly in server.ts, so multiple ECS instances of this
// service can share room membership and deliver messages to members
// connected to a DIFFERENT instance than the sender.
//
// A WebSocket connection object can't be stored in Redis (or on any
// instance other than the one that accepted it), so state splits into two
// tiers:
//
//   - LOCAL (per-instance, in-memory, never sent to Redis): which sockets
//     THIS instance actually owns, and which of ITS locally-connected users
//     are in which rooms. Used only to know who to call `.send()` on.
//   - SHARED (Redis): room membership itself — `room:{roomId}:members` is a
//     hash of userId -> JSON {role, instanceId}, so ANY instance can answer
//     "who's in this room" and "is this user a member" regardless of which
//     instance actually holds their socket.
//
// Cross-instance delivery uses Redis Pub/Sub: publishing to channel
// `room:{roomId}` reaches every instance that currently has a local member
// of that room subscribed to it. Each instance subscribes to a room's
// channel when its first local member joins that room, and unsubscribes
// when its last local member of that room leaves (see
// subscribeIfNeeded/unsubscribeIfEmpty below).
//
// Published envelopes are tagged with `originInstanceId` (this process's
// INSTANCE_ID). The publishing instance ALSO delivers directly to its own
// local members at publish time (see broadcastToRoom/relayToRoomMember) —
// so when its own publish echoes back via its subscription, it recognizes
// its own `originInstanceId` and skips it, avoiding double-delivery. Other
// instances (different `originInstanceId`) deliver it to their own local
// members.
//
// Signaling Phase 2 addendum (additive only — the mechanics above are
// unchanged): `room:{roomId}:members` now carries a TTL
// (config.roomTtlSeconds), refreshed on every membership write and on any
// broadcast/relay activity in that room, so a room orphaned by a crashed
// instance (no clean leave) self-cleans instead of persisting forever. See
// refreshRoomTtl below.
//
// Signaling Phase 6 (cross-device routing): `room:{roomId}:members` used
// to be keyed by bare userId — one hash field per user, one local socket
// per user (`localUserSockets: Map<userId, WebSocket>`), so a second
// device joining the same room silently overwrote the first device's
// entry, and duplicateJoinGuard.ts actively force-closed the "old"
// connection on every second-device join. That's fixed here by keying
// each membership entry by CONNECTION id instead of userId:
//   - `room:{roomId}:members` is now a hash of connectionId -> JSON
//     {userId, deviceId, role, instanceId}, so multiple devices of the
//     same user each get their own independent entry that can't
//     overwrite one another.
//   - The LOCAL socket map is now `localRoomMembers: Map<roomId,
//     Map<userId, Set<WebSocket>>>` (folding the old separate
//     `localUserSockets` map into it), so `deliverLocally` can fan a
//     broadcast/targeted-relay out to EVERY local device of a userId,
//     not just one.
// Functions that used to do an O(1) `hget`/`hkeys` by userId
// (isRoomMember, getRoomMemberIds, countRoleInRoom, duplicateJoinGuard's
// lookups) now do an `hgetall` + scan instead, since the field key is no
// longer the userId — an accepted cost at this app's room sizes (calls
// cap ~6-8 participants; countRoleInRoom already did a full hgetall
// before this phase, for the same reason: role isn't in the field key
// either).
// -----------------------------------------------------------------------------

import { WebSocket } from "ws";
import { redis, redisSub, INSTANCE_ID } from "./client.js";
import { config } from "../config.js";
import { logError, logWarn } from "../logger.js";
import { timeRedisCommand } from "../metrics/instrumentation.js";
import { activeRooms } from "../metrics/definitions.js";

export type Role = "normal" | "streamer" | "viewer";

export interface ClientInfo {
  roomId: string;
  userId: string;
  deviceId: string;
  role: Role;
  /** This connection's id (see server.ts's connectionMeta) — the Redis hash field key for this entry in room:{roomId}:members. */
  connectionId: string;
}

interface RoomMemberRecord {
  userId: string;
  deviceId: string;
  role: Role;
  instanceId: string;
}

interface PublishedEnvelope {
  originInstanceId: string;
  payload: unknown;
  targetId?: string;
  excludeUserId?: string;
  /**
   * Fix (self-sync): excludes exactly ONE connection (the originating
   * socket), not every connection belonging to a userId — see
   * `deliverLocally`'s doc comment below for why this is a genuinely
   * different, narrower exclusion than `excludeUserId`. Threaded through
   * pub/sub the same way `excludeUserId` already is: harmless on any
   * instance that doesn't happen to own the excluded connection (nothing
   * local matches it there), effective on whichever instance does.
   */
  excludeConnectionId?: string;
}

// -----------------------------------------------------------------------------
// Local (per-instance) state
// -----------------------------------------------------------------------------

const clients = new Map<WebSocket, ClientInfo>();
/**
 * roomId -> userId -> every LOCAL socket that user currently has joined to
 * that room (one per connected device, typically). Replaces the old
 * `localUserSockets: Map<userId, WebSocket>` single-socket map — see this
 * file's Phase 6 module-doc addendum above for why a single socket per
 * userId was the root cause of the one-device-per-user bug.
 */
const localRoomMembers = new Map<string, Map<string, Set<WebSocket>>>();

const SEQ_TTL_SECONDS = 60 * 60; // 1 hour

function roomMembersKey(roomId: string): string {
  return `room:${roomId}:members`;
}

function roomChannel(roomId: string): string {
  return `room:${roomId}`;
}

/**
 * Signaling Phase 2: refreshes the TTL on a room's Redis membership hash.
 * A room orphaned by a crashed instance (no clean leave for any of its
 * members) would otherwise persist in Redis forever — this TTL is the
 * safety net. Called on every membership write (addClientToRoom,
 * removeClientFromRoom) and on any relay/broadcast activity in the room
 * (broadcastToRoom, relayToRoomMember), so an ACTIVE room's TTL keeps
 * getting pushed out while it's in use, and only a truly abandoned room
 * (no join/leave/relay activity for config.roomTtlSeconds) actually
 * expires.
 */
async function refreshRoomTtl(roomId: string): Promise<void> {
  try {
    await redis.expire(roomMembersKey(roomId), config.roomTtlSeconds);
  } catch (err) {
    logError("Failed to refresh room TTL in Redis", {
      roomId,
      message: err instanceof Error ? err.message : String(err),
    });
  }
}

/** Number of rooms this instance currently has at least one local member in — a cheap local counter, not a Redis query. */
export function getLocalActiveRoomCount(): number {
  return localRoomMembers.size;
}

/**
 * Signaling Phase 6 (WebSocket optimization): backpressure handling. Every
 * outgoing message in this codebase funnels through this ONE function
 * (both `send()` and `deliverLocally`'s broadcast loop below), so this is
 * the single natural place to guard against a slow client's send buffer
 * growing unbounded — rather than checking at each of the many call
 * sites that ultimately reach here.
 *
 * `bufferedAmount` (a standard WebSocket property — the number of bytes
 * queued but not yet sent, e.g. because the client's TCP receive window
 * is full) growing past `config.wsMaxBufferedBytes` means this client
 * isn't draining fast enough to keep up with what's being sent to it;
 * rather than letting that queue grow indefinitely (a slow-client memory
 * leak affecting this WHOLE process, not just that one connection), the
 * connection is closed outright. A close (not a silent drop) so the
 * client's own reconnect logic kicks in cleanly, and so the normal
 * close-handler cleanup (Redis state, presence, connection registry) runs
 * exactly as it would for any other disconnect.
 */
function sendToSocket(socket: WebSocket, payload: unknown): void {
  if (socket.readyState !== WebSocket.OPEN) return;

  if (socket.bufferedAmount > config.wsMaxBufferedBytes) {
    logWarn("Closing slow client: send buffer exceeded threshold", {
      bufferedAmount: socket.bufferedAmount,
      thresholdBytes: config.wsMaxBufferedBytes,
    });
    socket.close(1008, "Send buffer exceeded — client too slow to keep up.");
    return;
  }

  socket.send(JSON.stringify(payload));
}

/**
 * Fans a payload out to every LOCAL socket of every (non-excluded, or
 * exactly-targeted) member of a room — i.e. to ALL of a user's connected
 * devices in that room, not just one (Signaling Phase 6). A userId with 3
 * devices joined to the room gets 3 deliveries here, one per device's
 * socket.
 *
 * Fix (self-sync): `excludeUserId` and `excludeConnectionId` are
 * DIFFERENT, independent exclusions, not two names for the same thing —
 * `excludeUserId` skips EVERY socket belonging to that userId (every one
 * of that user's devices in the room), while `excludeConnectionId` skips
 * only the ONE socket whose own `connectionId` matches (looked up via the
 * local `clients` map, the same per-socket metadata `getClientInfo`
 * reads). This is what lets a handler exclude "just the connection that
 * sent this" while still delivering to that same user's OTHER devices —
 * previously impossible with `excludeUserId` alone, which is exactly the
 * self-sync bug this fixes (see server.ts's handleMessageRecall and
 * friends). The two ARE composable (excludeUserId narrows by user first,
 * then excludeConnectionId narrows further within survivors) even though
 * no current call site actually needs both at once.
 */
function deliverLocally(
  roomId: string,
  payload: unknown,
  opts: { targetId?: string; excludeUserId?: string; excludeConnectionId?: string } = {},
): void {
  const userMap = localRoomMembers.get(roomId);
  if (!userMap) return;

  for (const [userId, sockets] of userMap) {
    if (opts.targetId) {
      if (userId !== opts.targetId) continue;
    } else if (opts.excludeUserId && userId === opts.excludeUserId) {
      continue;
    }
    for (const socket of sockets) {
      if (opts.excludeConnectionId && clients.get(socket)?.connectionId === opts.excludeConnectionId) continue;
      sendToSocket(socket, payload);
    }
  }
}

// -----------------------------------------------------------------------------
// Pub/Sub plumbing
// -----------------------------------------------------------------------------

redisSub.on("message", (channel: string, raw: string) => {
  if (!channel.startsWith("room:")) return;
  const roomId = channel.slice("room:".length);

  let envelope: PublishedEnvelope;
  try {
    envelope = JSON.parse(raw) as PublishedEnvelope;
  } catch (err) {
    logError("Failed to parse Redis pub/sub message", {
      channel,
      message: err instanceof Error ? err.message : String(err),
    });
    return;
  }

  // We already delivered this message to our own local members at publish
  // time (see publishToRoom below) — this is just our own publish echoing
  // back through the subscription. Skip it to avoid double-delivery.
  if (envelope.originInstanceId === INSTANCE_ID) return;

  deliverLocally(roomId, envelope.payload, {
    targetId: envelope.targetId,
    excludeUserId: envelope.excludeUserId,
    excludeConnectionId: envelope.excludeConnectionId,
  });
});

async function publishToRoom(
  roomId: string,
  payload: unknown,
  opts: { targetId?: string; excludeUserId?: string; excludeConnectionId?: string } = {},
): Promise<void> {
  const envelope: PublishedEnvelope = { originInstanceId: INSTANCE_ID, payload, ...opts };
  try {
    await timeRedisCommand("publish", () => redis.publish(roomChannel(roomId), JSON.stringify(envelope)));
  } catch (err) {
    logError("Failed to publish to Redis room channel", {
      roomId,
      message: err instanceof Error ? err.message : String(err),
    });
  }
}

async function subscribeIfNeeded(roomId: string): Promise<void> {
  try {
    await redisSub.subscribe(roomChannel(roomId));
  } catch (err) {
    logError("Failed to subscribe to Redis room channel", {
      roomId,
      message: err instanceof Error ? err.message : String(err),
    });
  }
}

async function unsubscribeIfEmpty(roomId: string): Promise<void> {
  try {
    await redisSub.unsubscribe(roomChannel(roomId));
  } catch (err) {
    logError("Failed to unsubscribe from Redis room channel", {
      roomId,
      message: err instanceof Error ? err.message : String(err),
    });
  }
}

// -----------------------------------------------------------------------------
// Public API
//
// Same names/parameters as the pre-Phase-6c in-memory functions in
// server.ts (addClientToRoom, removeClientFromRoom, getRoomMemberIds,
// getClientInfo, countRoleInRoom, getLastSeq, setLastSeq) so call sites
// read the same way as before — they're now async (Redis-backed), so
// callers `await` them, but the shape of "what you pass in / get out" is
// unchanged. `broadcastToRoom` / `relayToRoomMember` / `send` are the new
// pub/sub-aware replacements for the old direct-Map iteration + `.send()`.
// -----------------------------------------------------------------------------

/**
 * @param deviceId Which of userId's devices this connection represents
 * (Signaling Phase 6) — see server.ts's resolveDeviceId for how this is
 * derived, including its legacy-single-device fallback.
 * @param connectionId This connection's id — used as the Redis hash field
 * key so multiple devices of the same userId get independent entries
 * instead of overwriting each other.
 */
export async function addClientToRoom(
  roomId: string,
  userId: string,
  deviceId: string,
  role: Role,
  socket: WebSocket,
  connectionId: string,
): Promise<void> {
  const record: RoomMemberRecord = { userId, deviceId, role, instanceId: INSTANCE_ID };

  try {
    await timeRedisCommand("room_member_join", async () => {
      // Signaling Phase 6: pipelined into one round trip (was two
      // sequential `await`s) — HSET and EXPIRE don't depend on each
      // other's result, so there's no reason to pay two network round
      // trips for them.
      await redis
        .pipeline()
        .hset(roomMembersKey(roomId), connectionId, JSON.stringify(record))
        .expire(roomMembersKey(roomId), config.roomTtlSeconds)
        .exec();
    });
  } catch (err) {
    logError("Failed to add room member in Redis", {
      roomId,
      userId,
      deviceId,
      message: err instanceof Error ? err.message : String(err),
    });
  }

  clients.set(socket, { roomId, userId, deviceId, role, connectionId });

  let userMap = localRoomMembers.get(roomId);
  const wasEmpty = !userMap || userMap.size === 0;
  if (!userMap) {
    userMap = new Map<string, Set<WebSocket>>();
    localRoomMembers.set(roomId, userMap);
  }
  let sockets = userMap.get(userId);
  if (!sockets) {
    sockets = new Set<WebSocket>();
    userMap.set(userId, sockets);
  }
  sockets.add(socket);

  if (wasEmpty) {
    await subscribeIfNeeded(roomId);
    activeRooms.inc();
  }
}

/**
 * Phase 16 addition: `roomNowEmpty` — true if this call's HLEN read (below)
 * found the room's Redis membership hash at zero AFTER this removal, i.e.
 * this was the last connection (of any device, any user, on ANY instance —
 * `room:{roomId}:members` is the shared, cross-instance source of truth)
 * to leave this room. Existing callers (server.ts's handleLeave,
 * duplicateJoinGuard.ts's force-disconnect path) that only destructure the
 * fields they already used (`roomId`, `userId`, etc.) are unaffected by
 * this additive field.
 */
export interface RemovedClientInfo extends ClientInfo {
  roomNowEmpty: boolean;
}

export async function removeClientFromRoom(socket: WebSocket): Promise<RemovedClientInfo | undefined> {
  const info = clients.get(socket);
  if (!info) return undefined;

  clients.delete(socket);

  const userMap = localRoomMembers.get(info.roomId);
  if (userMap) {
    const sockets = userMap.get(info.userId);
    if (sockets) {
      sockets.delete(socket);
      if (sockets.size === 0) userMap.delete(info.userId);
    }
    if (userMap.size === 0) {
      localRoomMembers.delete(info.roomId);
      await unsubscribeIfEmpty(info.roomId);
      activeRooms.dec();
    }
  }

  let roomNowEmpty = false;

  try {
    await timeRedisCommand("room_member_leave", async () => {
      // Signaling Phase 6: HDEL is now keyed by this connection's id, not
      // userId — removing one device's entry no longer touches any other
      // device's entry for the same user. HDEL and HLEN are still
      // pipelined into one round trip — neither depends on the other's
      // result. The subsequent DEL-vs-refresh-TTL branch still needs a
      // separate round trip (its choice depends on HLEN's result), so
      // this saves one of the three round trips this function used to
      // make, not all of them.
      const results = await redis
        .pipeline()
        .hdel(roomMembersKey(info.roomId), info.connectionId)
        .hlen(roomMembersKey(info.roomId))
        .exec();

      const hlenError = results?.[1]?.[0];
      if (hlenError) throw hlenError;
      const remaining = results?.[1]?.[1] as number;

      if (remaining === 0) {
        await redis.del(roomMembersKey(info.roomId));
        roomNowEmpty = true;
      } else {
        // Signaling Phase 2: room still has members — refresh its TTL
        // (this leave counts as "activity" too, per the TTL safety-net
        // design), rather than letting it run out purely from write-time
        // EXPIREs made only by OTHER members.
        await refreshRoomTtl(info.roomId);
      }
    });
  } catch (err) {
    logError("Failed to remove room member from Redis", {
      roomId: info.roomId,
      userId: info.userId,
      deviceId: info.deviceId,
      message: err instanceof Error ? err.message : String(err),
    });
  }

  return { ...info, roomNowEmpty };
}

/**
 * Returns the DISTINCT userIds in the room (Signaling Phase 6: a user with
 * multiple devices joined counts once here, not once per device) — this
 * feeds the "joined" response's roster and other user-level views, which
 * only asked "which users are in this room," not "which connections."
 * `room:{roomId}:members` is now keyed by connectionId rather than userId
 * (see this file's Phase 6 module-doc addendum), so this is an `hgetall` +
 * dedupe rather than the old `hkeys`.
 */
export async function getRoomMemberIds(roomId: string): Promise<string[]> {
  try {
    const raw: Record<string, string> = await timeRedisCommand("hgetall", () => redis.hgetall(roomMembersKey(roomId)));
    const userIds = new Set<string>();
    for (const value of Object.values(raw)) {
      try {
        userIds.add((JSON.parse(value) as RoomMemberRecord).userId);
      } catch {
        // Skip a malformed entry rather than failing the whole read.
      }
    }
    return [...userIds];
  } catch (err) {
    logError("Failed to read room members from Redis", {
      roomId,
      message: err instanceof Error ? err.message : String(err),
    });
    return [];
  }
}

/** True if ANY of userId's devices currently hold a membership entry in this room. */
export async function isRoomMember(roomId: string, userId: string): Promise<boolean> {
  try {
    const raw: Record<string, string> = await timeRedisCommand("hgetall", () => redis.hgetall(roomMembersKey(roomId)));
    for (const value of Object.values(raw)) {
      try {
        if ((JSON.parse(value) as RoomMemberRecord).userId === userId) return true;
      } catch {
        // Skip a malformed entry rather than failing the whole check.
      }
    }
    return false;
  } catch (err) {
    logError("Failed to check room membership in Redis", {
      roomId,
      userId,
      message: err instanceof Error ? err.message : String(err),
    });
    return false;
  }
}

/**
 * Fix round 2 (CALL-B11): true if ANY of userId's devices in this room
 * currently holds `role` — used to recognise a live-stream guest the host
 * already approved (handleGuestApprove promotes them to "streamer" here).
 */
export async function hasRoleInRoom(roomId: string, userId: string, role: Role): Promise<boolean> {
  try {
    const raw: Record<string, string> = await timeRedisCommand("hgetall", () => redis.hgetall(roomMembersKey(roomId)));
    for (const value of Object.values(raw)) {
      try {
        const record = JSON.parse(value) as RoomMemberRecord;
        if (record.userId === userId && record.role === role) return true;
      } catch {
        // Skip a malformed entry rather than failing the whole check.
      }
    }
    return false;
  } catch (err) {
    logError("Failed to check room member role in Redis", {
      roomId,
      userId,
      message: err instanceof Error ? err.message : String(err),
    });
    return false;
  }
}

/**
 * Counts DISTINCT users with this role (Signaling Phase 6: a user with 2
 * devices both joined as "viewer" must count once, not twice — otherwise
 * multi-device would inflate viewer/streamer counts, e.g.
 * broadcastViewerCount). A user's devices are expected to agree on role in
 * practice (role is set per-connection at join time and kept in sync by
 * updateRoomMemberRole), so "does ANY entry for this user have this role"
 * is the correct, and only sensible, way to count them once.
 */
export async function countRoleInRoom(roomId: string, role: Role): Promise<number> {
  try {
    const raw: Record<string, string> = await timeRedisCommand("hgetall", () => redis.hgetall(roomMembersKey(roomId)));
    const matchingUserIds = new Set<string>();
    for (const value of Object.values(raw)) {
      try {
        const record = JSON.parse(value) as RoomMemberRecord;
        if (record.role === role) matchingUserIds.add(record.userId);
      } catch {
        // Skip a malformed entry rather than failing the whole count.
      }
    }
    return matchingUserIds.size;
  } catch (err) {
    logError("Failed to count role in room via Redis", {
      roomId,
      role,
      message: err instanceof Error ? err.message : String(err),
    });
    return 0;
  }
}

export function getClientInfo(socket: WebSocket): ClientInfo | undefined {
  // Per-connection metadata is inherently local to whichever instance
  // owns this socket, so this stays a plain synchronous local lookup —
  // there's no other instance that could ever see this WebSocket object.
  return clients.get(socket);
}

/**
 * Signaling Phase 4: updates a connection's Role (e.g. promoting a
 * "viewer" to "streamer" when a host approves a guest-request onto the
 * stage) — both the local per-connection record AND the shared Redis
 * membership hash (so every instance sees the updated role, e.g. via
 * `countRoleInRoom`, which `broadcastViewerCount` depends on). No-op if
 * this socket has no local room membership (already left, or never
 * joined) — matches this module's general "socket not found" handling
 * elsewhere (silently do nothing rather than throw).
 *
 * Only usable when the target socket is LOCAL to this instance (that's
 * the whole point of taking a `WebSocket` — see `getClientInfo`'s own doc
 * comment on why per-connection state is inherently instance-local). For
 * the cross-instance case (the guest being approved is connected to a
 * DIFFERENT instance), see `updateRoomMemberRole` below instead.
 */
export async function updateClientRole(socket: WebSocket, newRole: Role): Promise<void> {
  const info = clients.get(socket);
  if (!info) return;

  clients.set(socket, { ...info, role: newRole });

  try {
    // Signaling Phase 6: keyed by this connection's id, not userId — only
    // THIS device's entry is touched, matching addClientToRoom/
    // removeClientFromRoom's per-connectionId keying.
    const record: RoomMemberRecord = { userId: info.userId, deviceId: info.deviceId, role: newRole, instanceId: INSTANCE_ID };
    await redis.hset(roomMembersKey(info.roomId), info.connectionId, JSON.stringify(record));
  } catch (err) {
    logError("Failed to update room member role in Redis", {
      roomId: info.roomId,
      userId: info.userId,
      deviceId: info.deviceId,
      newRole,
      message: err instanceof Error ? err.message : String(err),
    });
  }
}

/**
 * Signaling Phase 4: the cross-instance-safe counterpart to
 * `updateClientRole` above — updates ONLY the shared Redis membership
 * record for (roomId, userId), usable regardless of which instance (if
 * any) actually owns that user's live connection. Deliberately preserves
 * the record's EXISTING `instanceId` field (read-modify-write, not a
 * blind overwrite) — that field tracks which instance owns the actual
 * socket for cross-instance force-disconnect purposes
 * (src/ws/duplicateJoinGuard.ts), and this function has no way to know
 * that (it might be a different instance than the one calling this), so
 * it must not clobber it.
 *
 * Callers that also happen to own the target's local socket (checked via
 * `getClientInfo` against their own `wss.clients`) should ALSO call
 * `updateClientRole` for that socket, for immediate local consistency —
 * this function alone is sufficient for correctness (everything that
 * matters, like `countRoleInRoom`, reads the Redis record), but that
 * socket's local `ClientInfo.role` stays momentarily stale otherwise,
 * until its own instance's local state is next refreshed some other way
 * — an accepted, documented eventual-consistency gap for this phase's
 * scope (see server.ts's handleGuestApprove).
 *
 * Signaling Phase 6: a userId may now have MULTIPLE membership entries
 * (one per connected device — see this file's module-doc addendum), so
 * this updates the role on EVERY entry belonging to userId, not just one —
 * a role promotion/demotion is a property of the USER's standing in the
 * room, and every one of their devices needs to agree on it (e.g. so
 * countRoleInRoom, which dedupes by userId, sees a consistent role
 * regardless of which entry it happens to read).
 */
export async function updateRoomMemberRole(roomId: string, userId: string, newRole: Role): Promise<void> {
  try {
    const raw: Record<string, string> = await redis.hgetall(roomMembersKey(roomId));
    const pipeline = redis.pipeline();
    let matched = false;
    for (const [connectionId, value] of Object.entries(raw)) {
      let existing: RoomMemberRecord;
      try {
        existing = JSON.parse(value) as RoomMemberRecord;
      } catch {
        continue; // Skip a malformed entry rather than failing the whole update.
      }
      if (existing.userId !== userId) continue;
      matched = true;
      const updated: RoomMemberRecord = { ...existing, role: newRole };
      pipeline.hset(roomMembersKey(roomId), connectionId, JSON.stringify(updated));
    }
    if (matched) await pipeline.exec();
  } catch (err) {
    logError("Failed to update room member role in Redis", {
      roomId,
      userId,
      newRole,
      message: err instanceof Error ? err.message : String(err),
    });
  }
}

/**
 * Signaling Phase 6: keyed by (userId, deviceId), not just userId. Before
 * this phase, exactly one connection could ever be active per userId (see
 * this file's module-doc addendum), so a single `seq:{userId}` counter was
 * equivalent to "this sender's own monotonic sequence." Now that multiple
 * devices of the same user can be genuinely, concurrently connected to the
 * same room, each device relays (offer/answer/ice-candidate/etc.) using
 * its OWN independently-incrementing seq counter — sharing one counter
 * across devices would cause spurious "stale or duplicate seq" rejections
 * the moment two devices' sequences interleave. Old single-device clients
 * resolve to the same legacy deviceId every time (see server.ts's
 * resolveDeviceId), so their key becomes `seq:{userId}:legacy-{userId}` —
 * still exactly one counter per such client, unchanged behavior.
 */
export async function getLastSeq(userId: string, deviceId: string): Promise<number> {
  try {
    const raw = await redis.get(`seq:${userId}:${deviceId}`);
    if (raw === null) return -Infinity;
    const parsed = Number(raw);
    return Number.isFinite(parsed) ? parsed : -Infinity;
  } catch (err) {
    logError("Failed to read last seq from Redis", {
      userId,
      deviceId,
      message: err instanceof Error ? err.message : String(err),
    });
    return -Infinity;
  }
}

export async function setLastSeq(userId: string, deviceId: string, seq: number): Promise<void> {
  try {
    await redis.set(`seq:${userId}:${deviceId}`, String(seq), "EX", SEQ_TTL_SECONDS);
  } catch (err) {
    logError("Failed to write last seq to Redis", {
      userId,
      deviceId,
      message: err instanceof Error ? err.message : String(err),
    });
  }
}

export function send(socket: WebSocket, payload: unknown): void {
  sendToSocket(socket, payload);
}

/**
 * Delivers `payload` to every member of `roomId` (optionally excluding one
 * userId, e.g. a joiner who gets their own direct "joined" ack instead —
 * OR, separately, excluding one specific CONNECTION rather than a whole
 * userId — see `excludeConnectionId` and `deliverLocally`'s doc comment
 * for the fix this narrower exclusion exists for), across ALL instances:
 * this instance's own local members get it directly, and it's published
 * to the room's Redis channel so any OTHER instance with local members of
 * this room delivers it to theirs.
 *
 * `excludeUserId` and `excludeConnectionId` are independent parameters,
 * not alternate names for the same concept — pass whichever (or neither)
 * matches what the call site actually needs to exclude. No current call
 * site passes both.
 */
export async function broadcastToRoom(
  roomId: string,
  payload: unknown,
  excludeUserId?: string,
  excludeConnectionId?: string,
): Promise<void> {
  deliverLocally(roomId, payload, { excludeUserId, excludeConnectionId });
  await publishToRoom(roomId, payload, { excludeUserId, excludeConnectionId });
  // Signaling Phase 2: any broadcast counts as room activity for TTL
  // purposes (this covers relay broadcasts, join/leave notifications,
  // viewer-count updates, chat, and reactions — everything that funnels
  // through this one function).
  await refreshRoomTtl(roomId);
}

/**
 * Medium round 11 (SET-B12): like broadcastToRoom, but skips the members in
 * `skipUserIds` (for example people who blocked the sender of a group
 * message). Sent to each other member by id, so it costs one publish per
 * member; callers use it only when there is someone to skip.
 */
export async function broadcastToRoomSkipping(
  roomId: string,
  payload: unknown,
  skipUserIds: Set<string>,
  excludeUserId?: string,
  excludeConnectionId?: string,
): Promise<void> {
  const members = await getRoomMemberIds(roomId);
  for (const userId of members) {
    if (skipUserIds.has(userId) || userId === excludeUserId) continue;
    deliverLocally(roomId, payload, { targetId: userId, excludeConnectionId });
    await publishToRoom(roomId, payload, { targetId: userId, excludeConnectionId });
  }
  await refreshRoomTtl(roomId);
}

/**
 * Delivers `payload` to a single target member of `roomId`, wherever that
 * member's connection actually is (this instance or another) — mirrors the
 * old code's "look the target up inside the sender's own room" scoping,
 * just via the shared Redis membership hash instead of a local Map.
 * Returns whether `targetId` is currently a member of the room at all (a
 * `false` return means "silently drop", matching the old behavior when a
 * targetId wasn't found in the room).
 */
export async function relayToRoomMember(roomId: string, targetId: string, payload: unknown): Promise<boolean> {
  const member = await isRoomMember(roomId, targetId);
  if (!member) return false;

  deliverLocally(roomId, payload, { targetId });
  await publishToRoom(roomId, payload, { targetId });
  // Signaling Phase 2: targeted relay (offer/answer/ice-candidate/etc.)
  // also counts as room activity for TTL purposes.
  await refreshRoomTtl(roomId);
  return true;
}

// -----------------------------------------------------------------------------
// Group messages, Part 2
// -----------------------------------------------------------------------------

/**
 * Delivers a DIFFERENT payload to each of several users in one room —
 * `payloadByUser` maps userId -> what that user's connections should get.
 * Reads the room's membership once (not once per user), then skips anyone
 * not currently in the room. Returns the userIds actually present.
 * Used by group messages, where every member gets only their own
 * end-to-end-encrypted copies.
 */
export async function relayToRoomMembers(roomId: string, payloadByUser: Map<string, unknown>): Promise<string[]> {
  if (payloadByUser.size === 0) return [];
  const present = new Set(await getRoomMemberIds(roomId));
  const delivered: string[] = [];
  for (const [userId, payload] of payloadByUser) {
    if (!present.has(userId)) continue;
    delivered.push(userId);
    deliverLocally(roomId, payload, { targetId: userId });
    await publishToRoom(roomId, payload, { targetId: userId });
  }
  if (delivered.length) await refreshRoomTtl(roomId);
  return delivered;
}

/** This instance's open sockets for `userId` that are joined to `roomId`. */
export function getLocalSocketsInRoom(roomId: string, userId: string): WebSocket[] {
  return Array.from(localRoomMembers.get(roomId)?.get(userId) ?? []);
}
