// -----------------------------------------------------------------------------
// Duplicate-connection-on-join guard (Phase 6d).
//
// Bug this fixes: when the same userId joins the same roomId twice (a
// second browser tab, or a reconnect racing the old connection's
// cleanup), addClientToRoom's Redis-backed membership write silently
// overwrote the `room:{roomId}:members` record for that userId — but the
// OLD WebSocket connection (on whichever instance owns it) was never closed
// or notified. That socket stayed open, consuming resources, and could
// still receive/send messages inconsistently.
//
// Signaling Phase 6 (cross-device routing) addendum: this guard used to be
// scoped to (roomId, userId) alone, which meant a SECOND REAL DEVICE
// joining the same room was indistinguishable from a duplicate tab/
// reconnect — it force-closed the first device's connection too, which is
// exactly the bug that phase fixed at the room-membership layer
// (src/redis/roomState.ts is now keyed per-connection, not per-userId).
// This guard is now scoped to (roomId, userId, deviceId) instead:
//   - `disconnectExistingConnection` only replaces a connection for the
//     SAME device (same userId AND deviceId) — a tab refresh or a
//     reconnect racing cleanup, not a second real device.
//   - `disconnectAllConnectionsForUser` (new) replaces ALL of a user's
//     device connections in a room at once — for the one caller that
//     actually wants that: handleHostRemoveParticipant (server.ts), where
//     a host is removing the USER from the room entirely, not just one of
//     their devices.
//
// Fix, called once at the top of handleJoin (src/server.ts) before the new
// connection registers itself:
//   1. Check Redis for an existing `room:{roomId}:members` entry matching
//      this (roomId, userId, deviceId) — an `hgetall` + scan, since the
//      hash is now keyed by connectionId, not userId (see roomState.ts).
//   2. If one exists, read its `instanceId` tag (the same tag already used
//      for pub/sub self-message filtering — see src/redis/roomState.ts):
//      close/force-disconnect it locally if owned by this instance, or via
//      a Redis pub/sub "force-disconnect" broadcast if owned by another
//      instance (every instance is subscribed to the pattern and
//      self-filters to its own local matching sockets, so publishing is
//      safe/idempotent regardless of which instance actually owns it).
//   3. Log the event (structured logger, info level) with roomId/userId/
//      deviceId only — no token/session/message content.
//
// Scoped intentionally to this one concern: this module doesn't modify
// src/redis/roomState.ts or src/redis/client.ts (only imports their
// already-exported values), and the only call sites are handleJoin (device-
// scoped) and handleHostRemoveParticipant (user-scoped, all devices).
//
// Verification-pass fix: disconnectExistingConnection used to match ANY
// existing (roomId, userId, deviceId) membership entry, including the very
// connection currently in the middle of processing the join that's calling
// it. Since the Redis membership hash is keyed by connectionId (not
// userId/deviceId — see roomState.ts's Phase 6 addendum), a client that
// re-sends "join"/"rejoin-stream" on an ALREADY-OPEN socket for a room/
// device it's already joined would find its OWN prior membership entry (same
// connectionId, written by that same socket's earlier join) and force-close
// itself before handleJoin ever got to send the new "joined" ack. Fixed by
// threading the CURRENT connectionId through hasMatchingMember/
// closeLocalConnectionsIfPresent (and the cross-instance pub/sub envelope,
// for consistency) so this guard only ever replaces a DIFFERENT connection —
// a genuine second tab / stale reconnect — never the one it was called from.
// -----------------------------------------------------------------------------

import type { WebSocketServer } from "ws";
import { redis, redisSub } from "../redis/client.js";
import { getClientInfo, removeClientFromRoom } from "../redis/roomState.js";
import { logError, logInfo } from "../logger.js";

const FORCE_DISCONNECT_CLOSE_CODE = 4000;
const FORCE_DISCONNECT_REASON = "Replaced by a newer connection from the same user";
const FORCE_DISCONNECT_PATTERN = "force-disconnect:*";

interface RoomMemberRecord {
  userId: string;
  deviceId: string;
  role: string;
  instanceId: string;
}

interface ForceDisconnectEnvelope {
  roomId: string;
  userId: string;
  /** Omitted entirely = "every device this user has connected in this room" (host-remove-participant's use case). */
  deviceId?: string;
  /**
   * The connectionId of the join currently in progress on the PUBLISHING
   * instance — never close a local socket matching that id (see this
   * file's module-doc fix note). Meaningless on any other instance (a
   * connectionId is only ever local to the instance that owns the socket),
   * but included and honored uniformly rather than instance-specially, for
   * simplicity/consistency: it's a safe no-op everywhere except the one
   * instance it can actually match.
   */
  excludeConnectionId?: string;
}

function roomMembersKey(roomId: string): string {
  return `room:${roomId}:members`;
}

function forceDisconnectChannel(roomId: string): string {
  return `force-disconnect:${roomId}`;
}

let wssRef: WebSocketServer | undefined;

/**
 * Closes THIS instance's local socket(s) for (roomId, userId) — scoped to
 * one specific device if `deviceId` is given, or every device of that user
 * if omitted — and cleans up their Redis membership via the normal leave
 * path. `excludeConnectionId`, if given, is never closed even if it
 * otherwise matches (see this file's module-doc fix note — used so a join
 * in progress never force-closes the very socket it's running on).
 * @returns how many local sockets were found and closed.
 */
async function closeLocalConnectionsIfPresent(
  roomId: string,
  userId: string,
  deviceId?: string,
  excludeConnectionId?: string,
): Promise<number> {
  if (!wssRef) return 0;

  let closedCount = 0;
  for (const socket of wssRef.clients) {
    const info = getClientInfo(socket);
    if (!info || info.roomId !== roomId || info.userId !== userId) continue;
    if (deviceId !== undefined && info.deviceId !== deviceId) continue;
    if (excludeConnectionId !== undefined && info.connectionId === excludeConnectionId) continue;

    socket.close(FORCE_DISCONNECT_CLOSE_CODE, FORCE_DISCONNECT_REASON);
    await removeClientFromRoom(socket);
    closedCount += 1;
  }
  return closedCount;
}

/**
 * Does any OTHER membership entry in this room match (userId [, deviceId])?
 * An `hgetall` + scan, since `room:{roomId}:members` is keyed by
 * connectionId, not userId (see roomState.ts's module-doc addendum).
 * `excludeConnectionId`, if given, is never treated as a match — see this
 * file's module-doc fix note.
 */
async function hasMatchingMember(roomId: string, userId: string, deviceId?: string, excludeConnectionId?: string): Promise<boolean> {
  let raw: Record<string, string>;
  try {
    raw = await redis.hgetall(roomMembersKey(roomId));
  } catch (err) {
    logError("Failed to check for existing room membership before join", {
      roomId,
      userId,
      deviceId,
      message: err instanceof Error ? err.message : String(err),
    });
    return false;
  }

  for (const [connectionId, value] of Object.entries(raw)) {
    if (excludeConnectionId !== undefined && connectionId === excludeConnectionId) continue;
    let record: RoomMemberRecord;
    try {
      record = JSON.parse(value) as RoomMemberRecord;
    } catch (err) {
      logError("Failed to parse existing room membership record before join", {
        roomId,
        userId,
        deviceId,
        message: err instanceof Error ? err.message : String(err),
      });
      continue;
    }
    if (record.userId === userId && (deviceId === undefined || record.deviceId === deviceId)) return true;
  }
  return false;
}

/**
 * Wires up this instance's handling of "force-disconnect" pub/sub
 * messages — closes any LOCAL socket(s) named in a message published by
 * another instance that detected a duplicate join (or a host removal)
 * owned by this one. Must be called once at startup with the server's
 * WebSocketServer.
 */
export function initDuplicateJoinGuard(wss: WebSocketServer): void {
  wssRef = wss;

  redisSub.on("pmessage", (_pattern: string, channel: string, raw: string) => {
    if (!channel.startsWith("force-disconnect:")) return;

    let envelope: ForceDisconnectEnvelope;
    try {
      envelope = JSON.parse(raw) as ForceDisconnectEnvelope;
    } catch (err) {
      logError("Failed to parse force-disconnect message", {
        channel,
        message: err instanceof Error ? err.message : String(err),
      });
      return;
    }

    closeLocalConnectionsIfPresent(envelope.roomId, envelope.userId, envelope.deviceId, envelope.excludeConnectionId)
      .then((closedCount) => {
        if (closedCount > 0) {
          logInfo("Closed local connection(s) following remote force-disconnect", {
            roomId: envelope.roomId,
            userId: envelope.userId,
            deviceId: envelope.deviceId,
            closedCount,
          });
        }
      })
      .catch((err: unknown) => {
        logError("Error handling remote force-disconnect message", {
          roomId: envelope.roomId,
          userId: envelope.userId,
          deviceId: envelope.deviceId,
          message: err instanceof Error ? err.message : String(err),
        });
      });
  });

  redisSub.psubscribe(FORCE_DISCONNECT_PATTERN).catch((err: unknown) => {
    logError("Failed to subscribe to force-disconnect pattern", {
      message: err instanceof Error ? err.message : String(err),
    });
  });
}

/**
 * Call at the top of handleJoin, before the new connection registers
 * itself as a room member. Scoped to the SAME device (userId AND
 * deviceId) — a genuinely different device joining the same room is NOT a
 * duplicate and must not trigger this (see this file's Phase 6 module-doc
 * addendum). If an existing (roomId, userId, deviceId) membership entry is
 * found, replaces it: closes the old connection directly if it's local to
 * this instance, or asks the owning instance to do so via pub/sub if it
 * isn't.
 *
 * Signaling Phase 5: returns whether an existing connection was actually
 * found and replaced (`true`) vs. this being a genuinely fresh join with
 * nothing to replace (`false` — including the error paths above, where "we
 * don't know, so don't count it" is the safer default) — used by server.ts
 * to increment the `reconnects` counter only for real replacements, not
 * every join.
 *
 * @param currentConnectionId The connectionId of the join currently being
 * processed (the caller's own socket) — required so a client re-sending
 * "join"/"rejoin-stream" on an already-open connection for a room/device
 * it's already joined never force-closes ITSELF (see this file's module-doc
 * fix note). A genuinely different connection (a second tab, or a stale
 * reconnect with a different connectionId) is still replaced exactly as
 * before.
 */
export async function disconnectExistingConnection(
  roomId: string,
  userId: string,
  deviceId: string,
  currentConnectionId: string,
): Promise<boolean> {
  const found = await hasMatchingMember(roomId, userId, deviceId, currentConnectionId);
  if (!found) return false;

  await closeLocalConnectionsIfPresent(roomId, userId, deviceId, currentConnectionId);
  try {
    await redis.publish(
      forceDisconnectChannel(roomId),
      JSON.stringify({ roomId, userId, deviceId, excludeConnectionId: currentConnectionId }),
    );
  } catch (err) {
    logError("Failed to publish force-disconnect message", {
      roomId,
      userId,
      deviceId,
      message: err instanceof Error ? err.message : String(err),
    });
  }
  logInfo("Replaced existing connection for duplicate join (same device)", { roomId, userId, deviceId });
  return true;
}

/**
 * User-scoped variant (Signaling Phase 6): force-disconnects EVERY device
 * connection a user has in a room, regardless of which instance owns each
 * one. Used by handleHostRemoveParticipant (server.ts) — a host removing a
 * participant means removing the USER from the room entirely, not just one
 * of their devices, so this deliberately does NOT filter by deviceId the
 * way disconnectExistingConnection does.
 */
export async function disconnectAllConnectionsForUser(roomId: string, userId: string): Promise<boolean> {
  const found = await hasMatchingMember(roomId, userId);
  if (!found) return false;

  await closeLocalConnectionsIfPresent(roomId, userId);
  try {
    await redis.publish(forceDisconnectChannel(roomId), JSON.stringify({ roomId, userId }));
  } catch (err) {
    logError("Failed to publish force-disconnect message", {
      roomId,
      userId,
      message: err instanceof Error ? err.message : String(err),
    });
  }
  logInfo("Force-disconnected all device connections for user", { roomId, userId });
  return true;
}
