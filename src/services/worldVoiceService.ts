// -----------------------------------------------------------------------------
// src/services/worldVoiceService.ts
//
// Worlds Voice Rooms — REST discovery/session-lifecycle layer over the
// ALREADY-REAL WS/LiveKit voice-room system (internally "Phase 16" — see
// room.types.ts, redis/voiceRoomState.ts, authorizationService.ts's
// world-voice branch, media/mediaServerAdapter.ts's role-aware token
// minting, and server.ts's voice-room-* WS handlers, all pre-existing and
// unmodified except for one small hook in handleLeave — see that file).
// This does NOT reimplement any of that — every LiveKit token, every
// Redis speaker/lock key, and every authorization check below is minted or
// checked via the exact same functions the WS path already uses.
//
// What this file adds, genuinely new: `world_voice_sessions` (session
// title/format/status metadata — the existing system never persists this,
// by design, see room.types.ts), and REST entry points to
// start/discover/join/leave/end/mute/promote a world's one voice room
// without needing to blind-join a WS room first.
//
// FORMAT INTERPRETATION (documented, not verified against a screenshot —
// this repo's own task instructions asked for a documented interpretation,
// not a guess dressed up as fact): campfire/roundtable/stage are treated as
// PURELY COSMETIC labels for authorization/publish-permission purposes,
// exactly matching the pre-existing WS system's own confirmed design
// (room.types.ts's worldVoiceRoomId doc comment: "cosmetic vibes for one
// room, not distinct room instances"). Every non-host joiner, regardless of
// format, defaults to LISTENER (via resolveVoiceRoomParticipantRole below —
// the same format-agnostic function server.ts's WS handleJoin already
// uses) and must be explicitly promoted by the host via
// `promoteParticipant`. A "campfire/roundtable auto-speaker" interpretation
// was considered and deliberately rejected: it would (a) require teaching
// the pre-existing, format-agnostic WS join path about a format concept it
// has never had, to avoid a REST-vs-WS join inconsistency for the same
// room, and (b) grant broader default mic-publish permission than a fail-
// closed design should, on nothing more than an unverified assumption about
// unseen UI screenshots. `promoteParticipant`/`muteParticipant` therefore
// behave identically across all three formats.
//
// HOST-DEPARTURE DECISION (this task's own explicit "decide and document"
// ask): leaving does NOT auto-end the room or auto-promote a new host.
// Reasoning: (1) `isHostOrModerator` (authorizationService.ts, Phase 16
// decision #1, pre-existing) already lets a world owner/admin moderate ANY
// session in their world even with no live host — so a "leaderless" room
// is never actually unmanageable, moderation-wise. (2) The pre-existing
// `voice-room-transfer-host` WS message already exists for the current
// host (or a world admin) to hand off deliberately before/after leaving.
// Auto-ending would destructively kill a room that still has real
// participants just because its host happened to leave; auto-promoting
// would silently hand mic-publish/moderation authority to a participant who
// never asked for it. Doing neither — matching this app's existing
// "explicit action over implicit magic" pattern (host claims are always a
// deliberate `asHost`/transfer call, never automatic) — is the simpler AND
// safer choice this task's own instructions asked to pick between.
// -----------------------------------------------------------------------------

import { pool } from "../db/pool.js";
import { config } from "../config.js";
import { logAudit } from "../logger.js";
import { getWorld, getMember } from "./worldsService.js";
import { PostgresRoomAuthorizationService } from "./authorizationService.js";
import { worldVoiceRoomId } from "../types/room.types.js";
import { createLiveKitMediaServerAdapter, type LiveKitMediaServerAdapter } from "../media/mediaServerAdapter.js";
import { getRoomMemberIds, broadcastToRoom } from "../redis/roomState.js";
import { setHostMuted } from "../redis/roomModeration.js";
import { muteInSfuRoom } from "../media/mediaServerAdapter.js";
import { isSpeaker as isVoiceRoomSpeaker, addSpeaker as addVoiceRoomSpeaker, teardownVoiceRoomState } from "../redis/voiceRoomState.js";
import type { RoomFormat } from "../validators/worldVoiceSchemas.js";

const PG_UNIQUE_VIOLATION = "23505";

function isUniqueViolation(err: unknown): boolean {
  return typeof err === "object" && err !== null && "code" in err && (err as { code?: unknown }).code === PG_UNIQUE_VIOLATION;
}

// Per-file instantiation, matching this repo's existing convention (see
// veilInvitesService.ts's own `new PostgresRoomAuthorizationService()`) —
// this class holds no per-request state, so a fresh instance per module is
// cheap and consistent with how every other service that needs it does it.
const roomAuthorizationService = new PostgresRoomAuthorizationService();

// `undefined` unless LIVEKIT_URL/API_KEY/API_SECRET are all configured in
// this environment (config.ts's buildLiveKitConfig) — same graceful-
// degradation posture as every other optional integration in this repo
// (S3, WebAuthn, Giphy). Routes below that need a real LiveKit credential
// respond "unavailable" rather than crashing when this is undefined.
const liveKitMediaServerAdapter: LiveKitMediaServerAdapter | undefined = createLiveKitMediaServerAdapter(config.livekit);

export type VoiceParticipantRole = "host" | "speaker" | "listener";

/** Mirrors server.ts's own private resolveVoiceRoomParticipantRole exactly (same two calls, same precedence) — not exported by server.ts, so reproduced here rather than reaching into that module. */
async function resolveVoiceRoomParticipantRole(roomId: string, userId: string): Promise<VoiceParticipantRole> {
  const memberRole = await roomAuthorizationService.getRoomMemberRole(roomId, userId);
  if (memberRole === "host") return "host";
  if (await isVoiceRoomSpeaker(roomId, userId)) return "speaker";
  return "listener";
}

export interface VoiceSessionRow {
  id: string;
  worldId: string;
  roomId: string;
  roomFormat: RoomFormat;
  title: string | null;
  startedByUserId: string;
  status: "active" | "ended";
  createdAt: string;
  endedAt: string | null;
}

interface VoiceSessionDbRow {
  id: string;
  world_id: string;
  room_id: string;
  room_format: RoomFormat;
  title: string | null;
  started_by_user_id: string;
  status: "active" | "ended";
  created_at: string;
  ended_at: string | null;
}

const SESSION_COLUMNS = "id, world_id, room_id, room_format, title, started_by_user_id, status, created_at, ended_at";

function mapSession(row: VoiceSessionDbRow): VoiceSessionRow {
  return {
    id: row.id,
    worldId: row.world_id,
    roomId: row.room_id,
    roomFormat: row.room_format,
    title: row.title,
    startedByUserId: row.started_by_user_id,
    status: row.status,
    createdAt: row.created_at,
    endedAt: row.ended_at,
  };
}

async function getSessionById(sessionId: string): Promise<VoiceSessionRow | undefined> {
  const result = await pool.query<VoiceSessionDbRow>(`SELECT ${SESSION_COLUMNS} FROM world_voice_sessions WHERE id = $1`, [sessionId]);
  const row = result.rows[0];
  return row ? mapSession(row) : undefined;
}

async function getActiveSessionRowForWorld(worldId: string): Promise<VoiceSessionRow | undefined> {
  const result = await pool.query<VoiceSessionDbRow>(
    `SELECT ${SESSION_COLUMNS} FROM world_voice_sessions WHERE world_id = $1 AND status = 'active'`,
    [worldId],
  );
  const row = result.rows[0];
  return row ? mapSession(row) : undefined;
}

// -----------------------------------------------------------------------------
// Start
// -----------------------------------------------------------------------------

export type StartVoiceSessionOutcome =
  | { outcome: "not_found" }
  | { outcome: "not_member" }
  | { outcome: "locked" }
  | { outcome: "removed" }
  | { outcome: "unavailable" }
  | { outcome: "already_active"; session: VoiceSessionRow }
  | { outcome: "started"; session: VoiceSessionRow; token: string; mediaServerEndpoint: string };

/**
 * "+ Start a Room". Idempotent against a world that already has an active
 * session — per this table's own one-active-per-world unique index, and
 * this feature's underlying reality (one deterministic room per world), a
 * second "start" while one is already active reports the EXISTING session
 * rather than erroring, matching this repo's established idempotent-POST
 * convention (e.g. worldsService.ts's joinWorld).
 */
export async function startVoiceRoomSession(
  worldId: string,
  userId: string,
  roomFormat: RoomFormat,
  title: string | undefined,
): Promise<StartVoiceSessionOutcome> {
  const world = await getWorld(worldId);
  if (!world) return { outcome: "not_found" };

  const existingActive = await getActiveSessionRowForWorld(worldId);
  if (existingActive) return { outcome: "already_active", session: existingActive };

  const access = await roomAuthorizationService.checkWorldVoiceRoomAccessForRest(worldId, userId);
  if (access === "not_member") return { outcome: "not_member" };
  if (access === "locked") return { outcome: "locked" };
  if (access === "removed") return { outcome: "removed" };

  if (!liveKitMediaServerAdapter) return { outcome: "unavailable" };

  const roomId = worldVoiceRoomId(worldId);

  // Starter becomes this session's host — same "asHost" convention the WS
  // join path already uses for a room's initiator (see
  // authorizationService.ts's ensureRoomMembership doc comment). A lost
  // race against a genuinely concurrent starter simply falls back to
  // 'member', identical to that WS path's own race handling.
  const hostGranted = await roomAuthorizationService.ensureRoomMembership(userId, roomId, "host");
  if (hostGranted) {
    logAudit("world_voice_room_host_granted", { roomId, worldId, actorUserId: userId, mechanism: "rest_start" }, false);
  }

  let session: VoiceSessionRow;
  try {
    const result = await pool.query<VoiceSessionDbRow>(
      `INSERT INTO world_voice_sessions (world_id, room_id, room_format, title, started_by_user_id, status)
       VALUES ($1, $2, $3, $4, $5, 'active')
       RETURNING ${SESSION_COLUMNS}`,
      [worldId, roomId, roomFormat, title ?? null, userId],
    );
    session = mapSession(result.rows[0]!);
  } catch (err) {
    if (isUniqueViolation(err)) {
      // Lost a race against a concurrent starter for this same world —
      // report their session as the active one rather than erroring.
      const raced = await getActiveSessionRowForWorld(worldId);
      if (raced) return { outcome: "already_active", session: raced };
    }
    throw err;
  }

  const role = await resolveVoiceRoomParticipantRole(roomId, userId);
  const plan = await liveKitMediaServerAdapter.planRoutingForRoom(roomId, [], userId, role);

  logAudit("world_voice_room_session_started", { sessionId: session.id, worldId, roomId, actorUserId: userId, roomFormat }, true);

  return {
    outcome: "started",
    session,
    token: plan.participantCredential!.token,
    mediaServerEndpoint: plan.mediaServerEndpoint!,
  };
}

// -----------------------------------------------------------------------------
// Discover
// -----------------------------------------------------------------------------

export type GetActiveVoiceSessionOutcome =
  | { outcome: "not_found" }
  | { outcome: "not_member" }
  | { outcome: "found"; session: VoiceSessionRow | null; participantCount: number; myRole: VoiceParticipantRole | null; participants: VoiceRoomParticipant[] };

/**
 * Medium round 7 (WLD-B25): who is in the room right now, with their role
 * and public profile names, so someone who joins late sees the host and
 * real names instead of a "Member #…" placeholder. Only World members can
 * ask (same gate as the rest of this lookup), and only for people who are
 * live in the room, whose ids the room's own WS roster already shares.
 */
export interface VoiceRoomParticipant {
  userId: string;
  role: VoiceParticipantRole;
  username: string | null;
  displayName: string | null;
  avatar: string | null;
}

export async function listVoiceRoomParticipants(roomId: string): Promise<VoiceRoomParticipant[]> {
  const ids = [...new Set(await getRoomMemberIds(roomId))].slice(0, 200);
  if (ids.length === 0) return [];
  const [names, roles] = await Promise.all([
    pool.query<{ user_id: string; username: string | null; display_name: string | null; avatar_url: string | null }>(
      "SELECT user_id, username, display_name, avatar_url FROM users WHERE user_id = ANY($1::text[])",
      [ids],
    ),
    Promise.all(ids.map((id) => resolveVoiceRoomParticipantRole(roomId, id))),
  ]);
  const byId = new Map(names.rows.map((r) => [r.user_id, r]));
  return ids.map((id, i) => {
    const u = byId.get(id);
    return { userId: id, role: roles[i], username: u?.username ?? null, displayName: u?.display_name ?? null, avatar: u?.avatar_url ?? null };
  });
}

/**
 * `participantCount` reflects LIVE, WS-connected participants ONLY (via
 * roomState.ts's getRoomMemberIds — the same real-time Redis membership
 * mechanism 1:1/group calls and Orbit presence already rely on), per this
 * task's own explicit instruction to reuse that mechanism for real-time
 * accuracy. KNOWN LIMITATION, stated plainly: a participant who joined via
 * this file's REST `joinVoiceRoomSession` but has not (yet, or ever) also
 * sent a WS `join` for the same roomId will NOT be counted here or appear
 * in any room broadcast — see joinVoiceRoomSession's own doc comment for
 * why a REST join cannot fully replicate WS join's live-presence
 * registration without an actual persistent connection to key it to.
 */
export async function getActiveVoiceRoomSession(worldId: string, callerUserId: string): Promise<GetActiveVoiceSessionOutcome> {
  const world = await getWorld(worldId);
  if (!world) return { outcome: "not_found" };

  const member = await getMember(worldId, callerUserId);
  if (!member) return { outcome: "not_member" };

  const session = await getActiveSessionRowForWorld(worldId);
  if (!session) return { outcome: "found", session: null, participantCount: 0, myRole: null, participants: [] };

  const [participants, myRole] = await Promise.all([
    listVoiceRoomParticipants(session.roomId),
    resolveVoiceRoomParticipantRole(session.roomId, callerUserId),
  ]);

  // One person on two devices counts once.
  return { outcome: "found", session, participantCount: participants.length, myRole, participants };
}

// -----------------------------------------------------------------------------
// Join
// -----------------------------------------------------------------------------

export type JoinVoiceSessionOutcome =
  | { outcome: "not_found" }
  | { outcome: "not_member" }
  | { outcome: "locked" }
  | { outcome: "removed" }
  | { outcome: "unavailable" }
  | { outcome: "joined"; roomId: string; token: string; mediaServerEndpoint: string; role: VoiceParticipantRole };

/**
 * Mints a real, scoped LiveKit credential for an already-active session —
 * reuses `mediaServerAdapter.ts`'s exact `planRoutingForRoom`/`mintToken`
 * path the WS join flow uses, with no second token-minting implementation.
 *
 * KNOWN, DELIBERATE LIMITATION (stated plainly, not hidden): unlike a WS
 * `join`, this REST call has no persistent socket to register into
 * roomState.ts's live Redis membership tracking — that tracking is
 * connection-keyed by design (so it can clean itself up on disconnect with
 * no separate "did this REST caller ever leave" signal to invent). This
 * call DOES register real Postgres `room_members` state (so host-claim/
 * mute/promote/leave authorization all work correctly regardless of
 * transport), but a caller that only ever calls this REST route — and
 * never also sends a WS `join` for the same roomId over its actual LiveKit-
 * adjacent connection — will not appear in `getActiveVoiceRoomSession`'s
 * live participant count or receive room broadcasts (chat, mute/promote
 * signals, `voice-room-session-ended`). In practice a real client is
 * expected to use this route to obtain its token, then also open the WS
 * connection and send `join` with the same roomId (exactly as an ordinary
 * call already requires) to get the full live experience.
 */
export async function joinVoiceRoomSession(sessionId: string, userId: string): Promise<JoinVoiceSessionOutcome> {
  const session = await getSessionById(sessionId);
  if (!session || session.status !== "active") return { outcome: "not_found" };

  const access = await roomAuthorizationService.checkWorldVoiceRoomAccessForRest(session.worldId, userId);
  if (access === "not_member") return { outcome: "not_member" };
  if (access === "locked") return { outcome: "locked" };
  if (access === "removed") return { outcome: "removed" };

  if (!liveKitMediaServerAdapter) return { outcome: "unavailable" };

  // Regular join — never claims host. The session's starter already holds
  // it (or lost that claim to a genuine race at start time); a later
  // joiner must never retroactively steal it, matching the WS join path's
  // own first-claim-wins rule.
  await roomAuthorizationService.ensureRoomMembership(userId, session.roomId, "member");

  const role = await resolveVoiceRoomParticipantRole(session.roomId, userId);
  const plan = await liveKitMediaServerAdapter.planRoutingForRoom(session.roomId, [], userId, role);

  logAudit("world_voice_room_rest_joined", { sessionId, roomId: session.roomId, worldId: session.worldId, actorUserId: userId, role }, false);

  return {
    outcome: "joined",
    roomId: session.roomId,
    token: plan.participantCredential!.token,
    mediaServerEndpoint: plan.mediaServerEndpoint!,
    role,
  };
}

// -----------------------------------------------------------------------------
// Leave
// -----------------------------------------------------------------------------

export type LeaveVoiceSessionOutcome = { outcome: "not_found" } | { outcome: "not_participant" } | { outcome: "left"; sessionEnded: boolean };

export async function leaveVoiceRoomSession(sessionId: string, userId: string): Promise<LeaveVoiceSessionOutcome> {
  const session = await getSessionById(sessionId);
  if (!session || session.status !== "active") return { outcome: "not_found" };

  const currentRole = await roomAuthorizationService.getRoomMemberRole(session.roomId, userId);
  if (currentRole === null) return { outcome: "not_participant" };

  await roomAuthorizationService.removeRoomMember(session.roomId, userId);
  logAudit("world_voice_room_rest_left", { sessionId, roomId: session.roomId, worldId: session.worldId, actorUserId: userId }, false);

  // See this file's HOST-DEPARTURE DECISION doc comment above: no
  // auto-promotion, even if `currentRole === "host"`. Only a fully empty
  // `room_members` roster (mirroring server.ts's handleLeave — Phase 16
  // step 5's `roomNowEmpty` teardown) ends the session automatically.
  const remaining = await pool.query<{ count: string }>("SELECT COUNT(*)::text AS count FROM room_members WHERE room_id = $1", [
    session.roomId,
  ]);
  const remainingCount = Number(remaining.rows[0]?.count ?? 0);

  if (remainingCount === 0) {
    await endSessionInternal(session, userId, "auto_emptied");
    return { outcome: "left", sessionEnded: true };
  }

  return { outcome: "left", sessionEnded: false };
}

// -----------------------------------------------------------------------------
// End
// -----------------------------------------------------------------------------

export type EndVoiceSessionOutcome = { outcome: "not_found" } | { outcome: "forbidden" } | { outcome: "ended" };

export async function endVoiceRoomSession(sessionId: string, actorUserId: string): Promise<EndVoiceSessionOutcome> {
  const session = await getSessionById(sessionId);
  if (!session || session.status !== "active") return { outcome: "not_found" };

  // Host-only, OR a world owner/admin — isHostOrModerator already folds in
  // that override for a world-voice roomId (authorizationService.ts, Phase
  // 16 decision #1), so this reuses the EXACT SAME authorization the
  // existing voice-room-transfer-host WS message already uses, not a new
  // rule invented for this REST route.
  if (!(await roomAuthorizationService.isHostOrModerator(actorUserId, session.roomId))) {
    return { outcome: "forbidden" };
  }

  await endSessionInternal(session, actorUserId, "ended_by_host");
  return { outcome: "ended" };
}

/**
 * Shared by both a host-initiated end and an auto-teardown-on-empty leave.
 * Reuses the EXACT SAME session-teardown primitives server.ts's handleLeave
 * already calls for the "room went empty via WS" case
 * (roomAuthorizationService.teardownVoiceRoomSession +
 * redis/voiceRoomState.ts's teardownVoiceRoomState) — this is not a second
 * teardown implementation.
 *
 * `voice-room-session-ended` is broadcast so any client still connected via
 * WS to this room (for the host-initiated `"ended_by_host"` case
 * specifically — an `"auto_emptied"` teardown by definition has nobody
 * left to notify) learns the session is over. KNOWN LIMITATION: this does
 * NOT forcibly close those clients' raw WebSocket connections or their
 * LiveKit connections — main-app's client is expected to react to this
 * broadcast the same way it already must react to other server-driven
 * signals (e.g. `participant-removed`) by disconnecting its own LiveKit
 * session and sending a WS `leave`. Their stale `room_members` absence
 * (already deleted by teardownVoiceRoomSession below) means any further
 * host-only action they attempt is correctly rejected in the meantime —
 * this is a UI-lag concern, not an authorization gap.
 */
async function endSessionInternal(session: VoiceSessionRow, actorUserId: string, reason: "ended_by_host" | "auto_emptied"): Promise<void> {
  await pool.query("UPDATE world_voice_sessions SET status = 'ended', ended_at = now() WHERE id = $1 AND status = 'active'", [session.id]);
  await roomAuthorizationService.teardownVoiceRoomSession(session.roomId);
  await teardownVoiceRoomState(session.roomId);

  if (reason === "ended_by_host") {
    await broadcastToRoom(session.roomId, { type: "voice-room-session-ended", roomId: session.roomId, endedBy: actorUserId });
  }

  logAudit(
    "world_voice_room_session_ended",
    { sessionId: session.id, roomId: session.roomId, worldId: session.worldId, actorUserId, reason },
    true,
  );
}

/**
 * Hook for server.ts's handleLeave (Phase 16 step 5's pre-existing
 * `roomNowEmpty` branch) — the ONE integration point this REST layer adds
 * to the existing WS teardown path, so `world_voice_sessions` doesn't go
 * stale when a session's last participant leaves via the ORDINARY WS
 * `leave`/disconnect path rather than this file's own REST `leave`. A
 * plain no-op if no active `world_voice_sessions` row exists for this
 * world (e.g. a world-voice room that was only ever used via the WS path
 * before this REST layer existed, or already ended) — never throws, since
 * handleLeave's own teardown must not be blocked by this metadata layer.
 */
export async function endActiveSessionForRoomIfAny(worldId: string, roomId: string): Promise<void> {
  const session = await getActiveSessionRowForWorld(worldId);
  if (!session || session.roomId !== roomId) return;
  await pool.query("UPDATE world_voice_sessions SET status = 'ended', ended_at = now() WHERE id = $1 AND status = 'active'", [session.id]);
  logAudit("world_voice_room_session_ended", { sessionId: session.id, roomId, worldId, actorUserId: "system", reason: "auto_emptied" }, false);
}

// -----------------------------------------------------------------------------
// Mute / promote
// -----------------------------------------------------------------------------

export type MuteParticipantOutcome = "not_found" | "forbidden" | "muted";

/**
 * Mutes/unmutes SOMEONE ELSE — host/moderator-only (same authorization as
 * the pre-existing host-mute-participant WS message). Self-mute is
 * deliberately NOT this route: it needs no server round trip at all — a
 * participant simply stops publishing their own LiveKit audio track
 * client-side, exactly how self-mute already works for ordinary calls in
 * this app (confirmed by grep: no "self-mute" WS message type exists
 * anywhere in this repo either).
 */
export async function muteParticipant(sessionId: string, actorUserId: string, targetUserId: string, muted: boolean): Promise<MuteParticipantOutcome> {
  const session = await getSessionById(sessionId);
  if (!session || session.status !== "active") return "not_found";

  if (!(await roomAuthorizationService.isHostOrModerator(actorUserId, session.roomId))) return "forbidden";
  // Medium round 7 (WLD-B33): only someone actually in the room can be muted.
  if ((await roomAuthorizationService.getRoomMemberRole(session.roomId, targetUserId)) === null) return "not_found";

  logAudit(
    "world_voice_room_rest_participant_mute_changed",
    { sessionId, roomId: session.roomId, worldId: session.worldId, actorUserId, targetId: targetUserId, muted },
    false,
  );

  // Reuses the EXACT SAME broadcast shape the existing
  // host-mute-participant WS message already sends
  // (server.ts's handleHostMuteParticipant) — a client listening for
  // "participant-mute-changed" gets an identical signal regardless of
  // whether the mute was triggered via WS or this REST route.
  // Medium round 7 (WLD-B33): a mute is enforced, not only announced: it
  // lasts through a rejoin, and LiveKit stops their microphone track now.
  await setHostMuted(session.roomId, targetUserId, muted);
  if (muted) await muteInSfuRoom(session.roomId, targetUserId);
  await broadcastToRoom(session.roomId, { type: "participant-mute-changed", targetId: targetUserId, muted, changedBy: actorUserId });

  return "muted";
}

export type PromoteParticipantOutcome = "not_found" | "forbidden" | "promoted";

/**
 * Promotes a listener to speaker — host-only (isHostOrModerator; folds in
 * the world owner/admin override, same as end/mute above). Behaves
 * identically across all three room formats — see this file's module doc
 * comment (FORMAT INTERPRETATION) for why 'stage'-only gating was
 * considered and rejected.
 *
 * Reuses `redis/voiceRoomState.ts`'s existing `addSpeaker` — the same
 * Redis speaker-set mechanism the pre-existing `voice-room-approve-speaker`
 * WS message already uses, not a second implementation — and mirrors that
 * handler's exact broadcast shape (`voice-room-speaker-approved`) so an
 * already-connected WS client reacts identically either way.
 *
 * Known, deliberate limitation, inherited unchanged from the pre-existing
 * system (see mediaServerAdapter.ts's mintToken doc comment): an
 * ALREADY-CONNECTED listener's live LiveKit token is not retroactively
 * upgraded — LiveKit access tokens are immutable once issued. This
 * self-heals on the promoted participant's next reconnect/token refresh
 * (their token is re-minted with their now-current Redis-tracked role),
 * not instantaneously while already connected. Not something this REST
 * route could fix without server-side `RoomServiceClient.
 * updateParticipantPermissions` support, which the pre-existing adapter
 * does not implement.
 */
export async function promoteParticipant(sessionId: string, actorUserId: string, targetUserId: string): Promise<PromoteParticipantOutcome> {
  const session = await getSessionById(sessionId);
  if (!session || session.status !== "active") return "not_found";

  if (!(await roomAuthorizationService.isHostOrModerator(actorUserId, session.roomId))) return "forbidden";
  // Medium round 7 (WLD-B33): only a World member who is in the room can be made a speaker.
  if (!(await getMember(session.worldId, targetUserId))) return "not_found";
  if ((await roomAuthorizationService.getRoomMemberRole(session.roomId, targetUserId)) === null) return "not_found";

  await addVoiceRoomSpeaker(session.roomId, targetUserId);

  logAudit(
    "world_voice_room_rest_speaker_promoted",
    { sessionId, roomId: session.roomId, worldId: session.worldId, actorUserId, targetId: targetUserId },
    false,
  );

  await broadcastToRoom(session.roomId, { type: "voice-room-speaker-approved", targetId: targetUserId, approvedBy: actorUserId });

  return "promoted";
}
