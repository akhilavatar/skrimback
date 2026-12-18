// -----------------------------------------------------------------------------
// src/services/conversationsService.ts
//
// Real data logic behind src/conversationsRegistry.ts's REST routes
// (migration 1734100000000_conversations-message-requests.cjs:
// conversations/conversation_members/message_requests). See that
// migration's doc comment for the full schema design rationale — in
// particular: (1) the E2E trust boundary (`last_message_preview` must
// never be populated for a 1:1 conversation), (2) why this is a
// deliberately separate, lighter-weight concept from the existing
// group_chats/group_chat_members backend, and (3) why `conversation_id`
// for a 1:1 is a deterministic sorted-pair id rather than a random one.
//
// `userId` throughout is the Cognito `sub`, same convention as every other
// user-keyed table in this repo (room_members, group_chat_members,
// world_members, follows).
// -----------------------------------------------------------------------------

import { randomBytes } from "node:crypto";
import { pool } from "../db/pool.js";
import { getFollowStatus } from "./userProfileService.js";
import { areBlockedEitherDirection } from "./privacyService.js";

// -----------------------------------------------------------------------------
// Conversation id schemes
// -----------------------------------------------------------------------------

/**
 * Deterministic sorted-pair id — "does a 1:1 conversation between these two
 * users already exist" becomes a single primary-key lookup, and idempotent
 * creation becomes a plain `ON CONFLICT DO NOTHING` (see
 * insertConversationWithMembers below), with no separate uniqueness query
 * needed either way.
 */
export function oneToOneConversationId(userIdA: string, userIdB: string): string {
  const [first, second] = [userIdA, userIdB].sort();
  return `dm-${first}:${second}`;
}

/**
 * `gconv-` prefix, deliberately distinct from group_chats' own
 * `group-{createdBy}-{Date.now()}` id scheme (src/services/groupChatService.ts)
 * — see this migration's doc comment for why these are intentionally
 * separate concepts. A short random suffix (unlike group_chats/worlds,
 * which rely on Date.now() alone plus a hard uniqueness error) is added
 * here because this table's own creation path is an idempotent
 * `ON CONFLICT DO NOTHING` merge, not an error-on-conflict insert — a
 * same-millisecond id collision here would silently merge two different
 * intended groups' membership into one row instead of surfacing a 409, so
 * the id space needs to be collision-proof on its own rather than relying
 * on the conflict path to catch it.
 */
function generateGroupConversationId(createdBy: string): string {
  return `gconv-${createdBy}-${Date.now()}-${randomBytes(4).toString("hex")}`;
}

// -----------------------------------------------------------------------------
// Shared row/mapping types
// -----------------------------------------------------------------------------

interface ConversationDbRow {
  conversation_id: string;
  is_group: boolean;
  name: string | null;
  created_at: string;
  last_message_at: string;
  last_message_preview: string | null;
  last_read_at: string | null;
  muted?: boolean;
  pinned?: boolean;
  unread_mention?: boolean;
}

export interface ConversationParticipant {
  userId: string;
  /** False when this participant has never saved a `users` profile (see userProfileService.ts's follows precedent) — main-app needs a real signal to distinguish "a real member with no profile yet" from a missing result, not silently hidden. */
  hasProfile: boolean;
  displayName: string | null;
  username: string | null;
  avatarUrl: string | null;
}

export interface ConversationSummary {
  conversationId: string;
  isGroup: boolean;
  name: string | null;
  createdAt: string;
  lastMessageAt: string;
  /**
   * Always null for a 1:1 (isGroup: false) conversation — this server
   * never sees 1:1 plaintext (see the migration's doc comment). May be
   * non-null for a group conversation in a FUTURE task that wires the WS
   * chat-message relay to populate it; nothing in this task's scope ever
   * sets it, so it is always null today for every conversation, group or
   * not — stated so this isn't mistaken for a bug later.
   */
  lastMessagePreview: string | null;
  /** The CALLER's own last_read_at for this conversation (never another participant's) — null if they've never called PATCH /conversations/:id/read. */
  lastReadAt: string | null;
  /** Every OTHER member of this conversation (the caller themselves is excluded). */
  participants: ConversationParticipant[];
  /** The caller's own chat settings. */
  muted: boolean;
  pinned: boolean;
  /** Round 1 (CON-I27): someone @mentioned you in this group since you last read it. */
  hasUnreadMention: boolean;
  /**
   * Fix (CON-B04): for a 1:1 that started from an accepted message request,
   * the short hello that came with it (sent in plain text before the chat
   * existed) and who sent it, so both sides see it at the top of the chat
   * instead of an empty thread. Null otherwise.
   */
  requestIntro?: { fromUserId: string; text: string } | null;
}

interface ParticipantDbRow {
  conversation_id: string;
  user_id: string;
  display_name: string | null;
  username: string | null;
  avatar_url: string | null;
  profile_created_at: string | null;
}

function mapParticipant(row: {
  user_id: string;
  display_name: string | null;
  username: string | null;
  avatar_url: string | null;
  profile_created_at: string | null;
}): ConversationParticipant {
  return {
    userId: row.user_id,
    hasProfile: row.profile_created_at !== null,
    displayName: row.display_name,
    username: row.username,
    avatarUrl: row.avatar_url,
  };
}

/** LEFT JOIN against `users` (not INNER) — same reasoning as userProfileService.ts's listFollowers/listFollowing: a real member with no saved profile yet must not be silently dropped from the roster. Batched across every conversationId in one query rather than N+1-querying per conversation. */
async function fetchParticipants(conversationIds: string[], excludeUserId: string): Promise<Map<string, ConversationParticipant[]>> {
  const byConversation = new Map<string, ConversationParticipant[]>();
  if (conversationIds.length === 0) return byConversation;

  const result = await pool.query<ParticipantDbRow>(
    `SELECT cm.conversation_id, cm.user_id, u.display_name, u.username, u.avatar_url, u.created_at AS profile_created_at
     FROM conversation_members cm
     LEFT JOIN users u ON u.user_id = cm.user_id
     WHERE cm.conversation_id = ANY($1::text[]) AND cm.user_id <> $2
     ORDER BY cm.joined_at ASC`,
    [conversationIds, excludeUserId],
  );
  for (const row of result.rows) {
    const list = byConversation.get(row.conversation_id) ?? [];
    list.push(mapParticipant(row));
    byConversation.set(row.conversation_id, list);
  }
  return byConversation;
}

/** Fix (CON-B04): the accepted request's hello for each 1:1 conversation, keyed by conversation id. */
async function fetchRequestIntros(rows: ConversationDbRow[], participants: Map<string, ConversationParticipant[]>, userId: string): Promise<Map<string, { fromUserId: string; text: string }>> {
  const out = new Map<string, { fromUserId: string; text: string }>();
  const peerToConversation = new Map<string, string>();
  for (const row of rows) {
    if (row.is_group) continue;
    const peer = participants.get(row.conversation_id)?.[0]?.userId;
    if (peer) peerToConversation.set(peer, row.conversation_id);
  }
  if (peerToConversation.size === 0) return out;
  const peers = Array.from(peerToConversation.keys());
  const result = await pool.query<{ requester_id: string; recipient_id: string; intro_text: string }>(
    `SELECT requester_id, recipient_id, intro_text FROM message_requests
      WHERE status = 'accepted' AND intro_text IS NOT NULL AND intro_text <> ''
        AND ((requester_id = $1 AND recipient_id = ANY($2::text[])) OR (recipient_id = $1 AND requester_id = ANY($2::text[])))`,
    [userId, peers],
  );
  for (const r of result.rows) {
    const peer = r.requester_id === userId ? r.recipient_id : r.requester_id;
    const conversationId = peerToConversation.get(peer);
    if (conversationId) out.set(conversationId, { fromUserId: r.requester_id, text: r.intro_text });
  }
  return out;
}

function mapConversationRow(row: ConversationDbRow, participants: ConversationParticipant[], requestIntro?: { fromUserId: string; text: string } | null): ConversationSummary {
  return {
    conversationId: row.conversation_id,
    isGroup: row.is_group,
    name: row.name,
    createdAt: row.created_at,
    lastMessageAt: row.last_message_at,
    lastMessagePreview: row.last_message_preview,
    lastReadAt: row.last_read_at,
    participants,
    muted: !!row.muted,
    pinned: !!row.pinned,
    hasUnreadMention: !!row.unread_mention,
    requestIntro: requestIntro ?? null,
  };
}

// -----------------------------------------------------------------------------
// GET /conversations
// -----------------------------------------------------------------------------

/** Ordered by last_message_at desc (see ConversationSummary.lastMessagePreview's doc comment for the current, flagged limitation on when that timestamp actually advances — today it only reflects conversation-creation time). */
export async function listConversationsForUser(userId: string): Promise<ConversationSummary[]> {
  const result = await pool.query<ConversationDbRow>(
    `SELECT c.conversation_id, c.is_group, c.name, c.created_at, c.last_message_at, c.last_message_preview, cm.last_read_at, (cm.muted AND (cm.muted_until IS NULL OR cm.muted_until > now())) AS muted, cm.pinned,
            (cm.mention_at IS NOT NULL AND (cm.last_read_at IS NULL OR cm.mention_at > cm.last_read_at)) AS unread_mention
     FROM conversations c
     JOIN conversation_members cm ON cm.conversation_id = c.conversation_id AND cm.user_id = $1
     -- A chat you deleted stays hidden until a new message arrives.
     WHERE cm.hidden_at IS NULL OR c.last_message_at > cm.hidden_at
     ORDER BY cm.pinned DESC, c.last_message_at DESC`,
    [userId],
  );
  const participantsByConversation = await fetchParticipants(
    result.rows.map((row) => row.conversation_id),
    userId,
  );
  const intros = await fetchRequestIntros(result.rows, participantsByConversation, userId);
  return result.rows.map((row) => mapConversationRow(row, participantsByConversation.get(row.conversation_id) ?? [], intros.get(row.conversation_id)));
}

/** Single-conversation read, membership-gated (the INNER JOIN on conversation_members means a caller who isn't a member gets `undefined`, same "can't see what you're not part of" posture as every other room/world/group read in this repo) — used to build the response after create/accept, and could back a future GET /conversations/:id. */
export async function getConversationSummary(conversationId: string, callerId: string): Promise<ConversationSummary | undefined> {
  const result = await pool.query<ConversationDbRow>(
    `SELECT c.conversation_id, c.is_group, c.name, c.created_at, c.last_message_at, c.last_message_preview, cm.last_read_at
     FROM conversations c
     JOIN conversation_members cm ON cm.conversation_id = c.conversation_id AND cm.user_id = $2
     WHERE c.conversation_id = $1`,
    [conversationId, callerId],
  );
  const row = result.rows[0];
  if (!row) return undefined;
  const participantsByConversation = await fetchParticipants([conversationId], callerId);
  const intros = await fetchRequestIntros([row], participantsByConversation, callerId);
  return mapConversationRow(row, participantsByConversation.get(conversationId) ?? [], intros.get(conversationId));
}

// -----------------------------------------------------------------------------
// Create
// -----------------------------------------------------------------------------

/** Race-safe: both inserts are `ON CONFLICT DO NOTHING`, so two concurrent callers creating the "same" conversation (same deterministic 1:1 id, or a retried group create) never error and never duplicate rows — the loser's inserts are simply no-ops. */
async function insertConversationWithMembers(conversationId: string, isGroup: boolean, name: string | null, memberUserIds: string[]): Promise<void> {
  const client = await pool.connect();
  try {
    await client.query("BEGIN");
    await client.query(`INSERT INTO conversations (conversation_id, is_group, name) VALUES ($1, $2, $3) ON CONFLICT (conversation_id) DO NOTHING`, [
      conversationId,
      isGroup,
      name,
    ]);
    for (const userId of memberUserIds) {
      await client.query(
        // Fix (CON-B05): a member joins having read everything so far — a
        // brand-new chat or group has nothing unread yet.
        `INSERT INTO conversation_members (conversation_id, user_id, last_read_at) VALUES ($1, $2, now()) ON CONFLICT (conversation_id, user_id) DO NOTHING`,
        [conversationId, userId],
      );
    }
    await client.query("COMMIT");
  } catch (err) {
    await client.query("ROLLBACK");
    throw err;
  } finally {
    client.release();
  }
}

/**
 * Orbit → Love mode: a mutual match is consent from both sides, so the 1:1
 * chat is opened directly (no follow / message-request gate). Idempotent.
 */
export async function createMatchConversation(userIdA: string, userIdB: string): Promise<string> {
  const conversationId = oneToOneConversationId(userIdA, userIdB);
  await insertConversationWithMembers(conversationId, false, null, [userIdA, userIdB]);
  return conversationId;
}

export type CreateOneToOneOutcome =
  | { outcome: "ready"; conversationId: string; isNew: boolean }
  | { outcome: "requires_request" }
  | { outcome: "self" }
  | { outcome: "blocked" };

/**
 * Idempotent (an existing conversation for this exact pair short-circuits
 * before the follow check even runs, same "a rejoin is always a safe
 * no-op" convention as worldsService.ts's joinWorld). For a genuinely new
 * pair, requires MUTUAL follow (both directions) before creating anything
 * — a one-directional follow is not enough (this is exactly the
 * first-contact gate `message_requests` exists to route around instead).
 *
 * Real Privacy & Safety backend — a block (either direction) is checked
 * BEFORE the existing-conversation short-circuit above, not after: an
 * EXISTING 1:1 conversation between two users who have since blocked each
 * other must not silently keep returning `ready` as if nothing changed
 * (that would let a blocked party keep fetching the conversation summary
 * and, via server.ts's chat relay, keep sending new messages into it).
 */
export async function createOneToOneConversation(callerId: string, participantUserId: string): Promise<CreateOneToOneOutcome> {
  if (callerId === participantUserId) return { outcome: "self" };
  if (await areBlockedEitherDirection(callerId, participantUserId)) return { outcome: "blocked" };

  const conversationId = oneToOneConversationId(callerId, participantUserId);
  const existing = await pool.query("SELECT 1 FROM conversations WHERE conversation_id = $1", [conversationId]);
  if ((existing.rowCount ?? 0) > 0) {
    return { outcome: "ready", conversationId, isNew: false };
  }

  const followStatus = await getFollowStatus(callerId, participantUserId);
  if (!(followStatus.isFollowing && followStatus.isFollowedBy)) {
    return { outcome: "requires_request" };
  }

  await insertConversationWithMembers(conversationId, false, null, [callerId, participantUserId]);
  return { outcome: "ready", conversationId, isNew: true };
}

/**
 * No follow-gating for a group create (this task's own instructions only
 * describe the follow/message-request gate for the 1:1 case) — the caller
 * is always added alongside every listed participant, deduplicated so a
 * caller who also lists their own id doesn't produce a conflicting insert
 * attempt (harmless either way under ON CONFLICT DO NOTHING, but avoids a
 * redundant round trip).
 */
export async function createGroupConversation(callerId: string, participantUserIds: string[], name: string | undefined): Promise<{ conversationId: string }> {
  const conversationId = generateGroupConversationId(callerId);
  // Fix round 2 (CON-B17): never put someone into a group with a person
  // they blocked or who blocked them (same rule as groupsService.createGroup).
  const others = Array.from(new Set(participantUserIds.filter((id) => id !== callerId)));
  const blockedFlags = await Promise.all(others.map((id) => areBlockedEitherDirection(callerId, id)));
  const memberIds = [callerId, ...others.filter((_, i) => !blockedFlags[i])];
  await insertConversationWithMembers(conversationId, true, name ?? null, memberIds);
  return { conversationId };
}

// -----------------------------------------------------------------------------
// PATCH /conversations/:id/read
// -----------------------------------------------------------------------------

export type MarkReadOutcome = { outcome: "updated"; lastReadAt: string } | { outcome: "not_found" } | { outcome: "forbidden" };

/** Distinguishes "no such conversation" (404) from "conversation exists but you're not in it" (403) — the UPDATE's own WHERE clause can't tell those apart on its own (0 rows matched either way), so a second existence check runs only on that miss. */
export async function markConversationRead(conversationId: string, userId: string): Promise<MarkReadOutcome> {
  const result = await pool.query<{ last_read_at: string }>(
    `UPDATE conversation_members SET last_read_at = now() WHERE conversation_id = $1 AND user_id = $2 RETURNING last_read_at`,
    [conversationId, userId],
  );
  if ((result.rowCount ?? 0) > 0) {
    return { outcome: "updated", lastReadAt: result.rows[0].last_read_at };
  }

  const conversationExists = await pool.query("SELECT 1 FROM conversations WHERE conversation_id = $1", [conversationId]);
  return (conversationExists.rowCount ?? 0) > 0 ? { outcome: "forbidden" } : { outcome: "not_found" };
}

// -----------------------------------------------------------------------------
// Message requests
// -----------------------------------------------------------------------------

export type MessageRequestStatus = "pending" | "accepted" | "declined";

export interface MessageRequestRow {
  id: string;
  requesterId: string;
  recipientId: string;
  status: MessageRequestStatus;
  createdAt: string;
  respondedAt: string | null;
}

interface MessageRequestDbRow {
  id: string;
  requester_id: string;
  recipient_id: string;
  status: MessageRequestStatus;
  created_at: string;
  responded_at: string | null;
}

function mapMessageRequest(row: MessageRequestDbRow): MessageRequestRow {
  return {
    id: row.id,
    requesterId: row.requester_id,
    recipientId: row.recipient_id,
    status: row.status,
    createdAt: row.created_at,
    respondedAt: row.responded_at,
  };
}

/** Fix (CON-B09): how long a declined sender must wait before a new request reaches the same person. */
export const MESSAGE_REQUEST_DECLINE_COOLDOWN_MS = 30 * 24 * 60 * 60 * 1000;

export type CreateMessageRequestOutcome =
  | { outcome: "pending"; request: MessageRequestRow }
  | { outcome: "already_accepted"; request: MessageRequestRow }
  | { outcome: "already_mutual_follow" }
  | { outcome: "self" }
  | { outcome: "blocked" };

/**
 * Idempotent, direction-sensitive (see the migration's doc comment on why
 * the unique constraint is an ORDERED pair, not symmetric): an existing
 * 'pending' row for this exact (requester, recipient) direction is
 * returned as-is; an existing 'declined' row is reset back to 'pending'
 * (re-request after a decline is allowed — same "re-request resets to
 * pending" convention as worldsService.ts's upsertPendingJoinRequest); an
 * existing 'accepted' row is left untouched and reported as
 * "already_accepted" — a real conversation already exists for this pair
 * (accept always creates one deterministically from the same two ids, see
 * respondToMessageRequest below), so the caller's underlying intent ("I
 * want to talk to this person") is already satisfied, not an error.
 *
 * Real Privacy & Safety backend — a block (either direction) is checked
 * before anything else: a message request is the OTHER first-contact path
 * to a real conversation (alongside createOneToOneConversation's mutual-
 * follow path above), so it needs the identical block gate to close the
 * same loophole.
 */
export async function createMessageRequest(requesterId: string, recipientId: string, introText?: string): Promise<CreateMessageRequestOutcome> {
  if (requesterId === recipientId) return { outcome: "self" };
  if (await areBlockedEitherDirection(requesterId, recipientId)) return { outcome: "blocked" };

  const followStatus = await getFollowStatus(requesterId, recipientId);
  if (followStatus.isFollowing && followStatus.isFollowedBy) {
    return { outcome: "already_mutual_follow" };
  }

  // Fix (CON-B09): after a decline, the same sender can't re-open the
  // request (or notify the recipient again) until the cooldown ends. The
  // sender is told nothing new — same as before — so a decline stays private.
  const prior = await pool.query<MessageRequestDbRow>(
    `SELECT * FROM message_requests WHERE requester_id = $1 AND recipient_id = $2`,
    [requesterId, recipientId],
  );
  const priorRow = prior.rows[0];
  if (priorRow && priorRow.status === "declined" && priorRow.responded_at
      && Date.now() - new Date(priorRow.responded_at).getTime() < MESSAGE_REQUEST_DECLINE_COOLDOWN_MS) {
    return { outcome: "pending", request: { ...mapMessageRequest(priorRow), status: "pending" } };
  }

  const result = await pool.query<MessageRequestDbRow>(
    `INSERT INTO message_requests (requester_id, recipient_id, status, intro_text)
     VALUES ($1, $2, 'pending', $3)
     ON CONFLICT (requester_id, recipient_id) DO UPDATE SET
       status = CASE WHEN message_requests.status = 'declined' THEN 'pending' ELSE message_requests.status END,
       intro_text = COALESCE(EXCLUDED.intro_text, message_requests.intro_text),
       responded_at = CASE WHEN message_requests.status = 'declined' THEN NULL ELSE message_requests.responded_at END
     RETURNING id, requester_id, recipient_id, status, created_at, responded_at`,
    [requesterId, recipientId, introText ?? null],
  );
  const request = mapMessageRequest(result.rows[0]);
  if (request.status === "pending") {
    void (async () => {
      const { createNotification } = await import("./notificationsService.js");
      await createNotification({
        recipientUserId: recipientId, actorUserId: requesterId, type: "message_request", contentType: null, contentId: request.id,
        metadata: { requestId: request.id, ...(introText ? { introText: introText.slice(0, 100) } : {}) },
      });
    })().catch(() => {});
  }
  return request.status === "accepted" ? { outcome: "already_accepted", request } : { outcome: "pending", request };
}

export interface IncomingMessageRequestView {
  id: string;
  status: MessageRequestStatus;
  createdAt: string;
  requester: ConversationParticipant;
  /** The short hello sent with the request, if any. */
  introText: string | null;
}

/** Pending requests where the caller is the RECIPIENT only (the "Requests" tab) — outgoing requests the caller sent are not returned here; nothing in this task asked for a symmetric "my sent requests" list. */
export async function listIncomingMessageRequests(recipientId: string): Promise<IncomingMessageRequestView[]> {
  const result = await pool.query<{
    id: string;
    status: MessageRequestStatus;
    created_at: string;
    user_id: string;
    display_name: string | null;
    username: string | null;
    avatar_url: string | null;
    profile_created_at: string | null;
    intro_text: string | null;
  }>(
    `SELECT mr.id, mr.status, mr.created_at, mr.intro_text,
            mr.requester_id AS user_id, u.display_name, u.username, u.avatar_url, u.created_at AS profile_created_at
     FROM message_requests mr
     LEFT JOIN users u ON u.user_id = mr.requester_id
     WHERE mr.recipient_id = $1 AND mr.status = 'pending'
       -- Fix (CON-B09): requests from someone you blocked (or who blocked you) are not listed.
       AND NOT EXISTS (
         SELECT 1 FROM blocked_users b
          WHERE (b.blocker_id = mr.recipient_id AND b.blocked_id = mr.requester_id)
             OR (b.blocker_id = mr.requester_id AND b.blocked_id = mr.recipient_id)
       )
     ORDER BY mr.created_at DESC`,
    [recipientId],
  );
  return result.rows.map((row) => ({
    id: row.id,
    status: row.status,
    createdAt: row.created_at,
    requester: mapParticipant(row),
    introText: row.intro_text,
  }));
}

export type RespondToMessageRequestOutcome =
  | { outcome: "accepted"; conversationId: string }
  | { outcome: "declined" }
  | { outcome: "not_found" }
  | { outcome: "forbidden" }
  | { outcome: "conflict" }
  | { outcome: "blocked" };

/**
 * Recipient-only (403 for the requester themselves or any uninvolved third
 * party — same recipient-only posture as Orbit Phase 2's
 * respondToRequest). Race-safe: the UPDATE carries its own
 * `WHERE status = 'pending'` guard, so two concurrent accept/decline calls
 * for the same request can't both succeed — the loser sees `rowCount ===
 * 0` after already having passed the pre-check, reported as the same
 * 'conflict' outcome a sequential double-response would get.
 *
 * Real Privacy & Safety backend — a block (either direction), checked only
 * on ACCEPT (declining a blocked party's request is always fine — it
 * creates nothing), closes the gap where one party sent a request, the
 * other later blocked them, and the request sits pending until accepted:
 * without this check, accept would still happily create a real
 * conversation between two users who should no longer be able to reach
 * each other at all.
 */
export async function respondToMessageRequest(requestId: string, callerId: string, accept: boolean): Promise<RespondToMessageRequestOutcome> {
  const existing = await pool.query<MessageRequestDbRow>("SELECT * FROM message_requests WHERE id = $1", [requestId]);
  const row = existing.rows[0];
  if (!row) return { outcome: "not_found" };
  if (row.recipient_id !== callerId) return { outcome: "forbidden" };
  if (row.status !== "pending") return { outcome: "conflict" };
  if (accept && (await areBlockedEitherDirection(row.requester_id, row.recipient_id))) return { outcome: "blocked" };

  const newStatus: MessageRequestStatus = accept ? "accepted" : "declined";
  const updateResult = await pool.query(`UPDATE message_requests SET status = $2, responded_at = now() WHERE id = $1 AND status = 'pending' RETURNING id`, [
    requestId,
    newStatus,
  ]);
  if ((updateResult.rowCount ?? 0) === 0) {
    return { outcome: "conflict" };
  }

  if (!accept) return { outcome: "declined" };

  const conversationId = oneToOneConversationId(row.requester_id, row.recipient_id);
  await insertConversationWithMembers(conversationId, false, null, [row.requester_id, row.recipient_id]);
  return { outcome: "accepted", conversationId };
}

// -----------------------------------------------------------------------------
// Connect real-features pass — mood-update live push.
//
// "Anyone with an open conversation with this user" (this task's own
// wording) is answered directly from `conversation_members` — every OTHER
// participant across EVERY conversation (1:1 or group) this user belongs
// to, not just 1:1s. `pushToUser` (src/redis/userNotify.ts) already no-ops
// for a recipient with no live connection anywhere, so there is no
// separate "is this person actually online" check needed here — the
// caller just pushes to every partner and lets that mechanism decide.
// MAX_MOOD_BROADCAST_RECIPIENTS bounds a pathological fan-out the same
// defensive way worldPostsService.ts's MAX_FAN_OUT_RECIPIENTS does, at a
// far smaller scale appropriate to a single user's own conversation count.
// -----------------------------------------------------------------------------

const MAX_MOOD_BROADCAST_RECIPIENTS = 500;

export async function listConversationPartnerUserIds(userId: string): Promise<string[]> {
  const result = await pool.query<{ user_id: string }>(
    `SELECT DISTINCT cm2.user_id
     FROM conversation_members cm1
     JOIN conversation_members cm2 ON cm2.conversation_id = cm1.conversation_id AND cm2.user_id <> cm1.user_id
     WHERE cm1.user_id = $1
       AND NOT EXISTS (
         SELECT 1 FROM blocked_users b
         WHERE (b.blocker_id = $1 AND b.blocked_id = cm2.user_id)
            OR (b.blocker_id = cm2.user_id AND b.blocked_id = $1)
       )
     LIMIT $2`,
    [userId, MAX_MOOD_BROADCAST_RECIPIENTS],
  );
  return result.rows.map((r) => r.user_id);
}

/** True when the two users are both members of at least one conversation (1:1 or group). */
export async function shareAnyConversation(userA: string, userB: string): Promise<boolean> {
  const result = await pool.query(
    `SELECT 1 FROM conversation_members cm1
     JOIN conversation_members cm2 ON cm2.conversation_id = cm1.conversation_id
     WHERE cm1.user_id = $1 AND cm2.user_id = $2 LIMIT 1`,
    [userA, userB],
  );
  return (result.rowCount ?? 0) > 0;
}

export type ConversationMembershipCheck = "member" | "not_found" | "forbidden";

/** Distinguishes "no such conversation" from "conversation exists but you're not in it" — same posture as markConversationRead above. Used by GET /conversations/:id/streak (this task's own added route). */
export async function checkConversationMembership(conversationId: string, userId: string): Promise<ConversationMembershipCheck> {
  const conversationExists = await pool.query("SELECT 1 FROM conversations WHERE conversation_id = $1", [conversationId]);
  if ((conversationExists.rowCount ?? 0) === 0) return "not_found";

  const memberResult = await pool.query("SELECT 1 FROM conversation_members WHERE conversation_id = $1 AND user_id = $2", [conversationId, userId]);
  return (memberResult.rowCount ?? 0) > 0 ? "member" : "forbidden";
}
