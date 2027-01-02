// -----------------------------------------------------------------------------
// Worlds fixes — the pieces the World screens needed but had no server for:
// a single-World summary (so links to private Worlds can show a "request to
// join" page instead of spinning forever), the members list, real post
// comments and likes, rules editing, reporting a World, owner-only pricing,
// "My membership" details and per-World notification settings.
// -----------------------------------------------------------------------------
import { pool } from "../db/pool.js";
import { createNotification } from "./notificationsService.js";
import { getWorld, getMember, WORLD_SUBSCRIPTION_PURCHASE_TYPE, type WorldRole, type WorldRow, type WorldOwnerPublic } from "./worldsService.js";

const MANAGER_ROLES: readonly WorldRole[] = ["owner", "admin"];
const MODERATOR_ROLES: readonly WorldRole[] = ["owner", "admin", "moderator"];

type Err = { outcome: "not_found" } | { outcome: "forbidden" };

function initials(name: string): string {
  return name.split(/\s+/).filter(Boolean).slice(0, 2).map((w) => w[0]!.toUpperCase()).join("") || "?";
}

// ---- Single World ------------------------------------------------------------

export interface WorldSummary {
  id: string;
  name: string;
  description: string | null;
  category: string | null;
  atmosphere: string | null;
  initials: string;
  cover: string | null;
  isPrivate: boolean;
  paid: boolean;
  price: number | null;
  channelMode: "open" | "announcement";
  rules: string[];
  adminRules: string[];
  members: number;
  joined: boolean;
  /** Whether the caller is the World's original creator. The owner's account id is never sent. */
  isOwner: boolean;
  owner: WorldOwnerPublic;
  createdAt: string;
  myRole: WorldRole | null;
  pending: boolean;
  /** 3D round W3: the 3D lobby's look, or null for the default plaza. */
  lobbyTheme: string | null;
  /** Sanatana Dharma round 1: 'dharma' for the official World's Yuga Yatra gate, else null. */
  experience: string | null;
}

/**
 * Anyone signed in can see a World's basic card (name, cover, member
 * count) — that's what lets a private-World link show "Request to join".
 * Posts, members etc. stay members-only. Private Worlds hide their rules
 * from non-members.
 */
export async function getWorldSummary(worldId: string, userId: string): Promise<WorldSummary | undefined> {
  const world = await getWorld(worldId);
  if (!world) return undefined;
  const [count, member, pending, owner] = await Promise.all([
    pool.query<{ c: string }>(`SELECT COUNT(*) AS c FROM world_members WHERE world_id = $1`, [worldId]),
    getMember(worldId, userId),
    pool.query(`SELECT 1 FROM world_join_requests WHERE world_id = $1 AND requester_user_id = $2 AND status = 'pending'`, [worldId, userId]),
    pool.query<{ username: string | null; display_name: string | null; avatar_url: string | null }>(
      `SELECT username, display_name, avatar_url FROM users WHERE user_id = $1`,
      [world.ownerUserId],
    ),
  ]);
  const ownerRow = owner.rows[0];
  const canSeeInside = !!member || !world.isPrivate;
  return {
    id: world.worldId,
    name: world.name,
    description: world.description,
    category: world.category,
    atmosphere: world.atmosphereId,
    initials: initials(world.name),
    cover: world.coverUrl,
    isPrivate: world.isPrivate,
    paid: world.isPaid,
    price: world.isPaid ? world.pricePaise : null,
    channelMode: world.channelMode,
    rules: canSeeInside ? world.memberRules : [],
    adminRules: member && MANAGER_ROLES.includes(member.role) ? world.adminRules : [],
    members: Number(count.rows[0]!.c),
    joined: !!member,
    isOwner: world.ownerUserId === userId,
    owner: { username: ownerRow?.username ?? null, displayName: ownerRow?.display_name ?? null, avatar: ownerRow?.avatar_url ?? null },
    createdAt: world.createdAt,
    myRole: member?.role ?? null,
    pending: (pending.rowCount ?? 0) > 0,
    lobbyTheme: world.lobbyTheme,
    experience: world.experience,
  };
}

// ---- Members -----------------------------------------------------------------

/**
 * One row of a World's member list. `userId` is only sent to the World's
 * owners and admins, who need it to change roles; everyone else gets the
 * public profile fields and `isMe` (the list used to hand every member's
 * account id to any member).
 */
export interface WorldMemberItem {
  userId?: string;
  isMe: boolean;
  role: WorldRole;
  joinedAt: string;
  username: string | null;
  displayName: string | null;
  avatar: string | null;
}

export async function listWorldMembers(worldId: string, userId: string, page: { offset?: number; limit?: number } = {}): Promise<{ outcome: "listed"; members: WorldMemberItem[]; total: number; nextOffset: number | null } | Err> {
  const world = await getWorld(worldId);
  if (!world) return { outcome: "not_found" };
  const me = await getMember(worldId, userId);
  if (!me) return { outcome: "forbidden" };
  const canManage = MANAGER_ROLES.includes(me.role);
  const limit = Math.min(Math.max(Math.floor(page.limit ?? 500), 1), 500);
  const offset = Math.max(Math.floor(page.offset ?? 0), 0);
  const result = await pool.query<{ user_id: string; role: WorldRole; joined_at: string; username: string | null; display_name: string | null; avatar_url: string | null }>(
    `SELECT wm.user_id, wm.role, wm.joined_at, u.username, u.display_name, u.avatar_url
     FROM world_members wm LEFT JOIN users u ON u.user_id = wm.user_id
     WHERE wm.world_id = $1
     ORDER BY CASE wm.role WHEN 'owner' THEN 0 WHEN 'admin' THEN 1 WHEN 'moderator' THEN 2 ELSE 3 END, wm.joined_at ASC, wm.user_id ASC
     LIMIT $2 OFFSET $3`,
    [worldId, limit, offset],
  );
  // Low round 5 (WLD-B34): the real member count, and where the next page starts.
  const totalRow = await pool.query<{ n: string }>(`SELECT count(*)::text AS n FROM world_members WHERE world_id = $1`, [worldId]);
  const total = Number(totalRow.rows[0]?.n ?? 0);
  const nextOffset = offset + result.rows.length < total ? offset + result.rows.length : null;
  return {
    outcome: "listed",
    total,
    nextOffset,
    members: result.rows.map((r) => ({
      ...(canManage ? { userId: r.user_id } : {}),
      isMe: r.user_id === userId,
      role: r.role,
      joinedAt: r.joined_at,
      username: r.username,
      displayName: r.display_name,
      avatar: r.avatar_url,
    })),
  };
}

// ---- Comments & likes --------------------------------------------------------

async function postInWorld(worldId: string, postId: string): Promise<{ author_user_id: string; scheduled_for: string | null } | undefined> {
  const r = await pool.query<{ author_user_id: string; scheduled_for: string | null }>(
    `SELECT author_user_id, scheduled_for FROM world_posts WHERE id = $1 AND world_id = $2`,
    [postId, worldId],
  );
  return r.rows[0];
}

type PostCheck = { outcome: "ok"; world: WorldRow; role: WorldRole; postAuthor: string } | Err | { outcome: "post_not_found" };

async function memberAndPost(worldId: string, postId: string, userId: string): Promise<PostCheck> {
  const world = await getWorld(worldId);
  if (!world) return { outcome: "not_found" };
  const member = await getMember(worldId, userId);
  if (!member) return { outcome: "forbidden" };
  const post = await postInWorld(worldId, postId);
  if (!post) return { outcome: "post_not_found" };
  // Fix round 2 (WLD-B02): a post scheduled for later can't be commented on
  // or liked by members who can't see it yet.
  const notLiveYet = post.scheduled_for !== null && new Date(post.scheduled_for).getTime() > Date.now();
  if (notLiveYet && post.author_user_id !== userId && !["owner", "admin", "moderator"].includes(member.role)) {
    return { outcome: "post_not_found" };
  }
  return { outcome: "ok", world, role: member.role, postAuthor: post.author_user_id };
}

/** A comment with its author's public profile. The author's account id is never sent; `isMine` marks the caller's own. */
export interface WorldCommentItem {
  id: string;
  postId: string;
  isMine: boolean;
  author: WorldOwnerPublic;
  text: string;
  createdAt: string;
}

interface CommentDbRow {
  id: string;
  post_id: string;
  author_user_id: string;
  text: string;
  created_at: string;
  username: string | null;
  display_name: string | null;
  avatar_url: string | null;
}

function mapComment(r: CommentDbRow, viewerUserId: string): WorldCommentItem {
  return {
    id: r.id,
    postId: r.post_id,
    isMine: r.author_user_id === viewerUserId,
    author: { username: r.username, displayName: r.display_name, avatar: r.avatar_url },
    text: r.text,
    createdAt: r.created_at,
  };
}

const COMMENT_SELECT = `SELECT c.id, c.post_id, c.author_user_id, c.text, c.created_at, u.username, u.display_name, u.avatar_url
  FROM world_post_comments c LEFT JOIN users u ON u.user_id = c.author_user_id`;

export async function listComments(worldId: string, postId: string, userId: string): Promise<{ outcome: "listed"; comments: WorldCommentItem[] } | Exclude<PostCheck, { outcome: "ok" }>> {
  const check = await memberAndPost(worldId, postId, userId);
  if (check.outcome !== "ok") return check;
  const r = await pool.query<CommentDbRow>(`${COMMENT_SELECT} WHERE c.post_id = $1 ORDER BY c.created_at ASC LIMIT 500`, [postId]);
  return { outcome: "listed", comments: r.rows.map((row) => mapComment(row, userId)) };
}

export async function addComment(worldId: string, postId: string, userId: string, text: string): Promise<{ outcome: "created"; comment: WorldCommentItem } | Exclude<PostCheck, { outcome: "ok" }>> {
  const check = await memberAndPost(worldId, postId, userId);
  if (check.outcome !== "ok") return check;
  const inserted = await pool.query<{ id: string }>(
    `INSERT INTO world_post_comments (world_id, post_id, author_user_id, text) VALUES ($1, $2, $3, $4) RETURNING id`,
    [worldId, postId, userId, text],
  );
  const r = await pool.query<CommentDbRow>(`${COMMENT_SELECT} WHERE c.id = $1`, [inserted.rows[0]!.id]);
  const muted = await pool.query(
    `SELECT 1 FROM world_notification_settings WHERE world_id = $1 AND user_id = $2
       AND (settings->>'enabled' = 'false' OR settings->>'comments' = 'false')`,
    [worldId, check.postAuthor],
  );
  if ((muted.rowCount ?? 0) === 0) void createNotification({
    recipientUserId: check.postAuthor,
    actorUserId: userId,
    type: "world_post_comment",
    contentType: "world_post",
    contentId: postId,
    metadata: { worldId, worldName: check.world.name, postId },
  }).catch(() => undefined);
  return { outcome: "created", comment: mapComment(r.rows[0]!, userId) };
}

export async function deleteComment(worldId: string, postId: string, commentId: string, userId: string): Promise<{ outcome: "deleted" } | Exclude<PostCheck, { outcome: "ok" }> | { outcome: "comment_not_found" }> {
  const check = await memberAndPost(worldId, postId, userId);
  if (check.outcome !== "ok") return check;
  const r = await pool.query<{ author_user_id: string }>(`SELECT author_user_id FROM world_post_comments WHERE id::text = $1 AND post_id = $2`, [commentId, postId]);
  const row = r.rows[0];
  if (!row) return { outcome: "comment_not_found" };
  if (row.author_user_id !== userId && !MODERATOR_ROLES.includes(check.role)) return { outcome: "forbidden" };
  await pool.query(`DELETE FROM world_post_comments WHERE id::text = $1`, [commentId]);
  return { outcome: "deleted" };
}

export async function setSpark(worldId: string, postId: string, userId: string, on: boolean): Promise<{ outcome: "ok"; sparkCount: number; mySparked: boolean } | Exclude<PostCheck, { outcome: "ok" }>> {
  const check = await memberAndPost(worldId, postId, userId);
  if (check.outcome !== "ok") return check;
  if (on) {
    await pool.query(`INSERT INTO world_post_sparks (post_id, user_id) VALUES ($1, $2) ON CONFLICT DO NOTHING`, [postId, userId]);
  } else {
    await pool.query(`DELETE FROM world_post_sparks WHERE post_id = $1 AND user_id = $2`, [postId, userId]);
  }
  const c = await pool.query<{ c: string }>(`SELECT COUNT(*) AS c FROM world_post_sparks WHERE post_id = $1`, [postId]);
  return { outcome: "ok", sparkCount: Number(c.rows[0]!.c), mySparked: on };
}

// ---- Rules, report, pricing ---------------------------------------------------

async function requireRole(worldId: string, userId: string, roles: readonly WorldRole[]): Promise<{ outcome: "ok"; world: WorldRow } | Err> {
  const world = await getWorld(worldId);
  if (!world) return { outcome: "not_found" };
  const member = await getMember(worldId, userId);
  if (!member || !roles.includes(member.role)) return { outcome: "forbidden" };
  return { outcome: "ok", world };
}

export async function updateRules(worldId: string, userId: string, rules?: string[], adminRules?: string[]): Promise<{ outcome: "updated"; rules: string[]; adminRules: string[] } | Err> {
  const check = await requireRole(worldId, userId, MANAGER_ROLES);
  if (check.outcome !== "ok") return check;
  const r = await pool.query<{ member_rules: string[]; admin_rules: string[] }>(
    `UPDATE worlds SET member_rules = COALESCE($2, member_rules), admin_rules = COALESCE($3, admin_rules)
     WHERE world_id = $1 RETURNING member_rules, admin_rules`,
    [worldId, rules ?? null, adminRules ?? null],
  );
  return { outcome: "updated", rules: r.rows[0]!.member_rules ?? [], adminRules: r.rows[0]!.admin_rules ?? [] };
}

export async function reportWorld(worldId: string, userId: string, reason: string, details?: string): Promise<{ outcome: "reported" } | { outcome: "not_found" } | { outcome: "already_reported" } | { outcome: "own_world" }> {
  const world = await getWorld(worldId);
  if (!world) return { outcome: "not_found" };
  // Low round 5 (WLD-B41): one report per person per World, and not your own.
  const mine = await getMember(worldId, userId);
  if (mine?.role === "owner") return { outcome: "own_world" };
  const r = await pool.query(
    `INSERT INTO world_reports (world_id, reporter_user_id, reason, details) VALUES ($1, $2, $3, $4)
     ON CONFLICT (world_id, reporter_user_id) DO NOTHING RETURNING world_id`,
    [worldId, userId, reason, details ?? null],
  );
  if (r.rowCount === 0) return { outcome: "already_reported" };
  return { outcome: "reported" };
}

export async function updatePricing(worldId: string, userId: string, isPaid: boolean, pricePaise: number | null): Promise<{ outcome: "updated"; paid: boolean; price: number | null } | Err | { outcome: "invalid" }> {
  const check = await requireRole(worldId, userId, ["owner"]);
  if (check.outcome !== "ok") return check;
  if (isPaid && (!pricePaise || pricePaise < 100)) return { outcome: "invalid" };
  const r = await pool.query<{ is_paid: boolean; price_paise: number | null }>(
    `UPDATE worlds SET is_paid = $2, price_paise = CASE WHEN $2 THEN $3::int ELSE price_paise END WHERE world_id = $1 RETURNING is_paid, price_paise`,
    [worldId, isPaid, pricePaise],
  );
  // Low round 5 (WLD-B39): no price is shown while paid access is off.
  const paid = r.rows[0]!.is_paid;
  return { outcome: "updated", paid, price: paid ? r.rows[0]!.price_paise : null };
}

// ---- My membership -----------------------------------------------------------

export interface MyWorldAccess {
  role: WorldRole;
  joinedAt: string;
  payment: { amountPaise: number; paidAt: string | null; method: string } | null;
}

export async function getMyAccess(worldId: string, userId: string): Promise<{ outcome: "found"; access: MyWorldAccess } | Err> {
  const world = await getWorld(worldId);
  if (!world) return { outcome: "not_found" };
  const member = await getMember(worldId, userId);
  if (!member) return { outcome: "forbidden" };
  const pay = await pool.query<{ amount: number; verified_at: string | null; order_id: string }>(
    `SELECT amount, verified_at, order_id FROM payment_orders
     WHERE user_id = $1 AND purchase_type = $2 AND reference_id = $3 AND status = 'paid'
     ORDER BY verified_at DESC NULLS LAST LIMIT 1`,
    [userId, WORLD_SUBSCRIPTION_PURCHASE_TYPE, worldId],
  );
  const p = pay.rows[0];
  return {
    outcome: "found",
    access: {
      role: member.role,
      joinedAt: member.joinedAt,
      payment: p ? { amountPaise: p.amount, paidAt: p.verified_at, method: p.order_id.startsWith("coins_") ? "coins" : "razorpay" } : null,
    },
  };
}

// ---- Notification settings ---------------------------------------------------

export const WORLD_NOTIFICATION_KEYS = ["enabled", "announcements", "events", "comments", "joinRequests"] as const;
export type WorldNotificationSettings = Record<(typeof WORLD_NOTIFICATION_KEYS)[number], boolean>;

const DEFAULT_SETTINGS: WorldNotificationSettings = { enabled: true, announcements: true, events: true, comments: true, joinRequests: true };

export async function getNotificationSettings(worldId: string, userId: string): Promise<{ outcome: "found"; settings: WorldNotificationSettings } | Err> {
  const world = await getWorld(worldId);
  if (!world) return { outcome: "not_found" };
  if (!(await getMember(worldId, userId))) return { outcome: "forbidden" };
  const r = await pool.query<{ settings: Partial<WorldNotificationSettings> }>(`SELECT settings FROM world_notification_settings WHERE world_id = $1 AND user_id = $2`, [worldId, userId]);
  return { outcome: "found", settings: { ...DEFAULT_SETTINGS, ...(r.rows[0]?.settings ?? {}) } };
}

export async function saveNotificationSettings(worldId: string, userId: string, patch: Partial<WorldNotificationSettings>): Promise<{ outcome: "found"; settings: WorldNotificationSettings } | Err> {
  const current = await getNotificationSettings(worldId, userId);
  if (current.outcome !== "found") return current;
  const next = { ...current.settings, ...patch };
  await pool.query(
    `INSERT INTO world_notification_settings (world_id, user_id, settings) VALUES ($1, $2, $3)
     ON CONFLICT (world_id, user_id) DO UPDATE SET settings = EXCLUDED.settings, updated_at = now()`,
    [worldId, userId, JSON.stringify(next)],
  );
  return { outcome: "found", settings: next };
}
