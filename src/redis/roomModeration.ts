// -----------------------------------------------------------------------------
// Medium round 7 (WLD-B33): who a host removed from a room, so they can't
// walk straight back in. Kept for a day, which outlives any one voice
// session; a host can let them back by inviting them again later.
// -----------------------------------------------------------------------------

import { redis } from "./client.js";

const REMOVED_TTL_SECONDS = 24 * 3600;

function removedKey(roomId: string): string {
  return `room:${roomId}:removed`;
}

export async function markRemovedFromRoom(roomId: string, userId: string): Promise<void> {
  await redis.sadd(removedKey(roomId), userId);
  await redis.expire(removedKey(roomId), REMOVED_TTL_SECONDS);
}

export async function wasRemovedFromRoom(roomId: string, userId: string): Promise<boolean> {
  return (await redis.sismember(removedKey(roomId), userId).catch(() => 0)) === 1;
}

/** Same Redis set the WS host-mute message uses, so a REST mute also lasts through a rejoin. */
export async function setHostMuted(roomId: string, userId: string, muted: boolean): Promise<void> {
  const key = `room:${roomId}:host-muted`;
  if (muted) {
    await redis.sadd(key, userId);
    await redis.expire(key, 24 * 3600);
  } else {
    await redis.srem(key, userId);
  }
}
