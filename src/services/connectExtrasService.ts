// -----------------------------------------------------------------------------
// Connect fixes — real online status (with a privacy setting), per-person
// chat mute / pin / hide, group invite links, and Vibe stories that other
// people can actually see.
// -----------------------------------------------------------------------------
import { randomBytes } from "node:crypto";
import { pool } from "../db/pool.js";
import { getPresence } from "../redis/presence.js";
import { areBlockedEitherDirection } from "./privacyService.js";
import { blockedWith, recordGroupEvents, MAX_GROUP_MEMBERS } from "./groupsService.js";

// ---- Online status -----------------------------------------------------------

export async function getShowOnlineStatus(userId: string): Promise<boolean> {
  const r = await pool.query<{ show_online_status: boolean }>(`SELECT show_online_status FROM users WHERE user_id = $1`, [userId]);
  return r.rows[0]?.show_online_status ?? true;
}

export async function setShowOnlineStatus(userId: string, visible: boolean): Promise<void> {
  await pool.query(
    `INSERT INTO users (user_id, show_online_status) VALUES ($1, $2)
     ON CONFLICT (user_id) DO UPDATE SET show_online_status = $2, updated_at = now()`,
    [userId, visible],
  );
}

/**
 * Is this person online right now? Only answered for someone you share a
 * chat with, who hasn't blocked you, and only if BOTH of you show your
 * online status (if you hide yours, you don't see others' either).
 * `online: null` means "not shown".
 */
export async function getOnlineStatus(viewerId: string, targetId: string): Promise<{ online: boolean | null }> {
  if (viewerId === targetId) return { online: null };
  const shared = await pool.query(
    `SELECT 1 FROM conversation_members a JOIN conversation_members b ON a.conversation_id = b.conversation_id
     WHERE a.user_id = $1 AND b.user_id = $2 LIMIT 1`,
    [viewerId, targetId],
  );
  if ((shared.rowCount ?? 0) === 0) return { online: null };
  if (await areBlockedEitherDirection(viewerId, targetId)) return { online: null };
  const [mine, theirs] = await Promise.all([getShowOnlineStatus(viewerId), getShowOnlineStatus(targetId)]);
  if (!mine || !theirs) return { online: null };
  const p = await getPresence(targetId);
  return { online: p.status !== "offline" };
}

// ---- Mute / pin / hide a chat (just for you) --------------------------------

export interface ChatPrefs { muted: boolean; pinned: boolean; hidden: boolean; mutedUntil: string | null }
export interface ChatPrefsPatch { muted?: boolean; pinned?: boolean; hidden?: boolean; muteForHours?: number }

/** A mute with an end time that has passed no longer counts. */
const MUTE_ACTIVE_SQL = "(muted AND (muted_until IS NULL OR muted_until > now()))";

export async function setChatPrefs(conversationId: string, userId: string, patch: ChatPrefsPatch): Promise<{ outcome: "ok"; prefs: ChatPrefs } | { outcome: "not_found" }> {
  // muted: true with muteForHours -> muted until then; without -> always.
  // muted: false clears both.
  const muteHours = patch.muted === true && patch.muteForHours ? patch.muteForHours : null;
  const r = await pool.query<{ muted_now: boolean; muted_until: Date | null; pinned: boolean; hidden_at: string | null }>(
    `UPDATE conversation_members SET
       muted = COALESCE($3, muted),
       muted_until = CASE WHEN $3::boolean IS NULL THEN muted_until
                          WHEN $3 AND $6::int IS NOT NULL THEN now() + make_interval(hours => $6::int)
                          ELSE NULL END,
       pinned = COALESCE($4, pinned),
       hidden_at = CASE WHEN $5::boolean IS NULL THEN hidden_at WHEN $5 THEN now() ELSE NULL END
     WHERE conversation_id = $1 AND user_id = $2
     RETURNING ${MUTE_ACTIVE_SQL} AS muted_now, muted_until, pinned, hidden_at`,
    [conversationId, userId, patch.muted ?? null, patch.pinned ?? null, patch.hidden ?? null, muteHours],
  );
  const row = r.rows[0];
  if (!row) return { outcome: "not_found" };
  return { outcome: "ok", prefs: { muted: row.muted_now, mutedUntil: row.muted_now && row.muted_until ? new Date(row.muted_until).toISOString() : null, pinned: row.pinned, hidden: row.hidden_at !== null } };
}

export async function getChatPrefs(conversationId: string, userId: string): Promise<ChatPrefs | null> {
  const r = await pool.query<{ muted_now: boolean; muted_until: Date | null; pinned: boolean; hidden_at: string | null }>(
    `SELECT ${MUTE_ACTIVE_SQL} AS muted_now, muted_until, pinned, hidden_at FROM conversation_members WHERE conversation_id = $1 AND user_id = $2`,
    [conversationId, userId],
  );
  const row = r.rows[0];
  if (!row) return null;
  return { muted: row.muted_now, mutedUntil: row.muted_now && row.muted_until ? new Date(row.muted_until).toISOString() : null, pinned: row.pinned, hidden: row.hidden_at !== null };
}

export async function isChatMuted(conversationId: string, userId: string): Promise<boolean> {
  const r = await pool.query(`SELECT 1 FROM conversation_members WHERE conversation_id = $1 AND user_id = $2 AND ${MUTE_ACTIVE_SQL}`, [conversationId, userId]);
  return (r.rowCount ?? 0) > 0;
}

// ---- Group invite links -------------------------------------------------------

async function groupRole(conversationId: string, userId: string): Promise<string | null> {
  const r = await pool.query<{ role: string }>(
    `SELECT cm.role FROM conversation_members cm JOIN conversations c ON c.conversation_id = cm.conversation_id
     WHERE cm.conversation_id = $1 AND cm.user_id = $2 AND c.is_group`,
    [conversationId, userId],
  );
  return r.rows[0]?.role ?? null;
}

const newToken = () => randomBytes(12).toString("base64url");

export async function getInviteLink(conversationId: string, userId: string, reset: boolean): Promise<{ outcome: "ok"; token: string } | { outcome: "not_found" } | { outcome: "forbidden" }> {
  const role = await groupRole(conversationId, userId);
  if (!role) return { outcome: "not_found" };
  if (role === "member") return { outcome: "forbidden" };
  if (!reset) {
    const r = await pool.query<{ token: string }>(`SELECT token FROM group_invite_links WHERE conversation_id = $1`, [conversationId]);
    if (r.rows[0]) return { outcome: "ok", token: r.rows[0].token };
  }
  const token = newToken();
  await pool.query(
    `INSERT INTO group_invite_links (conversation_id, token, created_by) VALUES ($1, $2, $3)
     ON CONFLICT (conversation_id) DO UPDATE SET token = EXCLUDED.token, created_by = EXCLUDED.created_by, created_at = now()`,
    [conversationId, token, userId],
  );
  return { outcome: "ok", token };
}

export interface InvitePreview { conversationId: string; name: string; avatarUrl: string | null; memberCount: number; alreadyMember: boolean }

async function findInvite(token: string): Promise<{ conversation_id: string; created_by: string; name: string | null; avatar_url: string | null } | undefined> {
  const r = await pool.query(
    `SELECT l.conversation_id, l.created_by, c.name, c.avatar_url FROM group_invite_links l
     JOIN conversations c ON c.conversation_id = l.conversation_id WHERE l.token = $1`,
    [token],
  );
  return r.rows[0];
}

export async function previewInvite(token: string, userId: string): Promise<InvitePreview | undefined> {
  const inv = await findInvite(token);
  if (!inv) return undefined;
  const [count, me] = await Promise.all([
    pool.query<{ c: string }>(`SELECT COUNT(*) AS c FROM conversation_members WHERE conversation_id = $1`, [inv.conversation_id]),
    pool.query(`SELECT 1 FROM conversation_members WHERE conversation_id = $1 AND user_id = $2`, [inv.conversation_id, userId]),
  ]);
  return { conversationId: inv.conversation_id, name: inv.name || "Group", avatarUrl: inv.avatar_url, memberCount: Number(count.rows[0]!.c), alreadyMember: (me.rowCount ?? 0) > 0 };
}

export async function joinByInvite(token: string, userId: string): Promise<{ outcome: "joined" | "already"; conversationId: string } | { outcome: "not_found" } | { outcome: "full" } | { outcome: "blocked" }> {
  const inv = await findInvite(token);
  if (!inv) return { outcome: "not_found" };
  const existing = await pool.query(`SELECT 1 FROM conversation_members WHERE conversation_id = $1 AND user_id = $2`, [inv.conversation_id, userId]);
  if ((existing.rowCount ?? 0) > 0) return { outcome: "already", conversationId: inv.conversation_id };
  const count = await pool.query<{ c: string }>(`SELECT COUNT(*) AS c FROM conversation_members WHERE conversation_id = $1`, [inv.conversation_id]);
  if (Number(count.rows[0]!.c) >= MAX_GROUP_MEMBERS) return { outcome: "full" };
  if ((await blockedWith(inv.created_by, [userId])).size > 0) return { outcome: "blocked" };
  await pool.query(`INSERT INTO conversation_members (conversation_id, user_id, role) VALUES ($1, $2, 'member') ON CONFLICT DO NOTHING`, [inv.conversation_id, userId]);
  await recordGroupEvents(inv.conversation_id, [{ kind: "added", actor: userId, target: userId, detail: { viaLink: true } }]);
  return { outcome: "joined", conversationId: inv.conversation_id };
}

// ---- Vibe stories (24h) --------------------------------------------------------

export interface VibeStoryView { id: string; userId: string; content: Record<string, unknown>; createdAt: string; expiresAt: string; username: string | null; displayName: string | null; avatarUrl: string | null }

export async function createVibeStory(userId: string, content: Record<string, unknown>): Promise<VibeStoryView> {
  // One live story per person — a new one replaces the old.
  await pool.query(`DELETE FROM vibe_stories WHERE user_id = $1`, [userId]);
  const r = await pool.query(
    `INSERT INTO vibe_stories (user_id, content, expires_at) VALUES ($1, $2, now() + interval '24 hours') RETURNING id`,
    [userId, JSON.stringify(content)],
  );
  return (await listVibeStories(userId, [r.rows[0].id]))[0]!;
}

export async function deleteMyVibeStory(userId: string): Promise<void> {
  await pool.query(`DELETE FROM vibe_stories WHERE user_id = $1`, [userId]);
}

/** Your own story + stories of people you chat with (not blocked), newest first. */
export async function listVibeStories(viewerId: string, onlyIds?: string[]): Promise<VibeStoryView[]> {
  const r = await pool.query(
    `SELECT s.id, s.user_id, s.content, s.created_at, s.expires_at, u.username, u.display_name, u.avatar_url
     FROM vibe_stories s LEFT JOIN users u ON u.user_id = s.user_id
     WHERE s.expires_at > now()
       AND ($2::uuid[] IS NULL OR s.id = ANY($2::uuid[]))
       AND (s.user_id = $1 OR EXISTS (
         SELECT 1 FROM conversation_members a JOIN conversation_members b ON a.conversation_id = b.conversation_id
         JOIN conversations c ON c.conversation_id = a.conversation_id AND NOT c.is_group
         WHERE a.user_id = $1 AND b.user_id = s.user_id))
       AND NOT EXISTS (SELECT 1 FROM blocked_users bu WHERE (bu.blocker_id = $1 AND bu.blocked_id = s.user_id) OR (bu.blocker_id = s.user_id AND bu.blocked_id = $1))
     ORDER BY (s.user_id = $1) DESC, s.created_at DESC
     LIMIT 100`,
    [viewerId, onlyIds ?? null],
  );
  return r.rows.map((x: any) => ({
    id: x.id, userId: x.user_id, content: x.content, createdAt: new Date(x.created_at).toISOString(), expiresAt: new Date(x.expires_at).toISOString(),
    username: x.username, displayName: x.display_name, avatarUrl: x.avatar_url,
  }));
}

// ---- Call bookmarks (saved on the server, so they follow you to other phones) ----

export async function listCallBookmarks(userId: string): Promise<Record<string, unknown>[]> {
  const r = await pool.query<{ data: Record<string, unknown> }>(`SELECT data FROM call_bookmarks WHERE user_id = $1 ORDER BY created_at DESC LIMIT 200`, [userId]);
  return r.rows.map((x) => x.data);
}

export async function saveCallBookmark(userId: string, id: string, data: Record<string, unknown>): Promise<void> {
  await pool.query(
    `INSERT INTO call_bookmarks (user_id, id, data) VALUES ($1, $2, $3)
     ON CONFLICT (user_id, id) DO UPDATE SET data = EXCLUDED.data`,
    [userId, id, JSON.stringify({ ...data, id })],
  );
}

export async function deleteCallBookmark(userId: string, id: string): Promise<void> {
  await pool.query(`DELETE FROM call_bookmarks WHERE user_id = $1 AND id = $2`, [userId, id]);
}
