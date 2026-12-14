// -----------------------------------------------------------------------------
// Phase 16 — worlds voice rooms: ephemeral Redis-backed per-session state.
//
// Same "ephemeral room sub-state lives in Redis, not Postgres" precedent
// already established for polls/raise-hand/slow-mode's cache (see
// server.ts's poll section) — none of this is durable, and none of it
// belongs in `room_members` (a world-voice room's speaker/listener
// distinction is a property of the CURRENT LIVE SESSION, not a persisted
// grant the way `room_members.role` — host/member — is).
//
// Three keys per room, all deliberately RESET at session teardown (see
// server.ts's handleLeave / this module's teardownVoiceRoomState) so a
// world's NEXT voice-room session starts with a clean slate rather than
// inheriting stale speaker/raised-hand/lock state from a prior session:
//   - voice-room:{roomId}:speakers      (SET of userIds)
//   - voice-room:{roomId}:raised-hands  (SET of userIds)
//   - voice-room:{roomId}:locked        (flag — key presence = locked)
//
// TTL safety net: every write refreshes all three keys' TTL to
// config.roomTtlSeconds, mirroring roomState.ts's refreshRoomTtl for
// room:{roomId}:members — an abandoned room (crashed instance, no clean
// teardown) self-cleans instead of leaking Redis state forever.
// -----------------------------------------------------------------------------

import { redis } from "./client.js";
import { config } from "../config.js";
import { logError } from "../logger.js";
import { timeRedisCommand } from "../metrics/instrumentation.js";

function speakersKey(roomId: string): string {
  return `voice-room:${roomId}:speakers`;
}

function raisedHandsKey(roomId: string): string {
  return `voice-room:${roomId}:raised-hands`;
}

function lockedKey(roomId: string): string {
  return `voice-room:${roomId}:locked`;
}

async function refreshTtls(roomId: string): Promise<void> {
  try {
    await redis
      .pipeline()
      .expire(speakersKey(roomId), config.roomTtlSeconds)
      .expire(raisedHandsKey(roomId), config.roomTtlSeconds)
      .expire(lockedKey(roomId), config.roomTtlSeconds)
      .exec();
  } catch (err) {
    logError("Failed to refresh voice-room state TTLs in Redis", {
      roomId,
      message: err instanceof Error ? err.message : String(err),
    });
  }
}

// -----------------------------------------------------------------------------
// Speakers
// -----------------------------------------------------------------------------

/** Promotes userId to speaker and clears any raised-hand entry for them — mirrors VoiceRoom.tsx's approveHand (a listener's raised hand is consumed by the approval, not left dangling). */
export async function addSpeaker(roomId: string, userId: string): Promise<void> {
  try {
    await timeRedisCommand("voice_room_add_speaker", () =>
      redis.pipeline().sadd(speakersKey(roomId), userId).srem(raisedHandsKey(roomId), userId).exec(),
    );
    await refreshTtls(roomId);
  } catch (err) {
    logError("Failed to add voice-room speaker in Redis", { roomId, userId, message: err instanceof Error ? err.message : String(err) });
  }
}

/** Demotes userId back to listener (VoiceRoom.tsx's demoteSpeaker). A no-op if userId wasn't a speaker. */
export async function removeSpeaker(roomId: string, userId: string): Promise<void> {
  try {
    await timeRedisCommand("voice_room_remove_speaker", () => redis.srem(speakersKey(roomId), userId));
  } catch (err) {
    logError("Failed to remove voice-room speaker in Redis", { roomId, userId, message: err instanceof Error ? err.message : String(err) });
  }
}

export async function isSpeaker(roomId: string, userId: string): Promise<boolean> {
  try {
    const result = await timeRedisCommand("voice_room_is_speaker", () => redis.sismember(speakersKey(roomId), userId));
    return result === 1;
  } catch (err) {
    logError("Failed to check voice-room speaker status in Redis", {
      roomId,
      userId,
      message: err instanceof Error ? err.message : String(err),
    });
    return false;
  }
}

export async function listSpeakers(roomId: string): Promise<string[]> {
  try {
    return await timeRedisCommand("voice_room_list_speakers", () => redis.smembers(speakersKey(roomId)));
  } catch (err) {
    logError("Failed to list voice-room speakers from Redis", { roomId, message: err instanceof Error ? err.message : String(err) });
    return [];
  }
}

// -----------------------------------------------------------------------------
// Raised hands
// -----------------------------------------------------------------------------

/** No-op if userId is already a speaker — a speaker has no "raise hand to speak" state to track (matches VoiceRoom.tsx's handleHandToggle, which only applies hand-state to listeners). */
export async function raiseHand(roomId: string, userId: string): Promise<void> {
  try {
    if (await isSpeaker(roomId, userId)) return;
    await timeRedisCommand("voice_room_raise_hand", () => redis.sadd(raisedHandsKey(roomId), userId));
    await refreshTtls(roomId);
  } catch (err) {
    logError("Failed to raise voice-room hand in Redis", { roomId, userId, message: err instanceof Error ? err.message : String(err) });
  }
}

export async function lowerHand(roomId: string, userId: string): Promise<void> {
  try {
    await timeRedisCommand("voice_room_lower_hand", () => redis.srem(raisedHandsKey(roomId), userId));
  } catch (err) {
    logError("Failed to lower voice-room hand in Redis", { roomId, userId, message: err instanceof Error ? err.message : String(err) });
  }
}

export async function listRaisedHands(roomId: string): Promise<string[]> {
  try {
    return await timeRedisCommand("voice_room_list_raised_hands", () => redis.smembers(raisedHandsKey(roomId)));
  } catch (err) {
    logError("Failed to list voice-room raised hands from Redis", { roomId, message: err instanceof Error ? err.message : String(err) });
    return [];
  }
}

// -----------------------------------------------------------------------------
// Lock — gates NEW joins (authorizationService.ts's canJoinWorldVoiceRoom),
// same semantic as an ordinary room's `rooms.locked` (host-lock-room), but
// kept in Redis rather than Postgres because it must reset PER SESSION, not
// persist across a world's voice-room sessions the way `rooms.locked`
// persists for an ordinary room (see teardownVoiceRoomState below).
// -----------------------------------------------------------------------------

export async function setLocked(roomId: string, locked: boolean): Promise<void> {
  try {
    if (locked) {
      await timeRedisCommand("voice_room_set_locked", () => redis.set(lockedKey(roomId), "1", "EX", config.roomTtlSeconds));
    } else {
      await timeRedisCommand("voice_room_set_unlocked", () => redis.del(lockedKey(roomId)));
    }
  } catch (err) {
    logError("Failed to set voice-room lock state in Redis", { roomId, locked, message: err instanceof Error ? err.message : String(err) });
  }
}

export async function isLocked(roomId: string): Promise<boolean> {
  try {
    const result = await timeRedisCommand("voice_room_is_locked", () => redis.exists(lockedKey(roomId)));
    return result === 1;
  } catch (err) {
    logError("Failed to check voice-room lock state in Redis", { roomId, message: err instanceof Error ? err.message : String(err) });
    return false;
  }
}

// -----------------------------------------------------------------------------
// Teardown (Phase 16 step 5) — called from server.ts's handleLeave the
// moment a world-voice room hits zero members. Clears ONLY this module's
// three ephemeral keys; the `rooms` row itself and its `room_members` rows
// are handled separately (authorizationService.ts) — see that call site's
// own doc comment for why the `rooms` row is deliberately NOT deleted here.
// -----------------------------------------------------------------------------

export async function teardownVoiceRoomState(roomId: string): Promise<void> {
  try {
    await timeRedisCommand("voice_room_teardown", () =>
      redis.del(speakersKey(roomId), raisedHandsKey(roomId), lockedKey(roomId)),
    );
  } catch (err) {
    logError("Failed to tear down voice-room state in Redis", { roomId, message: err instanceof Error ? err.message : String(err) });
  }
}
