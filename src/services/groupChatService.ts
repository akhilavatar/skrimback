// -----------------------------------------------------------------------------
// src/services/groupChatService.ts
//
// Real group-membership backend (migration 1732400000000_group-chats.cjs).
// This closes two previously-scoped gaps: group calling had no real member
// roster to populate `inviteIds` (Fix P1.1e) from, and main-app's group
// chat had no way to attribute a message's sender to a role. See
// src/groupChatRegistry.ts's module doc comment for the route-level design
// (auth, rate limiting, response shapes).
//
// `userId` throughout is the Cognito `sub` (req.authUser.userId), same
// convention as every other user-keyed table in this repo. This table is
// deliberately separate from Encryption Phase E3's `group_members`
// (src/groupKeyRegistry.ts) — see the migration's doc comment for why
// those are two different, unrelated concepts.
// -----------------------------------------------------------------------------

import { randomUUID } from "node:crypto";
import { pool } from "../db/pool.js";
import { AD_HOC_CALL_ROOM_TYPE } from "../types/room.types.js";

const PG_UNIQUE_VIOLATION = "23505";

function isUniqueViolation(err: unknown): boolean {
  return typeof err === "object" && err !== null && "code" in err && (err as { code?: unknown }).code === PG_UNIQUE_VIOLATION;
}

// -----------------------------------------------------------------------------
// Fix: group chat invite-ordering race (2026-07-16).
//
// Root cause: an ad hoc call room's `rooms` row (and its `created_by`) used
// to be decided purely by whichever event happened FIRST for a given
// roomId — opening the plain chat thread (no inviteIds) vs. starting a
// group call (real inviteIds) — see authorizationService.ts's canJoinRoom
// module doc comment for the P1.1e invite-boundary check this interacts
// with. Whichever happened first became the room's permanent `created_by`
// and the only participant who could ever grant invites (via `asHost` +
// `inviteeIds` on their own join), permanently locking out every other
// real group member if the FIRST joiner never happened to be the one who
// knew to pass `inviteeIds`.
//
// Fix: decouple "is this user allowed in this room" from "who happened to
// join first" by driving both the room's existence/`created_by` AND its
// members' invites off `group_chat_members` — the durable, REST-managed
// membership roster — instead of off WS join order. `chat_id` is used
// directly as the call room's `roomId` — CONFIRMED against main-app source
// (ChatThreadScreen.tsx:422-427/2126-2141, callStore.ts:381-407): roomId
// === chatId === groupId with no transformation anywhere in the chain,
// mirroring the same "groupId = roomId" convention this codebase already
// established for Phase 10's E3 key-distribution reuse.
//
// `ensureCallRoomForGroup` is idempotent (`ON CONFLICT (room_id) DO
// NOTHING`) and deliberately does NOT try to derive/return the winning row
// the way authorizationService.ts's provisionAdHocCallRoom does — nothing
// here needs to read the result, only guarantee the row exists before a
// `call_invites` FK insert can succeed (call_invites.room_id references
// rooms.room_id).
// -----------------------------------------------------------------------------

async function ensureCallRoomForGroup(chatId: string, createdBy: string): Promise<void> {
  await pool.query(
    `INSERT INTO rooms (room_id, created_by, room_type, metadata, status, visibility)
     VALUES ($1, $2, $3, '{}'::jsonb, 'live', 'private_invite')
     ON CONFLICT (room_id) DO NOTHING`,
    [chatId, createdBy, AD_HOC_CALL_ROOM_TYPE],
  );
}

/** Grants `userId` an active, auto-accepted invite to `chatId`'s call room — see this file's module doc comment. Harmless if `userId` also happens to be the room's `created_by` (canJoinRoom's isCreator check is checked first and never needs this row) or if a duplicate already exists (hasActiveInviteForJoin only checks existence). */
async function grantCallInvite(chatId: string, inviterId: string, inviteeId: string): Promise<void> {
  await pool.query(
    `INSERT INTO call_invites (call_id, room_id, inviter_id, invitee_id, status)
     VALUES ($1, $2, $3, $4, 'accepted')
     ON CONFLICT (call_id) DO NOTHING`,
    [randomUUID(), chatId, inviterId, inviteeId],
  );
}

/** Revokes `userId`'s active invite(s) to `chatId`'s call room — called on removal so a removed group member can't still join the call room on a stale invite. Does not affect an already-open WS connection to that room (same "can only gate the join itself" limitation this codebase already documents for SFU capability re-verification — see CLAUDE.md's Phase 10 section). */
async function revokeCallInvites(chatId: string, userId: string): Promise<void> {
  await pool.query(
    `UPDATE call_invites SET status = 'revoked' WHERE room_id = $1 AND invitee_id = $2 AND status = ANY($3::text[])`,
    [chatId, userId, ["pending", "accepted"]],
  );
}

export type GroupChatRole = "admin" | "member";

export interface GroupChatMemberRow {
  userId: string;
  role: GroupChatRole;
  joinedAt: string;
}

export interface GroupChatRow {
  chatId: string;
  createdBy: string;
  createdAt: string;
}

export async function getGroupChat(chatId: string): Promise<GroupChatRow | undefined> {
  const result = await pool.query<{ chat_id: string; created_by: string; created_at: string }>(
    "SELECT chat_id, created_by, created_at FROM group_chats WHERE chat_id = $1",
    [chatId],
  );
  const row = result.rows[0];
  if (!row) return undefined;
  return { chatId: row.chat_id, createdBy: row.created_by, createdAt: row.created_at };
}

export type CreateGroupChatOutcome = { outcome: "created"; group: GroupChatRow } | { outcome: "conflict" };

/**
 * Creates a new group chat and inserts the creator's own membership row as
 * 'admin' — the creator always becomes admin, per this feature's own
 * requirement. Both inserts happen in one transaction; a unique-violation
 * on `group_chats.chat_id` (a caller-supplied id that already exists, or a
 * genuine concurrent create race for the same id) is reported as
 * "conflict" rather than thrown, mirroring
 * src/services/authorizationService.ts's isOneHostPerRoomViolation catch
 * convention for the same class of "lost a PK/unique race" situation.
 *
 * Fix (group chat invite-ordering race, 2026-07-16): also provisions this
 * group's `rooms` row (`created_by` = the group's creator, deterministically
 * — not decided by WS join order) inside the SAME transaction — see
 * `ensureCallRoomForGroup`'s doc comment above. The creator never needs a
 * `call_invites` row for themselves (canJoinRoom's isCreator check), so none
 * is created here.
 */
export async function createGroupChat(chatId: string, createdBy: string): Promise<CreateGroupChatOutcome> {
  const client = await pool.connect();
  try {
    await client.query("BEGIN");
    await client.query("INSERT INTO group_chats (chat_id, created_by) VALUES ($1, $2)", [chatId, createdBy]);
    const memberResult = await client.query<{ joined_at: string }>(
      `INSERT INTO group_chat_members (chat_id, user_id, role)
       VALUES ($1, $2, 'admin')
       RETURNING joined_at`,
      [chatId, createdBy],
    );
    await client.query(
      `INSERT INTO rooms (room_id, created_by, room_type, metadata, status, visibility)
       VALUES ($1, $2, $3, '{}'::jsonb, 'live', 'private_invite')
       ON CONFLICT (room_id) DO NOTHING`,
      [chatId, createdBy, AD_HOC_CALL_ROOM_TYPE],
    );
    await client.query("COMMIT");
    return {
      outcome: "created",
      group: { chatId, createdBy, createdAt: memberResult.rows[0].joined_at },
    };
  } catch (err) {
    await client.query("ROLLBACK");
    if (isUniqueViolation(err)) return { outcome: "conflict" };
    throw err;
  } finally {
    client.release();
  }
}

export async function getMember(chatId: string, userId: string): Promise<GroupChatMemberRow | undefined> {
  const result = await pool.query<{ user_id: string; role: GroupChatRole; joined_at: string }>(
    "SELECT user_id, role, joined_at FROM group_chat_members WHERE chat_id = $1 AND user_id = $2",
    [chatId, userId],
  );
  const row = result.rows[0];
  if (!row) return undefined;
  return { userId: row.user_id, role: row.role, joinedAt: row.joined_at };
}

export async function listMembers(chatId: string): Promise<GroupChatMemberRow[]> {
  const result = await pool.query<{ user_id: string; role: GroupChatRole; joined_at: string }>(
    "SELECT user_id, role, joined_at FROM group_chat_members WHERE chat_id = $1 ORDER BY joined_at ASC",
    [chatId],
  );
  return result.rows.map((row) => ({ userId: row.user_id, role: row.role, joinedAt: row.joined_at }));
}

export type AddMemberOutcome = { outcome: "added"; member: GroupChatMemberRow } | { outcome: "not_found" } | { outcome: "forbidden" };

/**
 * Adds (or, if already a member, upserts the role of) `targetUserId` in
 * `chatId`. Requires `requesterId` to already be an 'admin' member of this
 * chat — enforced here, not just at the route layer, so this function is
 * safe to call from anywhere in this codebase without re-deriving the
 * check. Upserting role on an existing member (rather than rejecting a
 * re-add as a no-op) is this table's only promotion path — see
 * validators/groupChatSchemas.ts's addMemberSchema doc comment; this task
 * did not ask for a separate promote/demote endpoint, and one would just
 * be indirection over the same INSERT ON CONFLICT this already does.
 *
 * Fix (group chat invite-ordering race, 2026-07-16): also grants
 * `targetUserId` an active `call_invites` row for this group's call room
 * (`ensureCallRoomForGroup` + `grantCallInvite`, above) — so a member added
 * here can always join the group's call room regardless of whether anyone
 * has opened its chat thread or started a call yet. `ensureCallRoomForGroup`
 * is a defensive no-op for groups created after `createGroupChat`'s own fix
 * above (the row already exists) but is still needed for groups created
 * BEFORE this fix shipped, whose `rooms` row doesn't exist yet — without
 * it, this insert would fail call_invites' FK reference to rooms.room_id.
 */
export async function addMember(
  chatId: string,
  requesterId: string,
  targetUserId: string,
  role: GroupChatRole,
): Promise<AddMemberOutcome> {
  const group = await getGroupChat(chatId);
  if (!group) return { outcome: "not_found" };

  const requester = await getMember(chatId, requesterId);
  if (!requester || requester.role !== "admin") return { outcome: "forbidden" };

  const result = await pool.query<{ user_id: string; role: GroupChatRole; joined_at: string }>(
    `INSERT INTO group_chat_members (chat_id, user_id, role)
     VALUES ($1, $2, $3)
     ON CONFLICT (chat_id, user_id) DO UPDATE SET role = excluded.role
     RETURNING user_id, role, joined_at`,
    [chatId, targetUserId, role],
  );
  const row = result.rows[0];

  await ensureCallRoomForGroup(chatId, group.createdBy);
  await grantCallInvite(chatId, requesterId, targetUserId);

  return { outcome: "added", member: { userId: row.user_id, role: row.role, joinedAt: row.joined_at } };
}

export type RemoveMemberOutcome =
  | { outcome: "removed" }
  | { outcome: "not_found" }
  | { outcome: "forbidden" }
  | { outcome: "last_admin" };

/**
 * Removes `targetUserId` from `chatId`. Two ways in: `requesterId ===
 * targetUserId` (self-removal / "leave", always allowed for an existing
 * member) or `requesterId` is an 'admin' member removing someone else.
 *
 * `"last_admin"`: rejects removing/leaving the group's ONLY remaining
 * admin while other members are still present — not something this task
 * explicitly asked for, but a direct, small correctness consequence of
 * enforcing "admin-only add/remove" at all: without this guard, a group
 * could reach a state where every remaining member is permanently unable
 * to ever add or remove anyone again (no admin left to authorize it) even
 * though the group itself still has members. Mirrors this codebase's
 * existing "who's in charge" carefulness (see CLAUDE.md's ad hoc
 * call-room host-assignment fix) without introducing a new mechanism —
 * this is a plain COUNT query, not a new unique index. The LAST member
 * overall (admin or not) can always leave — that just empties the group,
 * which is fine (same as an ended stream: no cleanup is required).
 *
 * Fix (group chat invite-ordering race, 2026-07-16): also revokes
 * `targetUserId`'s `call_invites` row(s) for this group's call room
 * (`revokeCallInvites`, above) — a direct correctness consequence of
 * `addMember` now granting one; without this, a removed member would keep
 * indefinite access to the call room via their stale invite. Does not
 * disconnect an already-open WS connection to that room (see
 * `revokeCallInvites`'s doc comment).
 */
export async function removeMember(chatId: string, requesterId: string, targetUserId: string): Promise<RemoveMemberOutcome> {
  const group = await getGroupChat(chatId);
  if (!group) return { outcome: "not_found" };

  const isSelfRemoval = requesterId === targetUserId;
  if (!isSelfRemoval) {
    const requester = await getMember(chatId, requesterId);
    if (!requester || requester.role !== "admin") return { outcome: "forbidden" };
  }

  const target = await getMember(chatId, targetUserId);
  if (!target) return { outcome: "not_found" };

  if (target.role === "admin") {
    const counts = await pool.query<{ admin_count: string; total_count: string }>(
      `SELECT
         COUNT(*) FILTER (WHERE role = 'admin') AS admin_count,
         COUNT(*) AS total_count
       FROM group_chat_members WHERE chat_id = $1`,
      [chatId],
    );
    const adminCount = Number(counts.rows[0].admin_count);
    const totalCount = Number(counts.rows[0].total_count);
    if (adminCount <= 1 && totalCount > 1) {
      return { outcome: "last_admin" };
    }
  }

  await pool.query("DELETE FROM group_chat_members WHERE chat_id = $1 AND user_id = $2", [chatId, targetUserId]);
  await revokeCallInvites(chatId, targetUserId);
  return { outcome: "removed" };
}
