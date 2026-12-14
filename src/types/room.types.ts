// -----------------------------------------------------------------------------
// `rooms.room_type` values, centralized so nothing has to hardcode this
// string as a magic literal — see streamSchemas.ts's `createStreamSchema`
// (uses STREAM_ROOM_TYPES for its zod enum), streamRegistry.ts's
// `listStreams`/`listTrendingStreams` (filter discovery to STREAM_ROOM_TYPES
// only), and authorizationService.ts's ad hoc-room auto-provisioning (writes
// AD_HOC_CALL_ROOM_TYPE).
// -----------------------------------------------------------------------------

/** Real, `POST /streams`-provisioned room types — the only ones eligible for stream discovery. */
export const STREAM_ROOM_TYPES = ["public_stream", "private_stream", "community_stream"] as const;

/**
 * `rooms.room_type` for a room auto-provisioned by a plain ad hoc call join
 * (1:1 calls, group call grid, GroupCollabCallPanel — all joined by
 * main-app's callEngine.ts, keyed by chatId) that never went through
 * `POST /streams` — see authorizationService.ts's `canJoinRoom`. Deliberately
 * excluded from STREAM_ROOM_TYPES and from every stream-discovery query: an
 * ad hoc call is not a stream and must never be listable as one.
 */
export const AD_HOC_CALL_ROOM_TYPE = "adhoc_call";

// -----------------------------------------------------------------------------
// Phase 16 — Worlds v1 voice rooms.
//
// Room identity (confirmed against main-app's WorldDetailScreen.tsx/
// VoiceRoom.tsx/voiceRoomStore.ts before this phase, not assumed — see the
// Phase 16 scoping report): a world has exactly ONE voice-room "slot" at a
// time, not multiple concurrently-existing rooms — `RoomCreationSheet`'s six
// "room types" (Campfire/Roundtable/Stage/Lounge/Debate/Studio) are vibes for
// that one room, not distinct room instances. So the room's identity is
// deterministic and 1:1 with the world, exactly like the existing
// `GLOBAL_SIGNALING_ROOM_ID`/`encryptionGroupId === roomId` conventions
// (config.ts / mediaServerAdapter.ts) — no new table is needed to track
// "does this world have a voice room," since the roomId itself IS the
// answer to "which world does this belong to."
//
// No `rooms.room_type` CHECK constraint exists anywhere in this schema (see
// the initial-schema/stream-lifecycle migrations' own comments, and
// AD_HOC_CALL_ROOM_TYPE's precedent above) — so, same as that type, this new
// value needs no migration of its own.
// -----------------------------------------------------------------------------

/**
 * `rooms.room_type` for a world's voice room — auto-provisioned by
 * `authorizationService.ts`'s `canJoinRoom` the first time an authorized
 * world member joins (see that file's world-voice branch), never via
 * `POST /streams`. Deliberately excluded from `STREAM_ROOM_TYPES` and every
 * stream-discovery query, same reasoning as `AD_HOC_CALL_ROOM_TYPE` — a
 * world voice room is not a stream and must never be listable as one.
 */
export const WORLD_VOICE_ROOM_TYPE = "world_voice";

export const WORLD_VOICE_ROOM_ID_PREFIX = "world-voice:";

/**
 * The deterministic roomId for `worldId`'s voice room — always the SAME
 * value for a given world, across every session that world's voice room
 * ever has (a session's START/END is purely about whether anyone currently
 * holds a `room_members` row for this roomId, not about the roomId itself
 * changing — see authorizationService.ts's teardown handling in
 * server.ts's handleLeave). Matches `ROOM_ID_RE`
 * (`/^[A-Za-z0-9_.:-]{1,128}$/`, messageSchemas.ts) — colons are allowed,
 * so this needs no new wire-validation carve-out.
 */
export function worldVoiceRoomId(worldId: string): string {
  return `${WORLD_VOICE_ROOM_ID_PREFIX}${worldId}`;
}

/**
 * The inverse of `worldVoiceRoomId` — returns the target `worldId` if
 * `roomId` matches the world-voice deterministic convention, `null`
 * otherwise (an ad hoc call roomId, a `POST /streams` roomId, or
 * `GLOBAL_SIGNALING_ROOM_ID` never match). Used as a cheap, DB-free "is
 * this a world-voice room" check wherever that needs to be known before —
 * or without — a `rooms` row lookup (e.g. `authorizationService.ts`'s
 * `canJoinRoom`/`isHostOrModerator`, `server.ts`'s `handleJoin`'s SFU-
 * encryption gate, `LiveKitMediaServerAdapter`'s `encryptionGroupId`
 * decision) — mirrors how `canJoinRoom` already special-cases
 * `roomId === config.globalSignalingRoomId` via a plain string check before
 * ever touching the `rooms` table.
 */
export function parseWorldVoiceRoomId(roomId: string): string | null {
  if (!roomId.startsWith(WORLD_VOICE_ROOM_ID_PREFIX)) return null;
  const worldId = roomId.slice(WORLD_VOICE_ROOM_ID_PREFIX.length);
  return worldId.length > 0 ? worldId : null;
}
