/* eslint-disable camelcase */

/**
 * Worlds Voice Rooms — REST discovery/session-metadata layer.
 *
 * IMPORTANT CONTEXT, confirmed by reading the existing implementation before
 * writing this migration, not assumed: real, multi-party, LiveKit-backed
 * voice rooms for Worlds ALREADY EXIST end-to-end (internally "Phase 16" —
 * see room.types.ts's `worldVoiceRoomId`/`WORLD_VOICE_ROOM_TYPE`,
 * authorizationService.ts's world-voice branch, mediaServerAdapter.ts's
 * role-aware token minting, redis/voiceRoomState.ts's speaker/hand/lock
 * state, and server.ts's voice-room-* WS message handlers). That system was
 * simply never documented in CLAUDE.md. Per that system's own confirmed
 * design (room.types.ts's `worldVoiceRoomId` doc comment, itself confirmed
 * against main-app's RoomCreationSheet/VoiceRoom.tsx source): a world has
 * exactly ONE voice-room "slot" at a time — Campfire/Roundtable/Stage are
 * cosmetic vibes for that one room, not distinct concurrent room instances.
 * The room's identity is a deterministic roomId (`world-voice:{worldId}`),
 * not a row in any table.
 *
 * This migration does NOT rebuild that system or introduce a second,
 * parallel one. `world_voice_sessions` is a purely ADDITIVE metadata/
 * discovery layer on top of it: the existing system has no REST surface at
 * all (voice rooms are only discoverable by joining the WS room blind) and
 * never persists a session's format/title anywhere (deliberately — see
 * room.types.ts). This table exists so a client can list "is there an
 * active voice room in this world right now, and what did its starter call
 * it" without a WS connection, and so `room_format`/`title` — which the
 * existing system never asked this schema to hold — have somewhere to live.
 *
 * `room_id` is stored redundantly (always equal to
 * `worldVoiceRoomId(worldId)`, computed the same way in
 * src/services/worldVoiceService.ts) purely so a reader of this table
 * doesn't need to re-derive that convention — it is NOT a second source of
 * truth for room identity; the deterministic function remains authoritative.
 *
 * The partial unique index on `world_id WHERE status = 'active'` is what
 * keeps this metadata layer honest about the one-room-per-world reality
 * described above — it deliberately does NOT allow multiple concurrently
 * "active" sessions for the same world, since the underlying LiveKit/Redis
 * machinery only ever has one live session per world regardless of how many
 * session rows this table might otherwise let through. Starting a new
 * session while one is already active is expected to be handled as an
 * idempotent "here's the currently active one" response
 * (src/services/worldVoiceService.ts's `startVoiceRoomSession`), not by
 * racing this index — the same "identify, don't fight, the existing active
 * session" posture this repo already uses for Worlds join-idempotency.
 *
 * No FK on `started_by_user_id` — same "no local users-table guarantee"
 * convention as every other user-keyed column in this repo.
 *
 * @param {import('node-pg-migrate').MigrationBuilder} pgm
 */
exports.up = (pgm) => {
  pgm.createTable("world_voice_sessions", {
    id: { type: "uuid", primaryKey: true, default: pgm.func("gen_random_uuid()") },
    world_id: { type: "text", notNull: true, references: "worlds", onDelete: "CASCADE" },
    room_id: { type: "text", notNull: true },
    room_format: { type: "text", notNull: true },
    title: { type: "text" },
    started_by_user_id: { type: "text", notNull: true },
    status: { type: "text", notNull: true, default: "active" },
    created_at: { type: "timestamptz", notNull: true, default: pgm.func("now()") },
    ended_at: { type: "timestamptz" },
  });
  pgm.addConstraint("world_voice_sessions", "world_voice_sessions_format_check", {
    check: "room_format IN ('campfire', 'roundtable', 'stage')",
  });
  pgm.addConstraint("world_voice_sessions", "world_voice_sessions_status_check", {
    check: "status IN ('active', 'ended')",
  });
  pgm.createIndex("world_voice_sessions", "world_id", {
    name: "world_voice_sessions_one_active_per_world_idx",
    unique: true,
    where: "status = 'active'",
  });
  pgm.createIndex("world_voice_sessions", ["world_id", "created_at"]);
};

exports.down = (pgm) => {
  pgm.dropTable("world_voice_sessions");
};
