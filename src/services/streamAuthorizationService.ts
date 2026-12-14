// -----------------------------------------------------------------------------
// src/services/streamAuthorizationService.ts
//
// Signaling Phase 4: authorization checks for stream-specific actions
// (pin/unpin chat, slow mode, guest approve/reject, and the REST host-
// management endpoints in src/streamRegistry.ts). Reused by BOTH the WS
// message handlers (src/server.ts) and the REST routes
// (src/streamRegistry.ts) so the two surfaces can't drift.
//
// Two host concepts exist in this schema, deliberately kept separate (see
// the Phase 4 migration's doc comment for why):
//   - `stream_hosts` (this phase): 'primary_host' | 'co_host', with
//     invite/accept semantics — "am I a broadcaster on THIS stream."
//   - `room_members.role` (Phase 3b): 'host' | 'moderator' | 'member' — the
//     existing call-room moderation permission model.
// `canManageStreamChat` below checks BOTH, in that order, so a room that
// predates stream_hosts provisioning (or isn't a stream at all) still
// works via the existing room_members check.
// -----------------------------------------------------------------------------

import { pool } from "../db/pool.js";

export async function isAcceptedStreamHost(roomId: string, userId: string): Promise<boolean> {
  const result = await pool.query(
    "SELECT 1 FROM stream_hosts WHERE room_id = $1 AND user_id = $2 AND accepted_at IS NOT NULL",
    [roomId, userId],
  );
  return (result.rowCount ?? 0) > 0;
}

export async function isPrimaryHost(roomId: string, userId: string): Promise<boolean> {
  const result = await pool.query(
    "SELECT 1 FROM stream_hosts WHERE room_id = $1 AND user_id = $2 AND role = 'primary_host' AND accepted_at IS NOT NULL",
    [roomId, userId],
  );
  return (result.rowCount ?? 0) > 0;
}

async function isRoomMemberHostOrModerator(roomId: string, userId: string): Promise<boolean> {
  const result = await pool.query<{ role: string }>("SELECT role FROM room_members WHERE room_id = $1 AND user_id = $2", [
    roomId,
    userId,
  ]);
  const role = result.rows[0]?.role;
  return role === "host" || role === "moderator";
}

/**
 * Authorization for stream-chat moderation actions: pin/unpin a message,
 * change slow mode, approve/reject a guest-request. An accepted stream
 * host/co-host, OR (fallback, for non-stream rooms or rooms that never
 * provisioned stream_hosts) a room_members host/moderator.
 */
export async function canManageStreamChat(roomId: string, userId: string): Promise<boolean> {
  if (await isAcceptedStreamHost(roomId, userId)) return true;
  return isRoomMemberHostOrModerator(roomId, userId);
}

/** Authorization for host-management REST actions (invite co-host, transfer, remove) — primary_host only. */
export async function canManageStreamHosts(roomId: string, userId: string): Promise<boolean> {
  return isPrimaryHost(roomId, userId);
}

/**
 * Everyone who may answer a live guest request in this room: accepted
 * stream hosts/co-hosts plus room_members hosts/moderators (the same two
 * groups canManageStreamChat accepts). Guest requests go only to them.
 */
export async function listStreamManagerIds(roomId: string): Promise<string[]> {
  const result = await pool.query<{ user_id: string }>(
    `SELECT user_id FROM stream_hosts WHERE room_id = $1 AND accepted_at IS NOT NULL
     UNION
     SELECT user_id FROM room_members WHERE room_id = $1 AND role IN ('host', 'moderator')`,
    [roomId],
  );
  return result.rows.map((r) => r.user_id);
}
