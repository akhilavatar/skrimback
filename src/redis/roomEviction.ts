// -----------------------------------------------------------------------------
// Group messages, Part 2 — removing someone's LIVE connection from a room.
//
// Removing a person from a group (or them leaving) used to only stop them
// from joining again; a connection that was already in the room kept
// receiving until it disconnected. `evictUserFromRoom` now drops every one
// of that user's connections from the room right away, on whichever
// server instance holds them (one shared Redis channel, same pattern as
// userNotify.ts). The actual per-socket work (telling the client, running
// the normal leave clean-up) lives in server.ts, registered via
// `setRoomEvictionHandler` — this file only does the cross-instance part.
// -----------------------------------------------------------------------------

import { redis, redisSub, INSTANCE_ID } from "./client.js";
import { logError } from "../logger.js";

const ROOM_EVICTIONS_CHANNEL = "room-evictions";

type EvictionHandler = (roomId: string, userId: string, reason: string) => Promise<void>;
let handler: EvictionHandler | null = null;

export function setRoomEvictionHandler(fn: EvictionHandler): void {
  handler = fn;
}

interface PublishedEviction {
  originInstanceId: string;
  roomId: string;
  userId: string;
  reason: string;
}

redisSub.subscribe(ROOM_EVICTIONS_CHANNEL).catch((err: unknown) => {
  logError("Failed to subscribe to Redis room-evictions channel", {
    message: err instanceof Error ? err.message : String(err),
  });
});

redisSub.on("message", (channel: string, raw: string) => {
  if (channel !== ROOM_EVICTIONS_CHANNEL) return;
  let msg: PublishedEviction;
  try {
    msg = JSON.parse(raw) as PublishedEviction;
  } catch {
    return;
  }
  if (msg.originInstanceId === INSTANCE_ID || !handler) return;
  handler(msg.roomId, msg.userId, msg.reason).catch((err: unknown) => {
    logError("Room eviction failed", { roomId: msg.roomId, message: err instanceof Error ? err.message : String(err) });
  });
});

/** Drops every live connection `userId` has in `roomId`, on every instance. Never throws. */
export async function evictUserFromRoom(roomId: string, userId: string, reason: string): Promise<void> {
  try {
    if (handler) await handler(roomId, userId, reason);
    const msg: PublishedEviction = { originInstanceId: INSTANCE_ID, roomId, userId, reason };
    await redis.publish(ROOM_EVICTIONS_CHANNEL, JSON.stringify(msg));
  } catch (err) {
    logError("Failed to evict user from room", { roomId, message: err instanceof Error ? err.message : String(err) });
  }
}
