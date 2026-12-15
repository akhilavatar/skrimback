// -----------------------------------------------------------------------------
// Postgres-backed room/call authorization (Phase 6b, extended in 3b for
// host/moderator roles, room capacity, and room lock).
//
// Replaces the claims-based placeholder (ClaimsBasedRoomAuthorizationService
// in src/auth/roomAuthorization.ts — kept in that file, unused, as a
// documented fallback reference) now that `rooms`, `room_members`, and
// `call_invites` tables exist (see migrations/):
//
//   - canJoinRoom(user, roomId, options): implements the shared
//     `RoomAuthorizationService` interface. An EXISTING `room_members` row
//     for (roomId, userId) always authorizes the join (a "rejoin" —
//     bypasses both the lock and capacity checks below). Otherwise (a
//     user who isn't already on the roster): rejects if the room is
//     locked, or if `room_members` is already at `rooms.capacity`;
//     otherwise authorizes the join. This is the ACTIVE implementation
//     wired in at the interface's one call site in server.ts (handleJoin).
//
//     Ad hoc room-join fix: a `rooms` row not existing at all used to be an
//     unconditional rejection — but ad hoc call rooms (1:1 calls, group
//     call grid, GroupCollabCallPanel — all joined by main-app's
//     callEngine.ts, keyed by chatId) never go through `POST /streams` and
//     so never get a `rooms` row provisioned any other way. When
//     `options.allowAdHocProvision` is true (server.ts's handleJoin sets
//     this specifically for a plain call join — see that file for exactly
//     which callers opt in/out), a missing room is now auto-created here as
//     `room_type: AD_HOC_CALL_ROOM_TYPE`, `visibility: 'private_invite'`
//     (never publicly discoverable — see streamRegistry.ts's
//     listStreams/listTrendingStreams, which additionally filter to
//     STREAM_ROOM_TYPES only, as defense in depth against this row ever
//     leaking into discovery regardless of visibility), and no
//     title/discovery metadata. Race-safe: see provisionAdHocCallRoom's doc
//     comment below for how concurrent first-joiners resolve to the same
//     row without a duplicate-insert error. `allowAdHocProvision` is decided
//     PER CALL, not globally — a "streamer"/"viewer" join, or an explicit
//     stream-rejoin (server.ts's handleRejoinStream), never sets it, so a
//     genuinely nonexistent/typo'd/deleted stream room is still correctly
//     rejected, not silently auto-vivified.
//   - ensureRoomMembership: provisions a `room_members` row the FIRST time
//     a new (non-roster) user's join is authorized by the capacity/lock
//     check above — called from server.ts's handleJoin right after a
//     successful canJoinRoom, so a user who joined this way has a normal
//     roster row for any future rejoin, mute/remove targeting, etc.
//     Defaults to role 'member', but accepts an optional 'host' request
//     (see the role-assignment-gap fix below) so an ad hoc call room —
//     one with no `POST /streams`-provisioned `stream_hosts`/`room_members`
//     host row — can still end up with a real host, instead of every
//     participant being stuck unable to pass canManageStreamChat.
//
//     A 'host' request is NOT trusted blindly from the client: it only
//     succeeds if this INSERT is the one that wins
//     `room_members_one_host_per_room_idx` (migration
//     1732000000000_room-members-one-host-per-room.cjs), a partial unique
//     index on `room_members(room_id) WHERE role = 'host'`. That makes
//     "first successful host-claim for this room, at the database level"
//     the tie-breaking rule — race-safe under near-simultaneous joins
//     (concurrent INSERTs racing for the same unique index are serialized
//     by Postgres itself, so exactly one wins) and immune to a later
//     malicious/mistaken `asHost` claim stealing host from a room that
//     already has one (that INSERT hits the same unique-violation path and
//     falls back to 'member'). A rejoin (existing room_members row) is
//     always a no-op regardless of the requested role, via
//     `ON CONFLICT DO NOTHING` — so a host who disconnects and rejoins
//     keeps their role, and a non-host can never retroactively upgrade by
//     resending `asHost: true` on a later join.
//
//     Real `POST /streams` rooms are unaffected: `streamRegistry.ts`'s
//     `createStream` already inserts the creator's `room_members` row with
//     role = 'host' directly, inside the same transaction as the room's
//     own creation — committed before any WebSocket join for that room is
//     even possible. So by the time any participant's `handleJoin` runs
//     `ensureRoomMembership`, that room's one 'host' slot in the unique
//     index is already claimed; any `asHost` request from a non-creator
//     participant safely falls back to 'member', same as the race-loser
//     case above.
//   - canAuthorizeOffer / canAuthorizeAnswer: additional methods (beyond the
//     shared interface) backed by `call_invites`, for authorizing specific
//     1:1 signaling steps between an inviter and invitee in a room.
//   - isHostOrModerator / canLockRoom / canMuteParticipant /
//     canRemoveParticipant (Phase 3b): host/moderator-only room-control
//     authorization, backed by `room_members.role`. Exposed as separate,
//     action-named methods (rather than one generic role check) so a
//     later phase can tighten any ONE of them (e.g. "only host, not
//     moderator, can remove a participant") without touching call sites.
//   - setRoomLocked / removeRoomMember (Phase 3b): the actual state
//     changes those actions perform once authorized.
//
// Scope note: per the Phase 6b instructions, canAuthorizeOffer/Answer are
// added here so the service is ready for that check, but are NOT called
// from server.ts's handleRelay — wiring per-message call-invite enforcement
// into the offer/answer relay path is explicitly out of scope for this
// phase (that touches relay logic). A later phase can call these once that
// wiring is planned.
//
// Fix (room-authorization/SFU verification pass 2, 2026-07-15, finding
// P1.1e): the "Scope note" above described the OFFER/ANSWER relay path
// specifically — but a second, broader gap existed at canJoinRoom itself:
// an ad hoc call room (visibility 'private_invite') had NO membership/invite
// boundary at join time at all. Any authenticated user who learned/guessed a
// call's roomId could join outright — canJoinRoom's only checks for a
// non-member were room.locked and capacity, both permissive by default.
//
// Fixed here, scoped deliberately to `room_type === AD_HOC_CALL_ROOM_TYPE`
// only (not every 'private_invite'-visibility room — a real `POST /streams`
// room a host explicitly marked 'private_invite' has its own, separate,
// untouched access model; broadening this to all private_invite rooms was
// not what this finding reported or tested, and risks regressing stream
// flows this task never examined):
//
//   - The room creator (whoever's join wins `provisionAdHocCallRoom`'s
//     race — `created_by`) always succeeds, never needing a call_invites
//     row for themselves (including a race where the SAME user's own second
//     device loses the provisioning race — `created_by` is still their own
//     userId either way, since both racing INSERTs carry the same
//     joiningUserId in that case).
//   - Any other, non-member joiner to an ad hoc room must have an active
//     (`pending` or `accepted`) `call_invites` row naming them as
//     `invitee_id` for that room — checked by `hasActiveInviteForJoin`,
//     deliberately NOT restricted to a specific inviter (unlike
//     canAuthorizeOffer/canAuthorizeAnswer above, which DO need a specific
//     (inviter, invitee) pair for offer/answer authorization) — for a join
//     decision, "was this user invited by ANYONE to this room" is the
//     right question; a group call may have been started by any one of
//     several participants.
//
// Invite creation, so this isn't a check with no legitimate way to satisfy
// it: `canJoinRoom`'s `options.inviteeIds` (server.ts's handleJoin threads
// this through from the join message's new optional `inviteeIds` field —
// see that schema's doc comment) is consumed ONLY on the exact call that
// wins `provisionAdHocCallRoom`'s race (i.e., the room's creator), which
// bulk-creates `call_invites` rows (status 'accepted' — auto-accepted, same
// convention as `streamRegistry.ts`'s "creating your own stream makes you
// primary_host, auto-accepted" reasoning) for each listed userId. This
// mirrors `asHost`'s existing pattern (an optional join-message field the
// initiator sets, honored only in the specific circumstance where honoring
// it is meaningful) rather than introducing a whole new invite-management
// message type — main-app's callEngine.ts already knows every callee's
// userId at the moment it calls `join` to start a call, so this is a
// natural, low-effort adoption point, not a new capability main-app has to
// build from scratch.
// -----------------------------------------------------------------------------

import { randomUUID } from "node:crypto";
import type { AuthenticatedUser } from "../types/auth.types.js";
import type { RoomAuthorizationService } from "../auth/roomAuthorization.js";
import { pool } from "../db/pool.js";
import { logAudit } from "../logger.js";
import { AD_HOC_CALL_ROOM_TYPE, STREAM_ROOM_TYPES, WORLD_VOICE_ROOM_TYPE, parseWorldVoiceRoomId, worldVoiceRoomId } from "../types/room.types.js";
import { canUserBeInPairRoom, pairRoomPeer } from "./pairRoomId.js";
import { areBlockedEitherDirection } from "./privacyService.js";
import { isAcceptedStreamHost } from "./streamAuthorizationService.js";
import { isWorldManager } from "./worldsService.js";
import { isLocked as isVoiceRoomLocked } from "../redis/voiceRoomState.js";
import { wasRemovedFromRoom } from "../redis/roomModeration.js";
import { config } from "../config.js";
import { isGroupMember } from "./groupsService.js";

/** call_invites.status values that permit answering/relaying signaling for that invite. */
const ACTIVE_INVITE_STATUSES = new Set(["pending", "accepted"]);

/** room_members.role values authorized for host/moderator-only actions (Phase 3b). */
const HOST_OR_MODERATOR_ROLES = new Set(["host", "moderator"]);

/** The two roles `ensureRoomMembership` can be asked to provision — never 'moderator' (that's assigned by separate, existing tooling, not on join). */
export type RoomMemberRole = "host" | "member";

/** Postgres error code for a unique-constraint violation. */
const PG_UNIQUE_VIOLATION = "23505";

/** Name of the partial unique index enforcing "at most one 'host' per room" — see migration 1732000000000_room-members-one-host-per-room.cjs. */
const ONE_HOST_PER_ROOM_INDEX = "room_members_one_host_per_room_idx";

function isOneHostPerRoomViolation(err: unknown): boolean {
  return (
    typeof err === "object" &&
    err !== null &&
    "code" in err &&
    (err as { code?: unknown }).code === PG_UNIQUE_VIOLATION &&
    "constraint" in err &&
    (err as { constraint?: unknown }).constraint === ONE_HOST_PER_ROOM_INDEX
  );
}

type RoomJoinCheckRow = { locked: boolean; capacity: number | null; room_type: string; created_by: string };

/** Fix round 2 (CALL-B11): what a live stream join is checked against. */
type StreamJoinCheckRow = { room_type: string; created_by: string; status: string; visibility: string | null; min_age: number | null };

/** Fix round 2 (CALL-B11): stream statuses a viewer may join. A scheduled stream isn't on yet; an ended one is over. */
const JOINABLE_STREAM_STATUSES = new Set(["live", "paused"]);

function isStreamRoomType(roomType: string): boolean {
  return (STREAM_ROOM_TYPES as readonly string[]).includes(roomType);
}

export class PostgresRoomAuthorizationService implements RoomAuthorizationService {
  async canJoinRoom(
    user: AuthenticatedUser,
    roomId: string,
    options: { allowAdHocProvision?: boolean; inviteeIds?: readonly string[] } = {},
  ): Promise<boolean> {
    // Group chats: the live room is the group's id, and ONLY current group
    // members may join — checked on every join (even a rejoin), so someone
    // removed from the group can't get back into its room.
    if (roomId.startsWith("gconv-")) {
      if (!(await isGroupMember(roomId, user.userId))) return false;
      await pool.query(
        `INSERT INTO rooms (room_id, created_by, room_type, metadata, status, visibility)
         VALUES ($1, $2, 'group_chat', '{}'::jsonb, 'live', 'private_invite') ON CONFLICT (room_id) DO NOTHING`,
        [roomId, user.userId],
      );
      return true;
    }

    // Fix round 2 (CALL-B12): a 1:1 room ("chat_<a>_<b>" / "dm_<a>_<b>")
    // is only ever for the two people its id was built from. Anyone else is
    // refused, even if they got in (or created the room) first — before
    // this, the first person to join an unknown 1:1 room id became its
    // owner and could lock the real pair out of their own chat or call.
    if (!canUserBeInPairRoom(roomId, user.userId)) return false;

    // Fix round 2 (CALL-B11): a live stream checks who may watch on EVERY
    // join, rejoins included, so being blocked by the streamer or the
    // stream ending also keeps out someone who was already in once.
    const streamRow = await this.fetchStreamForJoinCheck(roomId);
    if (streamRow && !(await this.canWatchStream(roomId, streamRow, user.userId))) return false;

    const isExistingMember = await this.isRoomMember(roomId, user.userId);
    if (isExistingMember) return true; // rejoin — bypasses lock and capacity below

    // Phase 16 (worlds voice rooms): special-cased here, BEFORE the generic
    // fetchRoomForJoinCheck/ad-hoc-provision flow below — same precedent as
    // the GLOBAL_SIGNALING_ROOM_ID check further down in this method. A
    // world-voice roomId is deterministic (worldVoiceRoomId(worldId), see
    // room.types.ts) and recognizable from its shape alone, so this never
    // needs to read the `rooms` table first to decide which branch to take.
    // See canJoinWorldVoiceRoom's doc comment for the real access boundary
    // (a real world_members row) and why call_invites is never consulted
    // here.
    const worldVoiceWorldId = parseWorldVoiceRoomId(roomId);
    if (worldVoiceWorldId !== null) {
      return this.canJoinWorldVoiceRoom(roomId, worldVoiceWorldId, user.userId);
    }

    let roomRow = await this.fetchRoomForJoinCheck(roomId);

    if (!roomRow && options.allowAdHocProvision) {
      roomRow = await this.provisionAdHocCallRoom(roomId, user.userId);
    }

    if (!roomRow) return false; // room doesn't exist, and this join isn't eligible to create it

    if (roomRow.locked) return false;

    // Fix P1.1e: ad hoc room membership/invite boundary — see this file's
    // module doc comment for the full design. Scoped to ad hoc call rooms
    // only; real POST /streams rooms are untouched. The room's creator
    // (created_by) never needs an invite for themselves — note this is
    // NOT the same thing as "this call is the one that just provisioned
    // the room": `provisionAdHocCallRoom` returns the SAME row (with the
    // SAME created_by) to every concurrent racer regardless of which one's
    // INSERT actually won, so `created_by === user.userId` is the correct
    // "am I the creator" test, not "did I just take the provisioning
    // branch." Also covers the narrow same-user-two-devices provisioning
    // race (the losing device's join still sees created_by === its own
    // userId, since both racing INSERTs carried the same joiningUserId).
    // Room-join fix (2026-07-16): GLOBAL_SIGNALING_ROOM exemption. This one
    // well-known roomId is main-app's shared presence/rendezvous room —
    // every authenticated user joins it on connect, regardless of whether
    // they have any active call or chat, so the P1.1e invite boundary
    // (below) can never be satisfiable for it the normal way (there is no
    // single "creator" who could ever invite the whole userbase). Scoped to
    // this ONE roomId via a plain string-equality allowlist check, deliberately
    // BEFORE the AD_HOC_CALL_ROOM_TYPE branch below — every other ad hoc
    // room (1:1 pair, group call) still goes through the exact same invite
    // check it did before this fix; this is not a general relaxation of
    // P1.1e. No call-specific data (offers/answers/media-routing-plan) is
    // ever expected to flow through this room — that remains true after
    // this fix, since nothing here changes room_type or the SFU/mesh
    // selection path, only the invite-boundary check for THIS roomId.
    if (roomId === config.globalSignalingRoomId) {
      return true;
    }

    const isCreator = roomRow.created_by === user.userId;
    // Fix round 2 (CALL-B12): either of the two people in a 1:1 room may
    // always join it, whoever happened to open it first.
    const isPairParty = pairRoomPeer(roomId, user.userId) !== null;
    if (roomRow.room_type === AD_HOC_CALL_ROOM_TYPE && isPairParty && !isCreator) {
      // Allowed: falls through to the capacity check below.
    } else if (roomRow.room_type === AD_HOC_CALL_ROOM_TYPE) {
      if (isCreator) {
        // isExistingMember was already false above, so reaching here means
        // this is genuinely the creator's own FIRST join — safe to create
        // invites unconditionally rather than needing a separate
        // "did I just provision this room" flag.
        if (options.inviteeIds && options.inviteeIds.length > 0) {
          await this.createInvites(roomId, user.userId, options.inviteeIds);
        }
      } else {
        const invited = await this.hasActiveInviteForJoin(roomId, user.userId);
        if (!invited) return false;
      }
    }

    if (roomRow.capacity !== null) {
      const countResult = await pool.query<{ count: string }>(
        "SELECT COUNT(*)::text AS count FROM room_members WHERE room_id = $1",
        [roomId],
      );
      const memberCount = Number(countResult.rows[0]?.count ?? 0);
      if (memberCount >= roomRow.capacity) return false;
    }

    return true;
  }

  /** Fix round 2 (CALL-B11): the stream fields a join is checked against, or undefined when this room isn't a live stream. */
  private async fetchStreamForJoinCheck(roomId: string): Promise<StreamJoinCheckRow | undefined> {
    const result = await pool.query<StreamJoinCheckRow>(
      "SELECT room_type, created_by, status, visibility, min_age FROM rooms WHERE room_id = $1",
      [roomId],
    );
    const row = result.rows[0];
    return row && isStreamRoomType(row.room_type) ? row : undefined;
  }

  /** Fix round 2 (CALL-B11): true for the stream's creator and its accepted co-hosts. */
  private async isStreamHost(roomId: string, createdBy: string, userId: string): Promise<boolean> {
    if (createdBy === userId) return true;
    return isAcceptedStreamHost(roomId, userId);
  }

  /**
   * Fix round 2 (CALL-B11): may this person watch this live stream?
   * Before this, knowing (or guessing) a stream's room id was enough to
   * join it, whatever its visibility, age limit or status. Now:
   *   - the streamer and accepted co-hosts always may;
   *   - nobody else may join a stream that is scheduled (not on yet) or ended;
   *   - nobody blocked with the streamer (either way) may;
   *   - an age-limited stream needs a date of birth on file that meets it;
   *   - "public" is open to everyone signed in; "followers_only",
   *     "subscribers" and "community" need you to follow the streamer
   *     (there is no paid-subscription system on the server yet, so
   *     following is the closest real check) or an invite;
   *     "private_invite" needs an invite.
   */
  private async canWatchStream(roomId: string, row: StreamJoinCheckRow, userId: string): Promise<boolean> {
    if (await this.isStreamHost(roomId, row.created_by, userId)) return true;
    if (!JOINABLE_STREAM_STATUSES.has(row.status)) return false;
    if (await areBlockedEitherDirection(userId, row.created_by)) return false;

    if (row.min_age !== null && row.min_age > 0) {
      const ageResult = await pool.query<{ computed_age: number }>(
        `SELECT EXTRACT(YEAR FROM age(current_date, date_of_birth))::int AS computed_age
           FROM users WHERE user_id = $1 AND date_of_birth IS NOT NULL`,
        [userId],
      );
      const age = ageResult.rows[0]?.computed_age;
      if (age === undefined || age < row.min_age) return false;
    }

    const visibility = row.visibility ?? "public";
    if (visibility === "public") return true;
    if (await this.hasActiveInviteForJoin(roomId, userId)) return true;
    if (visibility === "private_invite") return false;
    const follows = await pool.query("SELECT 1 FROM follows WHERE follower_id = $1 AND followee_id = $2 LIMIT 1", [
      userId,
      row.created_by,
    ]);
    return (follows.rowCount ?? 0) > 0;
  }

  /**
   * Fix round 2 (CALL-B11): for a live stream room, whether this person is
   * one of its hosts (creator or accepted co-host). Returns null when the
   * room isn't a live stream at all. Used by server.ts to decide who gets
   * to send video and sound into the stream.
   */
  async getStreamHostStatus(roomId: string, userId: string): Promise<{ isHost: boolean } | null> {
    const row = await this.fetchStreamForJoinCheck(roomId);
    if (!row) return null;
    return { isHost: await this.isStreamHost(roomId, row.created_by, userId) };
  }

  private async fetchRoomForJoinCheck(roomId: string): Promise<RoomJoinCheckRow | undefined> {
    const room = await pool.query<RoomJoinCheckRow>("SELECT locked, capacity, room_type, created_by FROM rooms WHERE room_id = $1", [
      roomId,
    ]);
    return room.rows[0];
  }

  /**
   * Bulk-creates `call_invites` rows for a set of invitees, auto-accepted
   * (see this file's module doc comment for why 'accepted', not 'pending').
   * Only ever called for the room's creator's own provisioning join (see
   * canJoinRoom above) — never trusts a non-creator's `inviteeIds` claim.
   * `ON CONFLICT DO NOTHING` on `call_id`'s primary key is defensive only
   * (each row gets a fresh randomUUID, so a real collision is not expected);
   * a duplicate (roomId, inviteeId) pair across multiple rows is harmless —
   * `hasActiveInviteForJoin` only checks for existence, not uniqueness.
   */
  private async createInvites(roomId: string, inviterId: string, inviteeIds: readonly string[]): Promise<void> {
    const uniqueInviteeIds = [...new Set(inviteeIds)].filter((id) => id !== inviterId);
    if (uniqueInviteeIds.length === 0) return;

    await Promise.all(
      uniqueInviteeIds.map((inviteeId) =>
        pool.query(
          `INSERT INTO call_invites (call_id, room_id, inviter_id, invitee_id, status)
           VALUES ($1, $2, $3, $4, 'accepted')
           ON CONFLICT (call_id) DO NOTHING`,
          [randomUUID(), roomId, inviterId, inviteeId],
        ),
      ),
    );
    logAudit("adhoc_room_invites_created", { roomId, actorUserId: inviterId, inviteeCount: uniqueInviteeIds.length }, false);
  }

  /** @returns whether ANY active call_invites row names `userId` as invitee_id for this room, regardless of who sent it. */
  private async hasActiveInviteForJoin(roomId: string, userId: string): Promise<boolean> {
    const result = await pool.query<{ status: string }>(
      `SELECT status FROM call_invites WHERE room_id = $1 AND invitee_id = $2 AND status = ANY($3::text[]) LIMIT 1`,
      [roomId, userId, [...ACTIVE_INVITE_STATUSES]],
    );
    return (result.rowCount ?? 0) > 0;
  }

  /**
   * Auto-creates a `rooms` row for an ad hoc call join whose roomId has no
   * row at all yet. Race-safe under concurrent first-joiners (e.g. two
   * participants opening a 1:1 call at nearly the same moment): the INSERT
   * uses `ON CONFLICT (room_id) DO NOTHING`, so at most one concurrent call
   * actually creates the row; every other caller's INSERT affects zero rows
   * and falls through to re-reading whatever row DID get created — by this
   * call, a concurrent racer, or (in the rarer case) a real
   * `POST /streams` room that got created in the gap between this method's
   * caller finding no row and this INSERT running. Either way, every caller
   * ends up authorizing against the SAME row, so there's no scenario where
   * two rows get created for one roomId or where a caller sees a different
   * outcome than the room that actually exists.
   *
   * `created_by` is set to whichever joiner's INSERT actually wins the
   * race — there's no single "owner" concept for an ad hoc group call, and
   * `rooms.created_by` is NOT NULL, so the winning joiner is the only
   * correct value available here. This is independent of `room_members`
   * host assignment (`ensureRoomMembership` below / server.ts's
   * `asHost` handling): that's a separate, already race-safe mechanism
   * (a partial unique index, not a first-write-wins INSERT), and a user
   * whose join wins THIS race is not automatically granted 'host' — they
   * still need a successful `asHost: true` claim, same as anyone else.
   */
  private async provisionAdHocCallRoom(roomId: string, joiningUserId: string): Promise<RoomJoinCheckRow> {
    const result = await pool.query<RoomJoinCheckRow>(
      `INSERT INTO rooms (room_id, created_by, room_type, metadata, status, visibility)
       VALUES ($1, $2, $3, '{}'::jsonb, 'live', 'private_invite')
       ON CONFLICT (room_id) DO NOTHING
       RETURNING locked, capacity, room_type, created_by`,
      [roomId, joiningUserId, AD_HOC_CALL_ROOM_TYPE],
    );

    const created = result.rows[0];
    if (created) {
      logAudit("adhoc_room_provisioned", { roomId, actorUserId: joiningUserId }, false);
      return created;
    }

    // Lost the race — some other concurrent INSERT (or a genuine
    // POST /streams room created in the same gap) won. Re-read: the row
    // now unconditionally exists, so this never returns undefined.
    const existing = await this.fetchRoomForJoinCheck(roomId);
    if (!existing) {
      throw new Error(`provisionAdHocCallRoom: room '${roomId}' still missing after a lost insert race`);
    }
    return existing;
  }

  /**
   * Feature: Veil invite protocol (src/veilInvitesRegistry.ts,
   * src/services/veilInvitesService.ts). Establishes a real, joinable ad
   * hoc room for exactly two users OUTSIDE the normal join-time flow —
   * called when a Veil invite is ACCEPTED, before either user has ever
   * sent a WS `join` for this roomId. Reuses the EXACT SAME
   * provisionAdHocCallRoom + createInvites machinery `canJoinRoom`'s own
   * `inviteeIds` handling already relies on for a call's ad hoc room — not
   * a second, parallel implementation — so a Veil-connected pair joins
   * through the identical P1.1e invite-boundary check as every other ad
   * hoc room, and the existing WS chat relay (live-chat-message et al.,
   * server.ts) works for them immediately with zero further plumbing.
   *
   * Grants a MUTUAL accepted invite (both directions), not the usual
   * single-direction "creator invites others" shape a call's `inviteeIds`
   * produces — neither user is meaningfully "the host" of a Veil chat.
   * Whichever of them happens to call this first becomes `rooms.created_by`
   * (an incidental side effect of provisionAdHocCallRoom's race-safe
   * `ON CONFLICT DO NOTHING` insert, not a privilege — the creator bypasses
   * the invite check entirely per canJoinRoom's `isCreator` branch, so the
   * OTHER user's own accepted invite, granted here, is what lets THEM join
   * regardless of who won that race). Safe to call more than once for the
   * same pair (e.g. re-accepting after this repo's own idempotent
   * already_connected short-circuit) — every statement underneath is
   * already idempotent (`ON CONFLICT DO NOTHING`).
   */
  async ensureMutualAdHocRoom(roomId: string, userIdA: string, userIdB: string): Promise<void> {
    await this.provisionAdHocCallRoom(roomId, userIdA);
    await this.createInvites(roomId, userIdA, [userIdB]);
    await this.createInvites(roomId, userIdB, [userIdA]);
  }

  // -------------------------------------------------------------------
  // Phase 16: worlds voice rooms.
  // -------------------------------------------------------------------

  /**
   * The access boundary here is a real `world_members` row for `worldId`,
   * not an invite list: unlike an ad hoc call room (which has NO OTHER
   * membership concept, and so genuinely needs call_invites — see P1.1e's
   * module doc comment above), a world voice room already inherits a real,
   * pre-existing membership boundary from Phase 14. Being a `world_members`
   * row already implies the private-world request/approve gate (and, per
   * the Phase 14 payment-enforcement fix, the paid-world payment gate) were
   * satisfied at WORLD-join time — re-deriving either of those checks here
   * would just duplicate a decision `worldsService.ts` already made.
   *
   * Auto-provisions the room (and pre-commits SFU topology) on every
   * authorized join via provisionWorldVoiceRoom below — cheap and race-safe
   * even when the room already exists (ON CONFLICT DO NOTHING).
   *
   * Lock check (Phase 16 step 4): consults voiceRoomState.ts's Redis lock
   * flag, NOT the generic `rooms.locked` column ordinary call/stream rooms
   * use — a world-voice room's lock must reset PER SESSION (cleared at
   * teardown, server.ts's handleLeave), not persist across a world's
   * voice-room sessions the way `rooms.locked` persists for an ordinary
   * room. This check runs AFTER confirming world membership but has no
   * effect on an already-a-member rejoin (canJoinRoom's isExistingMember
   * short-circuit above already returned true for that case) — mirrors the
   * existing "rejoin bypasses lock" precedent for ordinary rooms exactly.
   */
  private async canJoinWorldVoiceRoom(roomId: string, worldId: string, userId: string): Promise<boolean> {
    return (await this.checkWorldVoiceRoomAccess(roomId, worldId, userId)) === "ok";
  }

  /**
   * Same access check as `canJoinWorldVoiceRoom` above (real `world_members`
   * row required, Redis session-lock consulted, auto-provisions the room on
   * success), refactored out to a reason-returning form so a caller that
   * benefits from telling failure reasons apart — src/worldVoiceRegistry.ts's
   * REST routes, unlike a plain WS `join`'s single UNAUTHORIZED — can map
   * `"not_member"` to 403 and `"locked"` to a distinct "this room is
   * currently locked" response instead of one generic rejection. Exposed as
   * a public method (`checkWorldVoiceRoomAccessForRest` below) specifically
   * so that REST layer reuses this exact logic rather than re-deriving its
   * own membership/lock/provisioning check.
   */
  private async checkWorldVoiceRoomAccess(roomId: string, worldId: string, userId: string): Promise<"ok" | "not_member" | "locked" | "removed"> {
    const isMember = await pool.query("SELECT 1 FROM world_members WHERE world_id = $1 AND user_id = $2", [worldId, userId]);
    if ((isMember.rowCount ?? 0) === 0) return "not_member";
    // Medium round 7 (WLD-B33): someone the host removed can't rejoin right away.
    if (await wasRemovedFromRoom(roomId, userId)) return "removed";

    if (await isVoiceRoomLocked(roomId)) return "locked";

    await this.provisionWorldVoiceRoom(roomId, worldId, userId);
    return "ok";
  }

  /**
   * Public REST-facing entry point for src/worldVoiceRegistry.ts — computes
   * `roomId` from `worldId` itself (the same deterministic
   * `worldVoiceRoomId` convention the WS join path uses) so REST call sites
   * never need to import/re-derive that convention independently. See
   * `checkWorldVoiceRoomAccess` above for what this actually checks.
   */
  async checkWorldVoiceRoomAccessForRest(worldId: string, userId: string): Promise<"ok" | "not_member" | "locked" | "removed"> {
    return this.checkWorldVoiceRoomAccess(worldVoiceRoomId(worldId), worldId, userId);
  }

  /**
   * Race-safe under concurrent first-joiners, same `ON CONFLICT DO NOTHING`
   * + re-read-is-unnecessary pattern as provisionAdHocCallRoom (this
   * caller doesn't need the row's contents back, only whether ITS OWN call
   * was the one that created it, for audit-logging purposes — see that
   * method's doc comment for the full race-safety reasoning, which applies
   * identically here). `room_type` is fixed (always WORLD_VOICE_ROOM_TYPE),
   * unlike provisionAdHocCallRoom, which lets a genuine `POST /streams` row
   * win the same roomId in a rare gap — that scenario doesn't apply here,
   * since a world-voice roomId is never producible by any other room-
   * creation path.
   *
   * Fix (Phase 16 step 8 — SFU pre-commit): also persists
   * `media_topology = 'sfu'` the moment the room is (or already was)
   * provisioned — a world voice room's listener/speaker asymmetry needs
   * SFU's per-role token grants (see mediaServerAdapter.ts's `mintToken`)
   * from the very first participant, unlike an ordinary call room, which
   * only crosses to SFU once it actually exceeds
   * MESH_RECOMMENDED_MAX_PARTICIPANTS. Reuses setRoomMediaTopology's
   * existing `WHERE media_topology IS NULL` guard, so this is a safe no-op
   * on every join after the room's very first, and safe to call from every
   * concurrent racer regardless of which one's INSERT actually won above.
   */
  private async provisionWorldVoiceRoom(roomId: string, worldId: string, joiningUserId: string): Promise<void> {
    const result = await pool.query(
      `INSERT INTO rooms (room_id, created_by, room_type, metadata, status, visibility)
       VALUES ($1, $2, $3, '{}'::jsonb, 'live', 'private_invite')
       ON CONFLICT (room_id) DO NOTHING
       RETURNING room_id`,
      [roomId, joiningUserId, WORLD_VOICE_ROOM_TYPE],
    );
    if ((result.rowCount ?? 0) > 0) {
      logAudit("world_voice_room_provisioned", { roomId, worldId, actorUserId: joiningUserId }, false);
    }
    // Idempotent regardless of whether THIS call won the provisioning race
    // above — see this method's own doc comment.
    await this.setRoomMediaTopology(roomId, "sfu");
  }

  /**
   * Provisions a `room_members` row for a user whose join was just
   * authorized by `canJoinRoom` WITHOUT their already having one (i.e. a
   * first-time join under an open, unlocked, under-capacity room — as
   * opposed to the "already a member" rejoin path, which needs no
   * provisioning, and is always a no-op here regardless of `role`, via
   * `ON CONFLICT DO NOTHING`).
   *
   * `role` defaults to 'member'. A 'host' request is honored only if it
   * wins `room_members_one_host_per_room_idx` — see this file's module doc
   * comment for the full first-claim-wins tie-break and why real
   * `POST /streams` rooms can't be affected by it.
   *
   * @returns `true` only if THIS call is the one that just granted 'host'
   * (i.e. actually inserted the row as 'host') — `false` for every other
   * outcome (plain member insert, no-op rejoin, or a lost host-claim race).
   */
  async ensureRoomMembership(userId: string, roomId: string, role: RoomMemberRole = "member"): Promise<boolean> {
    if (role === "host") {
      try {
        const result = await pool.query(
          `INSERT INTO room_members (room_id, user_id, role, invited_at, joined_at)
           VALUES ($1, $2, 'host', now(), now())
           ON CONFLICT (room_id, user_id) DO NOTHING`,
          [roomId, userId],
        );
        // rowCount > 0 means this call's INSERT actually created the row
        // (as opposed to a no-op rejoin via ON CONFLICT DO NOTHING) — the
        // only case where THIS call is the one that granted host.
        if ((result.rowCount ?? 0) > 0) return true;
        return false;
      } catch (err) {
        if (!isOneHostPerRoomViolation(err)) throw err;
        // Lost the race (or this room already has a host from a prior
        // POST /streams-provisioned creation) — fall through and provision
        // a normal 'member' row instead, same as any other non-host join.
      }
    }

    await pool.query(
      `INSERT INTO room_members (room_id, user_id, role, invited_at, joined_at)
       VALUES ($1, $2, 'member', now(), now())
       ON CONFLICT (room_id, user_id) DO NOTHING`,
      [roomId, userId],
    );
    return false;
  }

  private async isRoomMember(roomId: string, userId: string): Promise<boolean> {
    const result = await pool.query("SELECT 1 FROM room_members WHERE room_id = $1 AND user_id = $2", [
      roomId,
      userId,
    ]);
    return (result.rowCount ?? 0) > 0;
  }

  async canAuthorizeOffer(inviterId: string, inviteeId: string, roomId: string): Promise<boolean> {
    return this.hasActiveInvite(roomId, inviterId, inviteeId);
  }

  async canAuthorizeAnswer(inviterId: string, inviteeId: string, roomId: string): Promise<boolean> {
    return this.hasActiveInvite(roomId, inviterId, inviteeId);
  }

  private async hasActiveInvite(roomId: string, inviterId: string, inviteeId: string): Promise<boolean> {
    const result = await pool.query<{ status: string }>(
      `SELECT status FROM call_invites
       WHERE room_id = $1 AND inviter_id = $2 AND invitee_id = $3
       ORDER BY created_at DESC LIMIT 1`,
      [roomId, inviterId, inviteeId],
    );
    const status = result.rows[0]?.status;
    return status !== undefined && ACTIVE_INVITE_STATUSES.has(status);
  }

  // -------------------------------------------------------------------
  // Phase 3b: host/moderator room-control authorization.
  // -------------------------------------------------------------------

  /**
   * Base check every host/moderator-only action below delegates to.
   *
   * Fix (Phase 16 decision #1): a world voice room's owner/admin may
   * moderate ANY session in their world, even one they aren't the current
   * host of — checked as a fallback AFTER the room_members role check
   * fails, so this never changes behavior for a room that already has a
   * matching host/moderator role, and never runs an extra query for the
   * common case. Scoped strictly to `WORLD_VOICE_ROOM_TYPE` rooms via the
   * deterministic roomId convention (`parseWorldVoiceRoomId`) — an
   * ORDINARY call/stream room has no "world" concept at all, so this
   * branch is simply unreachable for one (`parseWorldVoiceRoomId` returns
   * `null`) and every existing caller of this method
   * (`canLockRoom`/`canMuteParticipant`/`canRemoveParticipant`, all
   * pre-Phase-16) is completely unaffected for those rooms.
   */
  async isHostOrModerator(userId: string, roomId: string): Promise<boolean> {
    const result = await pool.query<{ role: string }>(
      "SELECT role FROM room_members WHERE room_id = $1 AND user_id = $2",
      [roomId, userId],
    );
    const role = result.rows[0]?.role;
    if (role !== undefined && HOST_OR_MODERATOR_ROLES.has(role)) return true;

    const worldId = parseWorldVoiceRoomId(roomId);
    if (worldId !== null) {
      return isWorldManager(worldId, userId);
    }
    return false;
  }

  /**
   * The PRECISE current room_members role for (roomId, userId), unlike
   * isHostOrModerator (which only answers "host or moderator, yes/no" and,
   * for world-voice rooms, folds in the owner/admin override). `null` if
   * no row exists at all. Exposed for callers that need to distinguish
   * "no membership" from "member" from "host" specifically — e.g.
   * server.ts's LiveKit per-role token-minting decision (Phase 16 step 7),
   * which must never fold the world-manager-override into what LiveKit
   * grant a participant gets (that override is a MODERATION capability,
   * not a claim about whether this user is the room's actual session
   * host).
   */
  async getRoomMemberRole(roomId: string, userId: string): Promise<"host" | "member" | null> {
    const result = await pool.query<{ role: string }>(
      "SELECT role FROM room_members WHERE room_id = $1 AND user_id = $2",
      [roomId, userId],
    );
    const role = result.rows[0]?.role;
    return role === "host" || role === "member" ? role : null;
  }

  /** Authorizes "host-lock-room" / "host-unlock-room". */
  async canLockRoom(userId: string, roomId: string): Promise<boolean> {
    return this.isHostOrModerator(userId, roomId);
  }

  /** Authorizes "host-mute-participant". */
  async canMuteParticipant(userId: string, roomId: string): Promise<boolean> {
    return this.isHostOrModerator(userId, roomId);
  }

  /** Authorizes "host-remove-participant". */
  async canRemoveParticipant(userId: string, roomId: string): Promise<boolean> {
    return this.isHostOrModerator(userId, roomId);
  }

  /** Sets `rooms.locked` — call only after `canLockRoom` authorizes it. */
  async setRoomLocked(roomId: string, locked: boolean): Promise<void> {
    await pool.query("UPDATE rooms SET locked = $2 WHERE room_id = $1", [roomId, locked]);
  }

  /**
   * Revokes a participant's room membership (deletes their `room_members`
   * row) — call only after `canRemoveParticipant` authorizes it. Does NOT
   * itself disconnect their live WebSocket connection; server.ts's
   * "host-remove-participant" handler does that separately (force-closing
   * their socket, mirroring src/ws/duplicateJoinGuard.ts's existing
   * force-disconnect pattern), since that's a WS/connection concern, not
   * an authorization-data concern.
   */
  async removeRoomMember(roomId: string, userId: string): Promise<void> {
    await pool.query("DELETE FROM room_members WHERE room_id = $1 AND user_id = $2", [roomId, userId]);
  }

  // -------------------------------------------------------------------
  // Phase 16 step 5: worlds voice rooms — session teardown.
  // -------------------------------------------------------------------

  /**
   * Called from server.ts's handleLeave the moment a world-voice room's
   * Redis membership hash hits zero (across every instance — see
   * roomState.ts's removeClientFromRoom / RemovedClientInfo.roomNowEmpty).
   * Deletes every `room_members` row for `roomId` so the world's NEXT
   * voice-room session starts fresh: the host claim
   * (`room_members_one_host_per_room_idx`) resets, since it's a partial
   * unique index scoped to rows that exist — with none left, the next
   * session's first `asHost: true` claim can win again, exactly like a
   * brand-new room. Without this, the world's first-ever host would be
   * PERMANENTLY locked in across every future session, since the claim
   * mechanism has no other way to relinquish a held 'host' row.
   *
   * Deliberately does NOT delete the `rooms` row itself, or reset
   * `media_topology` — the room's IDENTITY (roomId, room_type='world_voice',
   * media_topology='sfu') is meant to persist across sessions (see
   * room.types.ts's worldVoiceRoomId doc comment: one deterministic roomId
   * per world, reused by every session that world's voice room ever has),
   * only the SESSION-SCOPED membership/host-claim resets. The caller
   * (server.ts's handleLeave) is also responsible for clearing the
   * matching Redis ephemeral state (voiceRoomState.ts's
   * teardownVoiceRoomState) — a separate call, since that's Redis state
   * this Postgres-only service has no business touching directly.
   */
  async teardownVoiceRoomSession(roomId: string): Promise<void> {
    await pool.query("DELETE FROM room_members WHERE room_id = $1", [roomId]);
    logAudit("world_voice_room_session_torn_down", { roomId }, false);
  }

  // -------------------------------------------------------------------
  // Phase 16: worlds voice rooms — host transfer.
  // -------------------------------------------------------------------

  /**
   * Authorizes "voice-room-transfer-host" — thin wrapper on
   * isHostOrModerator, since the two checks are identical for this room
   * type ("caller is the room's current host OR caller is a world
   * owner/admin for this world" — see isHostOrModerator's own doc comment
   * for the world-manager-override, decision #1). A dedicated,
   * action-named method rather than inlining `isHostOrModerator` at the
   * call site, matching this file's existing convention
   * (canLockRoom/canMuteParticipant/canRemoveParticipant all wrap the same
   * base check the same way) — so a later phase could tighten JUST host
   * transfer (e.g. "current host only, never a world admin") without
   * touching every other host-action call site.
   */
  async canTransferVoiceRoomHost(userId: string, roomId: string): Promise<boolean> {
    return this.isHostOrModerator(userId, roomId);
  }

  /**
   * Makes `toUserId` this room's host, demoting whoever currently holds
   * it. `fromUserId` is the AUTHORIZED ACTOR (audit-logged), not
   * necessarily the current host themselves — per decision #1, a world
   * owner/admin may call this without being the session's current host at
   * all, so this function never asserts `fromUserId === current host`.
   *
   * Two UPDATEs inside one transaction, DEMOTE-then-PROMOTE in that exact
   * order — never the reverse, and never a second INSERT racing
   * `room_members_one_host_per_room_idx` the way the initial host CLAIM
   * does (ensureRoomMembership above): promoting the target BEFORE
   * demoting the outgoing host would momentarily have two 'host' rows for
   * the same roomId, violating that same partial unique index. Demoting
   * first briefly leaves the room with zero hosts, but since both
   * statements run inside one transaction, no OTHER transaction can ever
   * observe that intermediate state (nothing commits until both succeed).
   * `SELECT ... FOR UPDATE` on the current-host row serializes concurrent
   * transfer attempts for the same room.
   *
   * `toUserId` must already hold a `room_members` row (any role) — mirrors
   * the mock UI's own real intent (VoiceRoom.tsx's "Transfer Host" sheet
   * only ever lists CURRENT SPEAKERS, never someone outside the room) —
   * rejected `target_not_member` otherwise, rather than silently inventing
   * membership for someone who was never actually in this room.
   * Transferring to the CURRENT host is a safe, idempotent no-op
   * (`"transferred"`, no rows touched).
   */
  async transferRoomHost(
    roomId: string,
    fromUserId: string,
    toUserId: string,
  ): Promise<"transferred" | "no_current_host" | "target_not_member"> {
    const client = await pool.connect();
    try {
      await client.query("BEGIN");

      const currentHostResult = await client.query<{ user_id: string }>(
        `SELECT user_id FROM room_members WHERE room_id = $1 AND role = 'host' FOR UPDATE`,
        [roomId],
      );
      if (currentHostResult.rowCount === 0) {
        await client.query("ROLLBACK");
        return "no_current_host";
      }
      const currentHostUserId = currentHostResult.rows[0].user_id;

      if (currentHostUserId === toUserId) {
        await client.query("COMMIT"); // idempotent no-op — already the host
        return "transferred";
      }

      const targetResult = await client.query(
        `SELECT 1 FROM room_members WHERE room_id = $1 AND user_id = $2 FOR UPDATE`,
        [roomId, toUserId],
      );
      if (targetResult.rowCount === 0) {
        await client.query("ROLLBACK");
        return "target_not_member";
      }

      await client.query(`UPDATE room_members SET role = 'member' WHERE room_id = $1 AND role = 'host'`, [roomId]);
      await client.query(`UPDATE room_members SET role = 'host' WHERE room_id = $1 AND user_id = $2`, [roomId, toUserId]);
      await client.query("COMMIT");

      logAudit(
        "voice_room_host_transferred",
        { roomId, actorUserId: fromUserId, fromHostUserId: currentHostUserId, toUserId },
        false,
      );
      return "transferred";
    } catch (err) {
      await client.query("ROLLBACK");
      throw err;
    } finally {
      client.release();
    }
  }

  // -------------------------------------------------------------------
  // Fix P2.4b (room-authorization/SFU verification pass 2, 2026-07-15):
  // persisted mesh/SFU topology, so a room that crossed to SFU and later
  // shrank back under the mesh threshold doesn't hand a later joiner a
  // 'mesh' plan while existing members are still SFU-committed. See
  // migrations/1732200000000_room-media-topology.cjs and
  // src/media/mediaServerAdapter.ts's selectMediaServerAdapter (the only
  // consumer of getRoomMediaTopology) and server.ts's handleJoin (the only
  // caller of setRoomMediaTopology).
  // -------------------------------------------------------------------

  /** `null` means no topology decision has been persisted for this room yet — the caller should fall back to a fresh participant-count-based decision. */
  async getRoomMediaTopology(roomId: string): Promise<"mesh" | "sfu" | null> {
    const result = await pool.query<{ media_topology: string | null }>("SELECT media_topology FROM rooms WHERE room_id = $1", [roomId]);
    const value = result.rows[0]?.media_topology;
    return value === "sfu" || value === "mesh" ? value : null;
  }

  /**
   * Persists a room's topology decision — monotonic by design: only ever
   * called with 'sfu' (mesh needs no persisted record, since it's the
   * default fallback whenever nothing is persisted), and only takes effect
   * if nothing was persisted yet (`WHERE media_topology IS NULL`), so a
   * room that already crossed to SFU can never be written back to any
   * other value by a later call. Race-safe under concurrent joins crossing
   * the threshold at once: Postgres serializes concurrent UPDATEs to the
   * same row, so at most one of them actually changes anything — every
   * caller's subsequent `getRoomMediaTopology` read sees the same 'sfu'
   * result regardless of which UPDATE "won."
   */
  async setRoomMediaTopology(roomId: string, topology: "sfu"): Promise<void> {
    await pool.query("UPDATE rooms SET media_topology = $2 WHERE room_id = $1 AND media_topology IS NULL", [roomId, topology]);
  }
}
