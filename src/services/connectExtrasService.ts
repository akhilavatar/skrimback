// -----------------------------------------------------------------------------
// Connect fixes — real online status (with a privacy setting), per-person
// chat mute / pin / hide, group invite links, and Vibe stories that other
// people can actually see.
// -----------------------------------------------------------------------------
import { randomBytes } from "node:crypto";
import { pool } from "../db/pool.js";
import { getPresence } from "../redis/presence.js";
import { areBlockedEitherDirection } from "./privacyService.js";
import { blockedWith, blockedWithAny, recordGroupEvents, MAX_GROUP_MEMBERS } from "./groupsService.js";

// ---- Online status -----------------------------------------------------------

export async function getShowOnlineStatus(userId: string): Promise<boolean> {
  // SET-B13: one setting; hidden if either old column is off.
  const r = await pool.query<{ show_online_status: boolean }>(
    `SELECT (show_online_status AND show_activity_status) AS show_online_status FROM users WHERE user_id = $1`,
    [userId],
  );
  return r.rows[0]?.show_online_status ?? true;
}

export async function setShowOnlineStatus(userId: string, visible: boolean): Promise<void> {
  await pool.query(
    `INSERT INTO users (user_id, show_online_status, show_activity_status) VALUES ($1, $2, $2)
     ON CONFLICT (user_id) DO UPDATE SET show_online_status = $2, show_activity_status = $2, updated_at = now()`,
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

/** Invite link settings (CON-B103). A link is created only when an admin asks for one. */
export interface InviteLinkView { token: string | null; enabled: boolean; expiresAt: string | null; maxUses: number | null; uses: number; requireApproval: boolean; pendingRequests: number }
type InviteOutcome = { outcome: "ok"; link: InviteLinkView } | { outcome: "not_found" } | { outcome: "forbidden" };

type LinkRow = { token: string; enabled: boolean; expires_at: Date | null; max_uses: number | null; uses: number; require_approval: boolean; pending: number };

function toLinkView(row: LinkRow | undefined): InviteLinkView {
  if (!row) return { token: null, enabled: false, expiresAt: null, maxUses: null, uses: 0, requireApproval: false, pendingRequests: 0 };
  return { token: row.token, enabled: row.enabled, expiresAt: row.expires_at ? new Date(row.expires_at).toISOString() : null, maxUses: row.max_uses, uses: row.uses, requireApproval: !!row.require_approval, pendingRequests: Number(row.pending) || 0 };
}

async function readLink(conversationId: string) {
  const r = await pool.query(
    `SELECT token, enabled, expires_at, max_uses, uses, require_approval,
            (SELECT COUNT(*)::int FROM group_join_requests j WHERE j.conversation_id = l.conversation_id) AS pending
       FROM group_invite_links l WHERE conversation_id = $1`,
    [conversationId],
  );
  return r.rows[0] as LinkRow | undefined;
}

/** Reads the current link without creating one (admins only). */
export async function readInviteLink(conversationId: string, userId: string): Promise<InviteOutcome> {
  const role = await groupRole(conversationId, userId);
  if (!role) return { outcome: "not_found" };
  if (role === "member") return { outcome: "forbidden" };
  return { outcome: "ok", link: toLinkView(await readLink(conversationId)) };
}

/** Kept for the existing POST route: returns the link's token, creating (or resetting) it. */
export async function getInviteLink(conversationId: string, userId: string, reset: boolean): Promise<{ outcome: "ok"; token: string; link: InviteLinkView } | { outcome: "not_found" } | { outcome: "forbidden" }> {
  const out = await updateInviteLink(conversationId, userId, { reset, enabled: true, createIfMissing: true });
  if (out.outcome !== "ok") return out;
  return { outcome: "ok", token: out.link.token!, link: out.link };
}

/**
 * Changes the link: turn on/off, reset (new token, use count back to 0),
 * expiry in hours (null = never) and max uses (null = no limit).
 */
export async function updateInviteLink(
  conversationId: string,
  userId: string,
  patch: { enabled?: boolean; reset?: boolean; expiresInHours?: number | null; maxUses?: number | null; requireApproval?: boolean; createIfMissing?: boolean },
): Promise<InviteOutcome> {
  const role = await groupRole(conversationId, userId);
  if (!role) return { outcome: "not_found" };
  if (role === "member") return { outcome: "forbidden" };
  const existing = await readLink(conversationId);
  if (!existing) {
    if (!patch.createIfMissing && patch.enabled !== true) return { outcome: "ok", link: toLinkView(undefined) };
    await pool.query(
      `INSERT INTO group_invite_links (conversation_id, token, created_by, enabled, expires_at, max_uses, require_approval)
       VALUES ($1, $2, $3, true, CASE WHEN $4::int IS NULL THEN NULL ELSE now() + make_interval(hours => $4::int) END, $5, $6)
       ON CONFLICT (conversation_id) DO NOTHING`,
      [conversationId, newToken(), userId, patch.expiresInHours ?? null, patch.maxUses ?? null, patch.requireApproval ?? false],
    );
    return { outcome: "ok", link: toLinkView(await readLink(conversationId)) };
  }
  await pool.query(
    `UPDATE group_invite_links SET
       token = CASE WHEN $2 THEN $3 ELSE token END,
       uses = CASE WHEN $2 THEN 0 ELSE uses END,
       created_by = CASE WHEN $2 THEN $4 ELSE created_by END,
       created_at = CASE WHEN $2 THEN now() ELSE created_at END,
       enabled = COALESCE($5, enabled),
       expires_at = CASE WHEN $6 THEN (CASE WHEN $7::int IS NULL THEN NULL ELSE now() + make_interval(hours => $7::int) END) ELSE expires_at END,
       max_uses = CASE WHEN $8 THEN $9 ELSE max_uses END,
       require_approval = COALESCE($10, require_approval)
     WHERE conversation_id = $1`,
    [conversationId, patch.reset === true, newToken(), userId, patch.enabled ?? null, patch.expiresInHours !== undefined, patch.expiresInHours ?? null, patch.maxUses !== undefined, patch.maxUses ?? null, patch.requireApproval ?? null],
  );
  return { outcome: "ok", link: toLinkView(await readLink(conversationId)) };
}

export interface InvitePreview { conversationId: string; name: string; avatarUrl: string | null; description: string | null; memberCount: number; alreadyMember: boolean; requiresApproval: boolean; requested: boolean }

type InviteRow = { conversation_id: string; created_by: string; name: string | null; avatar_url: string | null; description: string | null; enabled: boolean; expires_at: Date | null; max_uses: number | null; uses: number; require_approval: boolean };

/** A link that is on, not expired and not used up. */
async function findInvite(token: string): Promise<InviteRow | undefined> {
  const r = await pool.query(
    `SELECT l.conversation_id, l.created_by, l.enabled, l.expires_at, l.max_uses, l.uses, l.require_approval, c.name, c.avatar_url, c.description FROM group_invite_links l
     JOIN conversations c ON c.conversation_id = l.conversation_id WHERE l.token = $1`,
    [token],
  );
  const row = r.rows[0] as InviteRow | undefined;
  if (!row || !row.enabled) return undefined;
  if (row.expires_at && new Date(row.expires_at).getTime() <= Date.now()) return undefined;
  if (row.max_uses !== null && row.uses >= row.max_uses) return undefined;
  return row;
}

export async function previewInvite(token: string, userId: string): Promise<InvitePreview | undefined> {
  const inv = await findInvite(token);
  if (!inv) return undefined;
  const [count, me, asked] = await Promise.all([
    pool.query<{ c: string }>(`SELECT COUNT(*) AS c FROM conversation_members WHERE conversation_id = $1`, [inv.conversation_id]),
    pool.query(`SELECT 1 FROM conversation_members WHERE conversation_id = $1 AND user_id = $2`, [inv.conversation_id, userId]),
    pool.query(`SELECT 1 FROM group_join_requests WHERE conversation_id = $1 AND user_id = $2`, [inv.conversation_id, userId]),
  ]);
  return {
    conversationId: inv.conversation_id, name: inv.name || "Group", avatarUrl: inv.avatar_url, description: inv.description ?? null,
    memberCount: Number(count.rows[0]!.c), alreadyMember: (me.rowCount ?? 0) > 0,
    requiresApproval: !!inv.require_approval, requested: (asked.rowCount ?? 0) > 0,
  };
}

export async function joinByInvite(token: string, userId: string): Promise<{ outcome: "joined" | "already" | "requested"; conversationId: string } | { outcome: "not_found" } | { outcome: "full" } | { outcome: "blocked" } | { outcome: "removed" }> {
  const inv = await findInvite(token);
  if (!inv) return { outcome: "not_found" };
  const conversationId = inv.conversation_id;
  const existing = await pool.query(`SELECT 1 FROM conversation_members WHERE conversation_id = $1 AND user_id = $2`, [conversationId, userId]);
  if ((existing.rowCount ?? 0) > 0) return { outcome: "already", conversationId };
  const banned = await pool.query(`SELECT 1 FROM group_bans WHERE conversation_id = $1 AND user_id = $2`, [conversationId, userId]);
  if ((banned.rowCount ?? 0) > 0) return { outcome: "removed" };
  const members = (await pool.query<{ user_id: string }>(`SELECT user_id FROM conversation_members WHERE conversation_id = $1`, [conversationId])).rows.map((r) => r.user_id);
  if ((await blockedWithAny(members, [userId])).size > 0 || (await blockedWith(inv.created_by, [userId])).size > 0) return { outcome: "blocked" };

  // Round 4 (CON-I32): this link needs an admin's yes. Keep the request; the
  // link's use is counted when an admin approves it.
  if (inv.require_approval) {
    if (members.length >= MAX_GROUP_MEMBERS) return { outcome: "full" };
    await pool.query(
      `INSERT INTO group_join_requests (conversation_id, user_id) VALUES ($1, $2) ON CONFLICT DO NOTHING`,
      [conversationId, userId],
    );
    return { outcome: "requested", conversationId };
  }

  // Cap and use count are checked inside one transaction with the link row locked,
  // so two people joining at once can't push the group past its limits.
  const client = await pool.connect();
  try {
    await client.query("BEGIN");
    const link = await client.query<{ enabled: boolean; expires_at: Date | null; max_uses: number | null; uses: number }>(
      `SELECT enabled, expires_at, max_uses, uses FROM group_invite_links WHERE conversation_id = $1 AND token = $2 FOR UPDATE`,
      [conversationId, token],
    );
    const l = link.rows[0];
    if (!l || !l.enabled || (l.expires_at && new Date(l.expires_at).getTime() <= Date.now()) || (l.max_uses !== null && l.uses >= l.max_uses)) {
      await client.query("ROLLBACK");
      return { outcome: "not_found" };
    }
    const count = await client.query<{ c: string }>(`SELECT COUNT(*) AS c FROM conversation_members WHERE conversation_id = $1`, [conversationId]);
    if (Number(count.rows[0]!.c) >= MAX_GROUP_MEMBERS) {
      await client.query("ROLLBACK");
      return { outcome: "full" };
    }
    const ins = await client.query(`INSERT INTO conversation_members (conversation_id, user_id, role) VALUES ($1, $2, 'member') ON CONFLICT DO NOTHING`, [conversationId, userId]);
    if ((ins.rowCount ?? 0) > 0) await client.query(`UPDATE group_invite_links SET uses = uses + 1 WHERE conversation_id = $1`, [conversationId]);
    await client.query("COMMIT");
  } catch (e) {
    await client.query("ROLLBACK").catch(() => {});
    throw e;
  } finally {
    client.release();
  }
  await recordGroupEvents(conversationId, [{ kind: "added", actor: userId, target: userId, detail: { viaLink: true } }]);
  return { outcome: "joined", conversationId };
}

// ---- Join requests (round 4, CON-I32) -------------------------------------------

export interface JoinRequestView { userId: string; displayName: string | null; username: string | null; avatarUrl: string | null; requestedAt: string }

/** People waiting for an admin to approve them (admins only). */
export async function listJoinRequests(conversationId: string, adminId: string): Promise<{ outcome: "ok"; requests: JoinRequestView[] } | { outcome: "not_found" } | { outcome: "forbidden" }> {
  const role = await groupRole(conversationId, adminId);
  if (!role) return { outcome: "not_found" };
  if (role === "member") return { outcome: "forbidden" };
  const r = await pool.query(
    `SELECT j.user_id, j.created_at, u.display_name, u.username, u.avatar_url
       FROM group_join_requests j LEFT JOIN users u ON u.user_id = j.user_id
      WHERE j.conversation_id = $1 ORDER BY j.created_at LIMIT 200`,
    [conversationId],
  );
  return {
    outcome: "ok",
    requests: r.rows.map((x: any) => ({ userId: x.user_id, displayName: x.display_name ?? null, username: x.username ?? null, avatarUrl: x.avatar_url ?? null, requestedAt: new Date(x.created_at).toISOString() })),
  };
}

/** An admin says yes (adds them) or no (drops the request). */
export async function decideJoinRequest(
  conversationId: string, adminId: string, targetId: string, approve: boolean,
): Promise<{ outcome: "approved" | "declined" } | { outcome: "not_found" } | { outcome: "forbidden" } | { outcome: "no_request" } | { outcome: "full" } | { outcome: "removed" }> {
  const role = await groupRole(conversationId, adminId);
  if (!role) return { outcome: "not_found" };
  if (role === "member") return { outcome: "forbidden" };
  if (!approve) {
    const d = await pool.query(`DELETE FROM group_join_requests WHERE conversation_id = $1 AND user_id = $2`, [conversationId, targetId]);
    return (d.rowCount ?? 0) > 0 ? { outcome: "declined" } : { outcome: "no_request" };
  }
  const banned = await pool.query(`SELECT 1 FROM group_bans WHERE conversation_id = $1 AND user_id = $2`, [conversationId, targetId]);
  if ((banned.rowCount ?? 0) > 0) {
    await pool.query(`DELETE FROM group_join_requests WHERE conversation_id = $1 AND user_id = $2`, [conversationId, targetId]);
    return { outcome: "removed" };
  }
  const client = await pool.connect();
  try {
    await client.query("BEGIN");
    const req = await client.query(`DELETE FROM group_join_requests WHERE conversation_id = $1 AND user_id = $2 RETURNING 1`, [conversationId, targetId]);
    if ((req.rowCount ?? 0) === 0) { await client.query("ROLLBACK"); return { outcome: "no_request" }; }
    await client.query(`SELECT 1 FROM conversations WHERE conversation_id = $1 FOR UPDATE`, [conversationId]);
    const count = await client.query<{ c: string }>(`SELECT COUNT(*) AS c FROM conversation_members WHERE conversation_id = $1`, [conversationId]);
    if (Number(count.rows[0]!.c) >= MAX_GROUP_MEMBERS) { await client.query("ROLLBACK"); return { outcome: "full" }; }
    const ins = await client.query(`INSERT INTO conversation_members (conversation_id, user_id, role) VALUES ($1, $2, 'member') ON CONFLICT DO NOTHING`, [conversationId, targetId]);
    if ((ins.rowCount ?? 0) > 0) await client.query(`UPDATE group_invite_links SET uses = uses + 1 WHERE conversation_id = $1`, [conversationId]);
    await client.query("COMMIT");
  } catch (e) {
    await client.query("ROLLBACK").catch(() => {});
    throw e;
  } finally {
    client.release();
  }
  await recordGroupEvents(conversationId, [{ kind: "added", actor: adminId, target: targetId, detail: { viaLink: true, approved: true } }]);
  return { outcome: "approved" };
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
