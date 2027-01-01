// -----------------------------------------------------------------------------
// src/services/veilInvitesService.ts
//
// Real data logic behind src/veilInvitesRegistry.ts's REST routes
// (migration 1734900000000_veil-invites.cjs: veil_invites). See that
// migration's doc comment for the full schema design rationale.
//
// Root cause this feature closes: Veil's "Someone sent a Veil invitation" /
// Reveal / Decline / Accept UI (main-app) was entirely theatrical — no real
// invite/accept protocol existed anywhere in this repo. Meanwhile "search
// @username -> Invite" was assumed by this task's own instructions to
// already instant-connect for real via a `veilChatConnection.ts`-style
// file — no such file exists anywhere in this repo (confirmed by search
// before writing any code here, same finding this repo already made once
// for `chatRoomId.ts`/`veilChatConnection.ts` — see
// conversationsRegistry.ts's module doc comment), so there was nothing
// here to "modify" into a pending-invite flow. This service IS that flow,
// from scratch: every new Veil connection — regardless of entry point —
// now goes through a real pending veil_invites row the recipient must
// explicitly accept before a working Veil room exists.
//
// `userId` throughout is the Cognito `sub`, same convention as every other
// user-keyed table in this repo.
// -----------------------------------------------------------------------------

import { pool } from "../db/pool.js";
import { pushToUser } from "../redis/userNotify.js";
import { maybeQuietVeilPush } from "./veilQuietPush.js";
import { veilIdentities, recordVeilWipe } from "./veilAccountService.js";
import { deleteAllVeilPhotosOf } from "./veilPhotosService.js";
import { getLocalSocketsInRoom } from "../redis/roomState.js";
import { deleteVeilAccount } from "./veilAccountService.js";
import { PostgresRoomAuthorizationService } from "./authorizationService.js";
import { areBlockedEitherDirection } from "./privacyService.js";
import { logError } from "../logger.js";

// Stateless (no constructor, no instance fields — see that class's own
// file), so a second instance alongside server.ts's own
// `roomAuthorizationService` is harmless; this keeps this feature's
// dependency on room authorization self-contained rather than importing a
// server.ts-local variable.
const roomAuthorizationService = new PostgresRoomAuthorizationService();

// -----------------------------------------------------------------------------
// Room id scheme
// -----------------------------------------------------------------------------

/**
 * Deterministic sorted-pair roomId for a Veil connection — same
 * "deterministic pair id" idea as conversationsService.ts's
 * oneToOneConversationId, but a DELIBERATELY DIFFERENT prefix (`veil-`,
 * not `dm-`) so a Veil room can never be confused with a Conversations
 * inbox entry or any call/stream roomId — the same "intentionally
 * distinct id schemes for related-but-separate concepts" convention this
 * repo already established for group_chats' `group-...` vs conversations'
 * `gconv-...` (see conversationsService.ts's generateGroupConversationId
 * doc comment). This roomId is what a client `join`s (the existing WS
 * mechanism, server.ts's handleJoin) to actually exchange
 * live-chat-message/etc. once a Veil invite has been accepted — see
 * respondToVeilInvite below.
 */
export function veilRoomId(userIdA: string, userIdB: string): string {
  const [first, second] = [userIdA, userIdB].sort();
  return `veil-${first}:${second}`;
}

// -----------------------------------------------------------------------------
// Shared row/mapping types
// -----------------------------------------------------------------------------

export type VeilInviteStatus = "pending" | "accepted" | "declined";

export interface VeilInviteRow {
  id: string;
  senderUserId: string;
  recipientUserId: string;
  status: VeilInviteStatus;
  createdAt: string;
  respondedAt: string | null;
}

interface VeilInviteDbRow {
  id: string;
  sender_user_id: string;
  recipient_user_id: string;
  status: VeilInviteStatus;
  created_at: string;
  responded_at: string | null;
}

function mapInvite(row: VeilInviteDbRow): VeilInviteRow {
  return {
    id: row.id,
    senderUserId: row.sender_user_id,
    recipientUserId: row.recipient_user_id,
    status: row.status,
    createdAt: row.created_at,
    respondedAt: row.responded_at,
  };
}

/**
 * Author/handle/avatar are deliberately NOT resolved/denormalized here —
 * same "resolve identity against your own user-profile store separately"
 * precedent this repo already applies to group chat's membership roster,
 * saved items, and GET /users/resolve. A client that needs to show who
 * sent a pending Veil invite already has its own way to look up a userId
 * (e.g. GET /users/:username) — this stays a plain identity pointer.
 */
async function findEitherDirection(userIdA: string, userIdB: string, status: VeilInviteStatus): Promise<VeilInviteRow | undefined> {
  const result = await pool.query<VeilInviteDbRow>(
    `SELECT * FROM veil_invites
     WHERE status = $3
       AND ((sender_user_id = $1 AND recipient_user_id = $2) OR (sender_user_id = $2 AND recipient_user_id = $1))
     ORDER BY created_at DESC
     LIMIT 1`,
    [userIdA, userIdB, status],
  );
  const row = result.rows[0];
  return row ? mapInvite(row) : undefined;
}

// -----------------------------------------------------------------------------
// POST /veil-invites
// -----------------------------------------------------------------------------

export type CreateVeilInviteOutcome =
  | { outcome: "self" }
  | { outcome: "blocked" }
  | { outcome: "already_connected"; roomId: string }
  | { outcome: "pending"; invite: VeilInviteRow; isNew: boolean };

/**
 * Idempotent, per this task's own explicit requirements:
 *  1. Self-invite rejected outright.
 *  2. An existing ACCEPTED connection in EITHER direction between this
 *     pair short-circuits to `already_connected` — no redundant invite is
 *     ever created for a pair that can already Veil-chat. This IS how
 *     this feature determines "does a Veil connection already exist
 *     between these two users" — there is no separate connection table;
 *     an accepted veil_invites row between a pair is itself the
 *     connection record (see this file's module doc comment for why no
 *     `veilChatConnection.ts`-equivalent existed anywhere to check
 *     against instead).
 *  3. An existing PENDING invite in EITHER direction short-circuits to
 *     the SAME row, rather than creating a second, opposite-direction
 *     invite for the same pair (e.g. if B already invited A and A now
 *     tries to invite B, A just gets B's existing pending invite back —
 *     a judgment call: two simultaneous pending invites for one pair
 *     would be confusing UI-wise for no real benefit, since accepting
 *     either one produces the identical connection).
 *  4. Otherwise, a fresh row is inserted. Re-inviting the SAME direction
 *     after an earlier DECLINE is allowed at any time (see the
 *     migration's doc comment) — the `ON CONFLICT DO UPDATE` resets a
 *     'declined' row back to 'pending' instead of erroring, same
 *     "re-request resets to pending" convention as
 *     conversationsService.ts's createMessageRequest.
 *
 * Real Privacy & Safety backend — a block (either direction) is checked
 * BEFORE the self-check's sibling short-circuits above (already_connected/
 * pending), so a block also closes an ALREADY-connected or
 * already-pending Veil pair, not just a brand-new invite attempt.
 */
export async function createVeilInvite(senderId: string, recipientId: string): Promise<CreateVeilInviteOutcome> {
  if (senderId === recipientId) return { outcome: "self" };
  if (await areBlockedEitherDirection(senderId, recipientId)) return { outcome: "blocked" };

  const existingConnection = await findEitherDirection(senderId, recipientId, "accepted");
  if (existingConnection) {
    return { outcome: "already_connected", roomId: veilRoomId(senderId, recipientId) };
  }

  const existingPending = await findEitherDirection(senderId, recipientId, "pending");
  if (existingPending) {
    return { outcome: "pending", invite: existingPending, isNew: false };
  }

  const result = await pool.query<VeilInviteDbRow>(
    `INSERT INTO veil_invites (sender_user_id, recipient_user_id, status)
     VALUES ($1, $2, 'pending')
     ON CONFLICT (sender_user_id, recipient_user_id) DO UPDATE SET
       status = CASE WHEN veil_invites.status = 'declined' THEN 'pending' ELSE veil_invites.status END,
       responded_at = CASE WHEN veil_invites.status = 'declined' THEN NULL ELSE veil_invites.responded_at END
     RETURNING *`,
    [senderId, recipientId],
  );
  const invite = mapInvite(result.rows[0]);

  // Both directions were already checked (not accepted, not pending) above
  // — reaching a non-'pending' status here means a genuine race (another
  // request resolved this exact pair between our checks and this INSERT).
  // Handled the same way conversationsService.ts's createMessageRequest
  // handles the identical already_accepted race.
  if (invite.status === "accepted") {
    return { outcome: "already_connected", roomId: veilRoomId(senderId, recipientId) };
  }

  // Fire-and-forget live push — deliberately NOT createNotification (see
  // this file's module doc comment / veilInvitesRegistry.ts's PRIVACY
  // BOUNDARY doc comment): a Veil invite must never appear in
  // GET /notifications or the Signal feed. Reuses pushToUser directly —
  // the exact same mechanism createNotification's own live push
  // ("notification:new") uses — which silently no-ops if the recipient
  // has no WebSocket connection anywhere right now; their next
  // GET /veil-invites/pending poll is the honest fallback, same "not true
  // background push" posture as every other real-time feature in this
  // repo. A separate presence pre-check (e.g. getPresence) would be
  // redundant here — pushToUser already makes that determination
  // internally.
  // Connect & Veil round 3: app closed + setting on → one push saying only "Skrim".
  void maybeQuietVeilPush(recipientId);
  void (async () => pushToUser(recipientId, { type: "veil-invite-received", invite: { ...invite, counterpart: (await counterpartProfiles([invite.senderUserId])).get(invite.senderUserId) ?? null } }))().catch((err: unknown) => {
    logError("Failed to push live veil-invite-received", {
      senderId,
      recipientId,
      inviteId: invite.id,
      message: err instanceof Error ? err.message : String(err),
    });
  });

  return { outcome: "pending", invite, isNew: true };
}

// -----------------------------------------------------------------------------
// GET /veil-invites/pending, /veil-invites/sent
// -----------------------------------------------------------------------------

/** The caller's own INCOMING pending invites — "Someone sent a Veil invitation." */
export async function listPendingIncoming(userId: string): Promise<VeilInviteRow[]> {
  const result = await pool.query<VeilInviteDbRow>(
    `SELECT * FROM veil_invites WHERE recipient_user_id = $1 AND status = 'pending' ORDER BY created_at DESC`,
    [userId],
  );
  return result.rows.map(mapInvite);
}

/** The caller's own OUTGOING pending invites — replacing today's hardcoded, never-rendered fake "sent invites" list. */
export async function listPendingSent(userId: string): Promise<VeilInviteRow[]> {
  const result = await pool.query<VeilInviteDbRow>(
    `SELECT * FROM veil_invites WHERE sender_user_id = $1 AND status = 'pending' ORDER BY created_at DESC`,
    [userId],
  );
  return result.rows.map(mapInvite);
}

/** Name/photo of the other person on an invite (so the app can show who it's from). */
export interface VeilCounterpart {
  userId: string; username: string | null; displayName: string | null; avatarUrl: string | null;
  /** Connect & Veil round 4: set when this is the person's Veil name (then username/avatarUrl are null). */
  veilName?: boolean;
  /** Connect & Veil round 4: built-in Veil avatar id (the app draws it). */
  veilAvatar?: string | null;
}

export async function counterpartProfiles(userIds: string[]): Promise<Map<string, VeilCounterpart>> {
  const map = new Map<string, VeilCounterpart>();
  if (!userIds.length) return map;
  const r = await pool.query<{ user_id: string; username: string | null; display_name: string | null; avatar_url: string | null }>(
    `SELECT user_id, username, display_name, avatar_url FROM users WHERE user_id = ANY($1)`,
    [Array.from(new Set(userIds))],
  );
  for (const row of r.rows) map.set(row.user_id, { userId: row.user_id, username: row.username, displayName: row.display_name, avatarUrl: row.avatar_url });
  return map;
}

/**
 * Connect & Veil round 4: inside Veil (connected chats), a person who set a
 * Veil name shows only that name and their built-in Veil avatar — never
 * their real username, name or photo. Invites still show the real profile,
 * so nobody gets an invite from someone they can't recognise.
 */
export async function veilCounterparts(userIds: string[]): Promise<Map<string, VeilCounterpart>> {
  const [profiles, identities] = await Promise.all([counterpartProfiles(userIds), veilIdentities(userIds)]);
  for (const [userId, id] of identities) {
    profiles.set(userId, { userId, username: null, displayName: id.name, avatarUrl: null, veilName: true, veilAvatar: id.avatar });
  }
  return profiles;
}

export interface VeilConnection { inviteId: string; roomId: string; connectedAt: string; counterpart: VeilCounterpart }

/**
 * Your real Veil chats (accepted invites, either direction) — the Veil
 * inbox used to show three made-up demo chats and lost real ones on reload.
 * Blocked pairs are left out.
 */
export async function listVeilConnections(userId: string): Promise<VeilConnection[]> {
  const r = await pool.query<VeilInviteDbRow>(
    `SELECT DISTINCT ON (LEAST(sender_user_id, recipient_user_id), GREATEST(sender_user_id, recipient_user_id)) *
     FROM veil_invites
     WHERE status = 'accepted' AND (sender_user_id = $1 OR recipient_user_id = $1)
       AND NOT EXISTS (SELECT 1 FROM blocked_users b WHERE (b.blocker_id = veil_invites.sender_user_id AND b.blocked_id = veil_invites.recipient_user_id)
                                                     OR (b.blocker_id = veil_invites.recipient_user_id AND b.blocked_id = veil_invites.sender_user_id))
     ORDER BY LEAST(sender_user_id, recipient_user_id), GREATEST(sender_user_id, recipient_user_id), responded_at DESC NULLS LAST`,
    [userId],
  );
  const others = r.rows.map((x) => (x.sender_user_id === userId ? x.recipient_user_id : x.sender_user_id));
  const profiles = await veilCounterparts(others);
  return r.rows
    .map((x, i) => ({
      inviteId: x.id,
      roomId: veilRoomId(x.sender_user_id, x.recipient_user_id),
      connectedAt: new Date(x.responded_at ?? x.created_at).toISOString(),
      counterpart: profiles.get(others[i]!) ?? { userId: others[i]!, username: null, displayName: null, avatarUrl: null },
    }))
    .sort((a, b) => b.connectedAt.localeCompare(a.connectedAt));
}

/** Leave a Veil chat: ends the connection for both people (a new invite is needed to talk again). */
export async function removeVeilConnection(userId: string, otherUserId: string): Promise<boolean> {
  const r = await pool.query(
    `UPDATE veil_invites SET status = 'declined', responded_at = now()
     WHERE status = 'accepted' AND ((sender_user_id = $1 AND recipient_user_id = $2) OR (sender_user_id = $2 AND recipient_user_id = $1))`,
    [userId, otherUserId],
  );
  if ((r.rowCount ?? 0) === 0) return false;
  // Close the shared room too, so neither person can keep sending into it.
  const roomId = veilRoomId(userId, otherUserId);
  activeCache.delete(roomId);
  await pool.query(`DELETE FROM call_invites WHERE room_id = $1`, [roomId]);
  await pool.query(`DELETE FROM room_members WHERE room_id = $1`, [roomId]);
  await pool.query(`DELETE FROM message_inbox WHERE room_id = $1`, [roomId]);
  // Anyone with the chat open right now is told and disconnected from it
  // (sockets on this server are closed; every server also refuses to relay
  // into an ended Veil room — see isVeilRoomActive).
  for (const uid of [userId, otherUserId]) {
    void pushToUser(uid, { type: "veil-connection-removed", roomId, byUserId: userId }).catch(() => {});
    for (const sock of getLocalSocketsInRoom(roomId, uid)) {
      try { sock.close(4003, "Veil chat ended"); } catch { /* already closed */ }
    }
  }
  return true;
}

// -----------------------------------------------------------------------------
// Is this Veil room still a live connection? (cached briefly per server)
// -----------------------------------------------------------------------------
const ACTIVE_TTL_MS = 10_000;
const activeCache = new Map<string, { active: boolean; at: number }>();

/** The other person in a Veil room, given one member (null if `me` isn't in it). */
export function veilPeerFromRoom(roomId: string, me: string): string | null {
  if (!roomId.startsWith("veil-")) return null;
  const rest = roomId.slice(5);
  if (rest.startsWith(`${me}:`) && veilRoomId(me, rest.slice(me.length + 1)) === roomId) return rest.slice(me.length + 1);
  if (rest.endsWith(`:${me}`) && veilRoomId(me, rest.slice(0, -(me.length + 1))) === roomId) return rest.slice(0, -(me.length + 1));
  return null;
}

export async function isVeilRoomActive(roomId: string, memberUserId: string): Promise<boolean> {
  const peer = veilPeerFromRoom(roomId, memberUserId);
  if (!peer) return false;
  const hit = activeCache.get(roomId);
  if (hit && Date.now() - hit.at < ACTIVE_TTL_MS) return hit.active;
  const r = await pool.query(
    `SELECT 1 FROM veil_invites WHERE status = 'accepted'
       AND ((sender_user_id = $1 AND recipient_user_id = $2) OR (sender_user_id = $2 AND recipient_user_id = $1)) LIMIT 1`,
    [memberUserId, peer],
  );
  const active = (r.rowCount ?? 0) > 0 && !(await areBlockedEitherDirection(memberUserId, peer));
  activeCache.set(roomId, { active, at: Date.now() });
  return active;
}

/** "Clear all Veil data": ends every Veil chat, cancels every invite, deletes waiting Veil messages and the saved PIN/settings. */
export async function clearAllVeilData(userId: string): Promise<{ chatsEnded: number; invitesCancelled: number }> {
  const peers = (await pool.query<{ other: string }>(
    `SELECT DISTINCT CASE WHEN sender_user_id = $1 THEN recipient_user_id ELSE sender_user_id END AS other
     FROM veil_invites WHERE status = 'accepted' AND (sender_user_id = $1 OR recipient_user_id = $1)`,
    [userId],
  )).rows.map((r) => r.other);
  let chatsEnded = 0;
  for (const other of peers) if (await removeVeilConnection(userId, other)) chatsEnded++;
  const inv = await pool.query(
    `UPDATE veil_invites SET status = 'declined', responded_at = now()
     WHERE status = 'pending' AND (sender_user_id = $1 OR recipient_user_id = $1)`,
    [userId],
  );
  await pool.query(`DELETE FROM message_inbox WHERE recipient_user_id = $1 AND room_id LIKE 'veil-%'`, [userId]);
  await deleteVeilAccount(userId);
  // Connect & Veil round 6: your Veil photo files go too.
  await deleteAllVeilPhotosOf(userId);
  // Connect & Veil round 5: remember the clear, so your other phones delete their own Veil copy too.
  await recordVeilWipe(userId);
  return { chatsEnded, invitesCancelled: inv.rowCount ?? 0 };
}

// -----------------------------------------------------------------------------
// POST /veil-invites/:id/accept | /decline
// -----------------------------------------------------------------------------

export type RespondToVeilInviteOutcome =
  | { outcome: "accepted"; roomId: string; invite: VeilInviteRow }
  | { outcome: "declined" }
  | { outcome: "not_found" }
  | { outcome: "forbidden" }
  | { outcome: "conflict" };

/**
 * Recipient-only (403 for the sender themselves or any uninvolved third
 * party — same recipient-only posture as
 * conversationsService.ts's respondToMessageRequest / Orbit Phase 2's
 * respondToRequest). Race-safe: the UPDATE carries its own
 * `WHERE status = 'pending'` guard, so two concurrent responses to the
 * same invite can't both succeed — the loser sees `rowCount === 0` after
 * already having passed the pre-check, reported as the same 'conflict'
 * outcome a sequential double-response would get.
 *
 * On accept, calls roomAuthorizationService.ensureMutualAdHocRoom — the
 * SAME real ad hoc room + call_invites machinery `canJoinRoom`'s own
 * `inviteeIds` join-time flow already uses (see that method's doc
 * comment, src/services/authorizationService.ts) — so this is the one
 * real place a Veil connection becomes an ACTUALLY joinable, working
 * room, not just a status flip with no consequence. Both users can
 * immediately `join` (WS) veilRoomId(sender, recipient) and exchange
 * live-chat-message/etc. over the exact same relay every other 1:1 chat
 * already uses — no second, Veil-specific transport was built.
 */
export async function respondToVeilInvite(inviteId: string, callerId: string, accept: boolean): Promise<RespondToVeilInviteOutcome> {
  const existing = await pool.query<VeilInviteDbRow>("SELECT * FROM veil_invites WHERE id = $1", [inviteId]);
  const row = existing.rows[0];
  if (!row) return { outcome: "not_found" };
  if (row.recipient_user_id !== callerId) return { outcome: "forbidden" };
  if (row.status !== "pending") return { outcome: "conflict" };

  const newStatus: VeilInviteStatus = accept ? "accepted" : "declined";
  const updateResult = await pool.query<VeilInviteDbRow>(
    `UPDATE veil_invites SET status = $2, responded_at = now() WHERE id = $1 AND status = 'pending' RETURNING *`,
    [inviteId, newStatus],
  );
  if ((updateResult.rowCount ?? 0) === 0) {
    return { outcome: "conflict" };
  }
  const updated = mapInvite(updateResult.rows[0]);

  if (!accept) {
    // Declining does NOT create a usable connection of any kind — no
    // room is provisioned, no invites are granted. A judgment call beyond
    // this task's literal ask: also push a live update to the ORIGINAL
    // SENDER (not just leaving them to find out via polling
    // GET /veil-invites/sent), reusing the exact same pushToUser
    // mechanism — a small, in-scope extension of the delivery path this
    // task already asked for, not a new capability.
    void pushToUser(updated.senderUserId, { type: "veil-invite-declined", invite: updated }).catch((err: unknown) => {
      logError("Failed to push live veil-invite-declined", {
        inviteId,
        senderId: updated.senderUserId,
        message: err instanceof Error ? err.message : String(err),
      });
    });
    return { outcome: "declined" };
  }

  const roomId = veilRoomId(updated.senderUserId, updated.recipientUserId);
  await roomAuthorizationService.ensureMutualAdHocRoom(roomId, updated.senderUserId, updated.recipientUserId);
  activeCache.delete(roomId);

  void (async () => pushToUser(updated.senderUserId, { type: "veil-invite-accepted", invite: { ...updated, counterpart: (await veilCounterparts([updated.recipientUserId])).get(updated.recipientUserId) ?? null }, roomId }))().catch((err: unknown) => {
    logError("Failed to push live veil-invite-accepted", {
      inviteId,
      senderId: updated.senderUserId,
      message: err instanceof Error ? err.message : String(err),
    });
  });

  return { outcome: "accepted", roomId, invite: updated };
}
