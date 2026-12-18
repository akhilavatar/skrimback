/**
 * Real group chats (the app used to keep groups only on the creator's
 * device, so other members never had them).
 *
 * Roles: owner (one, the creator) · admin · member.
 *   - owner/admin: add members, remove members (an admin can't remove the
 *     owner or another admin), rename, change the photo
 *   - owner only: make someone admin / member
 *   - anyone: leave. If the owner leaves, the longest-standing admin (else
 *     member) becomes owner; the group is deleted when the last person leaves.
 * Up to 256 members. People who block each other can't be added together.
 * Messages stay end-to-end encrypted and relay-only; this file only manages
 * who is in the group. Removing someone also removes them from the group's
 * live chat room right away.
 */
import { randomBytes } from "node:crypto";
import { pool } from "../db/pool.js";
import { broadcastToRoom } from "../redis/roomState.js";
import { evictUserFromRoom } from "../redis/roomEviction.js";
import { logError } from "../logger.js";

export const MAX_GROUP_MEMBERS = 256;
export type GroupRole = "owner" | "admin" | "member";

export interface GroupMemberView {
  userId: string;
  role: GroupRole;
  joinedAt: string;
  displayName: string | null;
  username: string | null;
  avatarUrl: string | null;
}
export type GroupVisibility = "private" | "public";
export interface SkippedMember { userId: string; reason: "not_found" | "blocked" | "already_member" }
export interface GroupView {
  conversationId: string;
  name: string;
  avatarUrl: string | null;
  description: string | null;
  rules: string | null;
  visibility: GroupVisibility;
  createdBy: string | null;
  /** The creator's name (also after they left); only on single-group reads. */
  createdByName?: string | null;
  createdAt: string;
  memberCount: number;
  myRole: GroupRole;
  members?: GroupMemberView[];
  /** Set after create / add: who wasn't added and why. */
  skipped?: SkippedMember[];
  /** Round 1 (CON-I28): the one announcement pinned for everyone (its message id only). */
  pinnedAnnouncement?: PinnedAnnouncement | null;
  /** Round 4 (CON-I34): only owners and admins can send new messages. */
  onlyAdminsSend?: boolean;
  /** Round 4 (CON-I34): members wait this many seconds between messages (0 = off). */
  slowModeSeconds?: number;
}
export interface PinnedAnnouncement { messageId: string; pinnedBy: string | null; pinnedByName: string | null; pinnedAt: string }

export type GroupOutcome<T = GroupView> =
  | { outcome: "ok"; group: T }
  | { outcome: "not_found" }
  | { outcome: "forbidden"; reason: string }
  | { outcome: "invalid"; reason: string };

const iso = (d: Date | string) => new Date(d).toISOString();

async function myRole(conversationId: string, userId: string): Promise<GroupRole | null> {
  const r = await pool.query<{ role: GroupRole }>(
    `SELECT cm.role FROM conversation_members cm JOIN conversations c ON c.conversation_id = cm.conversation_id
      WHERE cm.conversation_id = $1 AND cm.user_id = $2 AND c.is_group`,
    [conversationId, userId],
  );
  return r.rows[0]?.role ?? null;
}

/** Ids among `candidates` that block / are blocked by `userId`. */
export async function blockedWith(userId: string, candidates: string[]): Promise<Set<string>> {
  if (!candidates.length) return new Set();
  const r = await pool.query<{ other: string }>(
    `SELECT CASE WHEN blocker_id = $1 THEN blocked_id ELSE blocker_id END AS other FROM blocked_users
      WHERE (blocker_id = $1 AND blocked_id = ANY($2)) OR (blocked_id = $1 AND blocker_id = ANY($2))`,
    [userId, candidates],
  );
  return new Set(r.rows.map((x) => x.other));
}

/** Real users among `ids` (ids that don't match any account are dropped). */
async function existingUsers(ids: string[]): Promise<Set<string>> {
  if (!ids.length) return new Set();
  const r = await pool.query<{ user_id: string }>(`SELECT user_id FROM users WHERE user_id = ANY($1)`, [ids]);
  return new Set(r.rows.map((x) => x.user_id));
}

/** Candidates who block, or are blocked by, anyone in `members` (both directions). */
export async function blockedWithAny(members: string[], candidates: string[]): Promise<Set<string>> {
  if (!candidates.length || !members.length) return new Set();
  const r = await pool.query<{ other: string }>(
    `SELECT CASE WHEN blocker_id = ANY($2) THEN blocker_id ELSE blocked_id END AS other FROM blocked_users
      WHERE (blocker_id = ANY($1) AND blocked_id = ANY($2)) OR (blocked_id = ANY($1) AND blocker_id = ANY($2))`,
    [members, candidates],
  );
  return new Set(r.rows.map((x) => x.other));
}

/**
 * Removes someone from the group's live chat room so they stop receiving:
 * forgets their room membership AND (Part 2) drops any connection they
 * still have open in the room, on every server instance.
 */
async function dropFromRoom(conversationId: string, userId: string, reason: "removed" | "left"): Promise<void> {
  await pool.query(`DELETE FROM room_members WHERE room_id = $1 AND user_id = $2`, [conversationId, userId]).catch(() => {});
  await evictUserFromRoom(conversationId, userId, reason);
}

// -----------------------------------------------------------------------------
// Group messages, Part 2 — membership notices ("Priya added Ravi").
// Stored (membership facts only, never message content) so members who were
// offline still see them, and broadcast live to the group room.
// -----------------------------------------------------------------------------

export type GroupEventKind = "created" | "added" | "removed" | "left" | "role" | "owner" | "renamed" | "photo";

export interface GroupEventView {
  id: string;
  conversationId: string;
  kind: GroupEventKind;
  actorUserId: string | null;
  actorName: string | null;
  targetUserId: string | null;
  targetName: string | null;
  detail: Record<string, unknown>;
  createdAt: string;
}

async function namesOf(ids: string[]): Promise<Map<string, string>> {
  const unique = Array.from(new Set(ids.filter(Boolean)));
  if (!unique.length) return new Map();
  const r = await pool.query<{ user_id: string; display_name: string | null; username: string | null }>(
    `SELECT user_id, display_name, username FROM users WHERE user_id = ANY($1)`,
    [unique],
  );
  const out = new Map<string, string>();
  for (const row of r.rows) {
    const name = row.display_name || row.username;
    if (name) out.set(row.user_id, name);
  }
  return out;
}

function toEventView(row: any): GroupEventView {
  const detail = (row.detail ?? {}) as Record<string, unknown>;
  const { actorName, targetName, ...rest } = detail as { actorName?: string; targetName?: string };
  return {
    id: String(row.id),
    conversationId: row.conversation_id,
    kind: row.kind,
    actorUserId: row.actor_user_id,
    actorName: actorName ?? null,
    targetUserId: row.target_user_id,
    targetName: targetName ?? null,
    detail: rest,
    createdAt: iso(row.created_at),
  };
}

/** Saves the events and tells everyone currently in the group room. Never throws (a notice must not fail the real change). */
export async function recordGroupEvents(
  conversationId: string,
  events: { kind: GroupEventKind; actor: string; target?: string; detail?: Record<string, unknown> }[],
): Promise<void> {
  if (!events.length) return;
  try {
    const names = await namesOf(events.flatMap((e) => [e.actor, e.target ?? ""]));
    for (const e of events) {
      const detail = {
        ...(e.detail ?? {}),
        ...(names.get(e.actor) ? { actorName: names.get(e.actor) } : {}),
        ...(e.target && names.get(e.target) ? { targetName: names.get(e.target) } : {}),
      };
      const r = await pool.query(
        `INSERT INTO group_events (conversation_id, kind, actor_user_id, target_user_id, detail)
         VALUES ($1, $2, $3, $4, $5::jsonb)
         RETURNING id, conversation_id, kind, actor_user_id, target_user_id, detail, created_at`,
        [conversationId, e.kind, e.actor, e.target ?? null, JSON.stringify(detail)],
      );
      await broadcastToRoom(conversationId, { type: "group-member-event", conversationId, event: toEventView(r.rows[0]) });
    }
  } catch (err) {
    logError("Failed to record group event", { conversationId, message: err instanceof Error ? err.message : String(err) });
  }
}

/** Notices since you joined (newest 200), optionally only those after `afterId`. */
export async function listGroupEvents(conversationId: string, callerId: string, afterId?: string): Promise<GroupOutcome<GroupEventView[]>> {
  const me = await pool.query<{ joined_at: Date }>(
    `SELECT cm.joined_at FROM conversation_members cm JOIN conversations c ON c.conversation_id = cm.conversation_id
      WHERE cm.conversation_id = $1 AND cm.user_id = $2 AND c.is_group`,
    [conversationId, callerId],
  );
  if (!me.rows[0]) {
    const exists = await pool.query(`SELECT 1 FROM conversations WHERE conversation_id = $1 AND is_group`, [conversationId]);
    return (exists.rowCount ?? 0) > 0 ? { outcome: "forbidden", reason: "You're not in this group." } : { outcome: "not_found" };
  }
  const after = afterId && /^[0-9]{1,19}$/.test(afterId) ? afterId : "0";
  const r = await pool.query(
    `SELECT * FROM (
       SELECT id, conversation_id, kind, actor_user_id, target_user_id, detail, created_at FROM group_events
        WHERE conversation_id = $1 AND id > $2::bigint AND created_at >= $3::timestamptz
        ORDER BY id DESC LIMIT 200) recent
      ORDER BY id`,
    [conversationId, after, me.rows[0].joined_at],
  );
  return { outcome: "ok", group: r.rows.map(toEventView) };
}

export async function getGroup(conversationId: string, callerId: string): Promise<GroupOutcome> {
  const role = await myRole(conversationId, callerId);
  if (!role) {
    const exists = await pool.query(`SELECT 1 FROM conversations WHERE conversation_id = $1 AND is_group`, [conversationId]);
    return (exists.rowCount ?? 0) > 0 ? { outcome: "forbidden", reason: "You're not in this group." } : { outcome: "not_found" };
  }
  // Low round 3 (CON-B118): the original creator's name, even after they left.
  const c = await pool.query(
    `SELECT c.conversation_id, c.name, c.avatar_url, c.description, c.rules, c.visibility, c.created_by, c.created_at,
            c.only_admins_send, c.slow_mode_seconds,
            COALESCE(u.display_name, u.username) AS created_by_name,
            c.pinned_announcement_id, c.pinned_announcement_by, c.pinned_announcement_at,
            COALESCE(pu.display_name, pu.username) AS pinned_by_name
       FROM conversations c LEFT JOIN users u ON u.user_id = c.created_by
       LEFT JOIN users pu ON pu.user_id = c.pinned_announcement_by
      WHERE c.conversation_id = $1`,
    [conversationId],
  );
  const m = await pool.query<{ user_id: string; role: GroupRole; joined_at: Date; display_name: string | null; username: string | null; avatar_url: string | null }>(
    `SELECT cm.user_id, cm.role, cm.joined_at, u.display_name, u.username, u.avatar_url
       FROM conversation_members cm LEFT JOIN users u ON u.user_id = cm.user_id
      WHERE cm.conversation_id = $1
      ORDER BY CASE cm.role WHEN 'owner' THEN 0 WHEN 'admin' THEN 1 ELSE 2 END, cm.joined_at, cm.user_id`,
    [conversationId],
  );
  const row = c.rows[0];
  return {
    outcome: "ok",
    group: {
      conversationId,
      name: row.name || "Group",
      avatarUrl: row.avatar_url,
      description: row.description ?? null,
      rules: row.rules ?? null,
      visibility: row.visibility === "public" ? "public" : "private",
      createdBy: row.created_by,
      createdByName: row.created_by_name ?? null,
      createdAt: iso(row.created_at),
      memberCount: m.rows.length,
      myRole: role,
      members: m.rows.map((x) => ({ userId: x.user_id, role: x.role, joinedAt: iso(x.joined_at), displayName: x.display_name, username: x.username, avatarUrl: x.avatar_url })),
      onlyAdminsSend: !!row.only_admins_send,
      slowModeSeconds: Number(row.slow_mode_seconds) || 0,
      pinnedAnnouncement: row.pinned_announcement_id
        ? { messageId: row.pinned_announcement_id, pinnedBy: row.pinned_announcement_by ?? null, pinnedByName: row.pinned_by_name ?? null, pinnedAt: iso(row.pinned_announcement_at ?? row.created_at) }
        : null,
    },
  };
}

/**
 * Round 1 (CON-I28): owners and admins pin one announcement for the whole
 * group (or clear it with null). Only the message id is stored; the text
 * stays end-to-end encrypted on members' phones. Everyone in the group room
 * is told right away.
 */
export async function setPinnedAnnouncement(conversationId: string, callerId: string, messageId: string | null): Promise<GroupOutcome<{ pinnedAnnouncement: PinnedAnnouncement | null }>> {
  const role = await myRole(conversationId, callerId);
  if (!role) {
    const exists = await pool.query(`SELECT 1 FROM conversations WHERE conversation_id = $1 AND is_group`, [conversationId]);
    return (exists.rowCount ?? 0) > 0 ? { outcome: "forbidden", reason: "You're not in this group." } : { outcome: "not_found" };
  }
  if (role === "member") return { outcome: "forbidden", reason: "Only the group's owner or admins can pin an announcement." };
  const r = await pool.query<{ pinned_announcement_at: Date | null }>(
    `UPDATE conversations
        SET pinned_announcement_id = $2,
            pinned_announcement_by = CASE WHEN $2::text IS NULL THEN NULL ELSE $3 END,
            pinned_announcement_at = CASE WHEN $2::text IS NULL THEN NULL ELSE now() END
      WHERE conversation_id = $1 AND is_group
      RETURNING pinned_announcement_at`,
    [conversationId, messageId, callerId],
  );
  let pinned: PinnedAnnouncement | null = null;
  if (messageId) {
    const names = await namesOf([callerId]);
    pinned = { messageId, pinnedBy: callerId, pinnedByName: names.get(callerId) ?? null, pinnedAt: iso(r.rows[0]?.pinned_announcement_at ?? new Date()) };
  }
  try {
    await broadcastToRoom(conversationId, { type: "group-announcement-pinned", conversationId, pinnedAnnouncement: pinned });
  } catch (err) {
    logError("Failed to broadcast pinned announcement", { conversationId, message: err instanceof Error ? err.message : String(err) });
  }
  return { outcome: "ok", group: { pinnedAnnouncement: pinned } };
}

/**
 * Round 1 (CON-I27): notes that these people were @mentioned in a group
 * message just now. Only current members other than the sender count, and
 * never someone who blocked the sender or whom the sender blocked. Returns
 * who was noted.
 */
export async function recordMentions(conversationId: string, senderId: string, mentionedIds: string[]): Promise<string[]> {
  const wanted = Array.from(new Set(mentionedIds.filter((id) => id && id !== senderId))).slice(0, 50);
  if (!wanted.length) return [];
  const r = await pool.query<{ user_id: string }>(
    `UPDATE conversation_members m SET mention_at = now()
      WHERE m.conversation_id = $1 AND m.user_id = ANY($2)
        AND EXISTS (SELECT 1 FROM conversations c WHERE c.conversation_id = m.conversation_id AND c.is_group)
        AND EXISTS (SELECT 1 FROM conversation_members s WHERE s.conversation_id = $1 AND s.user_id = $3)
        AND NOT EXISTS (
          SELECT 1 FROM blocked_users b
           WHERE (b.blocker_id = $3 AND b.blocked_id = m.user_id) OR (b.blocker_id = m.user_id AND b.blocked_id = $3))
      RETURNING m.user_id`,
    [conversationId, wanted, senderId],
  );
  return r.rows.map((x) => x.user_id);
}

export async function listMyGroups(userId: string): Promise<GroupView[]> {
  const r = await pool.query(
    `SELECT c.conversation_id, c.name, c.avatar_url, c.description, c.rules, c.visibility, c.created_by, c.created_at, cm.role,
            (SELECT count(*) FROM conversation_members x WHERE x.conversation_id = c.conversation_id) AS n
       FROM conversations c JOIN conversation_members cm ON cm.conversation_id = c.conversation_id AND cm.user_id = $1
      WHERE c.is_group
      ORDER BY c.last_message_at DESC`,
    [userId],
  );
  return r.rows.map((x: any) => ({ conversationId: x.conversation_id, name: x.name || "Group", avatarUrl: x.avatar_url, description: x.description ?? null, rules: x.rules ?? null, visibility: x.visibility === "public" ? "public" as const : "private" as const, createdBy: x.created_by, createdAt: iso(x.created_at), memberCount: Number(x.n), myRole: x.role }));
}

export interface GroupDetailsInput { description?: string | null; rules?: string | null; visibility?: GroupVisibility }
/** Round 4 (CON-I34): who may send, and how often. Admin-only to change. */
export interface GroupSendRulesInput { onlyAdminsSend?: boolean; slowModeSeconds?: number }
export const SLOW_MODE_CHOICES = [0, 10, 30, 60, 300, 900, 3600] as const;
const clean = (v: string | null | undefined, max: number) => (v === undefined ? undefined : v === null ? null : v.trim().slice(0, max) || null);

export async function createGroup(creatorId: string, input: { name: string; memberIds: string[]; avatarUrl?: string } & GroupDetailsInput): Promise<GroupOutcome> {
  const name = input.name.trim();
  if (!name) return { outcome: "invalid", reason: "Give the group a name." };
  const others = Array.from(new Set(input.memberIds.filter((id) => id && id !== creatorId)));
  if (others.length === 0) return { outcome: "invalid", reason: "Add at least one other person." };
  if (others.length + 1 > MAX_GROUP_MEMBERS) return { outcome: "invalid", reason: `A group can have up to ${MAX_GROUP_MEMBERS} members.` };
  const real = await existingUsers(others);
  const blocked = await blockedWith(creatorId, others);
  const skipped: SkippedMember[] = [];
  const memberIds: string[] = [];
  for (const id of others) {
    if (!real.has(id)) skipped.push({ userId: id, reason: "not_found" });
    else if (blocked.has(id)) skipped.push({ userId: id, reason: "blocked" });
    else memberIds.push(id);
  }
  // People who block each other can't be in the group together: keep the first, skip the later one.
  for (let i = memberIds.length - 1; i > 0; i--) {
    const clash = await blockedWithAny(memberIds.slice(0, i), [memberIds[i]!]);
    if (clash.size) { skipped.push({ userId: memberIds[i]!, reason: "blocked" }); memberIds.splice(i, 1); }
  }
  if (memberIds.length === 0) return { outcome: "invalid", reason: "None of those people can be added." };

  const conversationId = `gconv-${creatorId}-${Date.now()}-${randomBytes(4).toString("hex")}`;
  const client = await pool.connect();
  try {
    await client.query("BEGIN");
    await client.query(
      `INSERT INTO conversations (conversation_id, is_group, name, avatar_url, created_by, description, rules, visibility) VALUES ($1, true, $2, $3, $4, $5, $6, $7)`,
      [conversationId, name.slice(0, 80), input.avatarUrl ?? null, creatorId, clean(input.description, 500) ?? null, clean(input.rules, 2000) ?? null, input.visibility === "public" ? "public" : "private"],
    );
    await client.query(`INSERT INTO conversation_members (conversation_id, user_id, role) VALUES ($1, $2, 'owner')`, [conversationId, creatorId]);
    for (const id of memberIds) await client.query(`INSERT INTO conversation_members (conversation_id, user_id, role) VALUES ($1, $2, 'member')`, [conversationId, id]);
    await client.query("COMMIT");
  } catch (e) {
    await client.query("ROLLBACK");
    throw e;
  } finally {
    client.release();
  }
  await recordGroupEvents(conversationId, [{ kind: "created", actor: creatorId, detail: { name: name.slice(0, 80), memberCount: memberIds.length + 1 } }]);
  const out = await getGroup(conversationId, creatorId);
  if (out.outcome === "ok") out.group.skipped = skipped;
  return out;
}

export async function updateGroup(conversationId: string, callerId: string, patch: { name?: string; avatarUrl?: string | null } & GroupDetailsInput & GroupSendRulesInput): Promise<GroupOutcome> {
  const role = await myRole(conversationId, callerId);
  if (!role) return { outcome: "not_found" };
  if (role === "member") return { outcome: "forbidden", reason: "Only admins can change the group." };
  if (patch.name !== undefined && !patch.name.trim()) return { outcome: "invalid", reason: "Give the group a name." };
  const before = (await pool.query<{ name: string | null; avatar_url: string | null }>(`SELECT name, avatar_url FROM conversations WHERE conversation_id = $1`, [conversationId])).rows[0];
  await pool.query(
    `UPDATE conversations SET name = COALESCE($2, name), avatar_url = CASE WHEN $3 THEN $4 ELSE avatar_url END WHERE conversation_id = $1`,
    [conversationId, patch.name?.trim().slice(0, 80) ?? null, patch.avatarUrl !== undefined, patch.avatarUrl ?? null],
  );
  if (patch.description !== undefined || patch.rules !== undefined || patch.visibility !== undefined) {
    await pool.query(
      `UPDATE conversations SET
         description = CASE WHEN $2 THEN $3 ELSE description END,
         rules = CASE WHEN $4 THEN $5 ELSE rules END,
         visibility = COALESCE($6, visibility)
       WHERE conversation_id = $1`,
      [conversationId, patch.description !== undefined, clean(patch.description, 500) ?? null, patch.rules !== undefined, clean(patch.rules, 2000) ?? null, patch.visibility ?? null],
    );
  }
  if (patch.onlyAdminsSend !== undefined || patch.slowModeSeconds !== undefined) {
    await pool.query(
      `UPDATE conversations SET
         only_admins_send = COALESCE($2, only_admins_send),
         slow_mode_seconds = COALESCE($3, slow_mode_seconds)
       WHERE conversation_id = $1`,
      [conversationId, patch.onlyAdminsSend ?? null, patch.slowModeSeconds ?? null],
    );
  }
  const events: { kind: GroupEventKind; actor: string; detail?: Record<string, unknown> }[] = [];
  const newName = patch.name?.trim().slice(0, 80);
  if (newName !== undefined && newName !== before?.name) events.push({ kind: "renamed", actor: callerId, detail: { name: newName } });
  if (patch.avatarUrl !== undefined && (patch.avatarUrl ?? null) !== (before?.avatar_url ?? null)) events.push({ kind: "photo", actor: callerId });
  await recordGroupEvents(conversationId, events);
  return getGroup(conversationId, callerId);
}

export async function addMembers(conversationId: string, callerId: string, userIds: string[]): Promise<GroupOutcome> {
  const role = await myRole(conversationId, callerId);
  if (!role) return { outcome: "not_found" };
  if (role === "member") return { outcome: "forbidden", reason: "Only admins can add people." };
  const current = new Set((await pool.query<{ user_id: string }>(`SELECT user_id FROM conversation_members WHERE conversation_id = $1`, [conversationId])).rows.map((r) => r.user_id));
  const unique = Array.from(new Set(userIds)).filter(Boolean);
  const skipped: SkippedMember[] = unique.filter((id) => current.has(id)).map((userId) => ({ userId, reason: "already_member" as const }));
  const fresh = unique.filter((id) => !current.has(id));
  const real = await existingUsers(fresh);
  // Blocks are checked both ways, against everyone already in the group (not only you).
  const blocked = await blockedWithAny(Array.from(current), fresh);
  const toAdd: string[] = [];
  for (const id of fresh) {
    if (!real.has(id)) skipped.push({ userId: id, reason: "not_found" });
    else if (blocked.has(id)) skipped.push({ userId: id, reason: "blocked" });
    else toAdd.push(id);
  }
  for (let i = toAdd.length - 1; i > 0; i--) {
    const clash = await blockedWithAny(toAdd.slice(0, i), [toAdd[i]!]);
    if (clash.size) { skipped.push({ userId: toAdd[i]!, reason: "blocked" }); toAdd.splice(i, 1); }
  }
  if (current.size + toAdd.length > MAX_GROUP_MEMBERS) return { outcome: "invalid", reason: `A group can have up to ${MAX_GROUP_MEMBERS} members.` };
  const added: string[] = [];
  for (const id of toAdd) {
    const r = await pool.query(`INSERT INTO conversation_members (conversation_id, user_id, role) VALUES ($1, $2, 'member') ON CONFLICT DO NOTHING`, [conversationId, id]);
    if ((r.rowCount ?? 0) > 0) added.push(id);
  }
  // An admin adding someone back lifts their removal ban.
  if (added.length) await pool.query(`DELETE FROM group_bans WHERE conversation_id = $1 AND user_id = ANY($2)`, [conversationId, added]);
  await recordGroupEvents(conversationId, added.map((id) => ({ kind: "added" as const, actor: callerId, target: id })));
  const out = await getGroup(conversationId, callerId);
  if (out.outcome === "ok") out.group.skipped = skipped;
  return out;
}

export async function removeMember(conversationId: string, callerId: string, targetId: string): Promise<GroupOutcome> {
  if (targetId === callerId) return leaveGroup(conversationId, callerId) as Promise<GroupOutcome>;
  const role = await myRole(conversationId, callerId);
  if (!role) return { outcome: "not_found" };
  const targetRole = await myRole(conversationId, targetId);
  if (!targetRole) return { outcome: "not_found" };
  if (role === "member") return { outcome: "forbidden", reason: "Only admins can remove people." };
  if (targetRole === "owner") return { outcome: "forbidden", reason: "The group owner can't be removed." };
  if (targetRole === "admin" && role !== "owner") return { outcome: "forbidden", reason: "Only the owner can remove an admin." };
  await pool.query(`DELETE FROM conversation_members WHERE conversation_id = $1 AND user_id = $2`, [conversationId, targetId]);
  // Removed people can't come back through an invite link until an admin adds them again.
  await pool.query(
    `INSERT INTO group_bans (conversation_id, user_id, banned_by) VALUES ($1, $2, $3) ON CONFLICT (conversation_id, user_id) DO UPDATE SET banned_by = EXCLUDED.banned_by, created_at = now()`,
    [conversationId, targetId, callerId],
  );
  await dropFromRoom(conversationId, targetId, "removed");
  await recordGroupEvents(conversationId, [{ kind: "removed", actor: callerId, target: targetId }]);
  return getGroup(conversationId, callerId);
}

export async function setRole(conversationId: string, callerId: string, targetId: string, newRole: "admin" | "member"): Promise<GroupOutcome> {
  const role = await myRole(conversationId, callerId);
  if (!role) return { outcome: "not_found" };
  if (role !== "owner") return { outcome: "forbidden", reason: "Only the owner can change roles." };
  const targetRole = await myRole(conversationId, targetId);
  if (!targetRole) return { outcome: "not_found" };
  if (targetRole === "owner") return { outcome: "invalid", reason: "The owner's role can't be changed." };
  const r = await pool.query(`UPDATE conversation_members SET role = $3 WHERE conversation_id = $1 AND user_id = $2 AND role <> $3`, [conversationId, targetId, newRole]);
  if ((r.rowCount ?? 0) > 0) await recordGroupEvents(conversationId, [{ kind: "role", actor: callerId, target: targetId, detail: { role: newRole } }]);
  return getGroup(conversationId, callerId);
}

export async function leaveGroup(conversationId: string, userId: string): Promise<GroupOutcome<{ left: true; deleted: boolean }>> {
  const role = await myRole(conversationId, userId);
  if (!role) return { outcome: "not_found" };
  const client = await pool.connect();
  let deleted = false;
  let newOwner: string | null = null;
  try {
    await client.query("BEGIN");
    await client.query(`DELETE FROM conversation_members WHERE conversation_id = $1 AND user_id = $2`, [conversationId, userId]);
    const rest = await client.query<{ user_id: string; role: GroupRole }>(
      `SELECT user_id, role FROM conversation_members WHERE conversation_id = $1 ORDER BY CASE role WHEN 'admin' THEN 0 ELSE 1 END, joined_at LIMIT 1`,
      [conversationId],
    );
    if (rest.rows.length === 0) {
      await client.query(`DELETE FROM conversations WHERE conversation_id = $1`, [conversationId]);
      deleted = true;
    } else if (role === "owner") {
      await client.query(`UPDATE conversation_members SET role = 'owner' WHERE conversation_id = $1 AND user_id = $2`, [conversationId, rest.rows[0].user_id]);
      newOwner = rest.rows[0].user_id;
    }
    await client.query("COMMIT");
  } catch (e) {
    await client.query("ROLLBACK");
    throw e;
  } finally {
    client.release();
  }
  await dropFromRoom(conversationId, userId, "left");
  if (!deleted) {
    await recordGroupEvents(conversationId, [
      { kind: "left", actor: userId },
      ...(newOwner ? [{ kind: "owner" as const, actor: userId, target: newOwner }] : []),
    ]);
  }
  return { outcome: "ok", group: { left: true, deleted } };
}

/**
 * Owner only: deletes the group for everyone. Members are dropped from the
 * live room and told, and the group's membership notices and invite link go
 * with it (messages were never stored on the server).
 */
export async function deleteGroup(conversationId: string, callerId: string): Promise<GroupOutcome<{ deleted: true; memberCount: number }>> {
  const role = await myRole(conversationId, callerId);
  if (!role) return { outcome: "not_found" };
  if (role !== "owner") return { outcome: "forbidden", reason: "Only the group owner can delete the group." };
  const members = (await pool.query<{ user_id: string }>(`SELECT user_id FROM conversation_members WHERE conversation_id = $1`, [conversationId])).rows.map((r) => r.user_id);
  await broadcastToRoom(conversationId, { type: "group-deleted", conversationId }).catch(() => {});
  await pool.query(`DELETE FROM conversations WHERE conversation_id = $1 AND is_group`, [conversationId]);
  for (const id of members) await dropFromRoom(conversationId, id, "removed");
  return { outcome: "ok", group: { deleted: true, memberCount: members.length } };
}

/** For the live-room rule: is this user a current member of this group? */
/**
 * Round 4 (CON-I34): may this person send a new (not silent) message in the
 * group right now? Reactions, read receipts and poll votes are always allowed.
 * Returns the rule and the caller's role; the slow-mode clock lives in Redis.
 */
export async function groupSendRules(conversationId: string, userId: string): Promise<{ role: GroupRole | null; onlyAdminsSend: boolean; slowModeSeconds: number }> {
  const r = await pool.query<{ role: GroupRole; only_admins_send: boolean; slow_mode_seconds: number }>(
    `SELECT m.role, c.only_admins_send, c.slow_mode_seconds
       FROM conversation_members m JOIN conversations c ON c.conversation_id = m.conversation_id
      WHERE m.conversation_id = $1 AND m.user_id = $2`,
    [conversationId, userId],
  );
  const row = r.rows[0];
  if (!row) return { role: null, onlyAdminsSend: false, slowModeSeconds: 0 };
  return { role: row.role, onlyAdminsSend: !!row.only_admins_send, slowModeSeconds: Number(row.slow_mode_seconds) || 0 };
}

export async function isGroupMember(conversationId: string, userId: string): Promise<boolean> {
  return (await myRole(conversationId, userId)) !== null;
}
