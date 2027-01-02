// -----------------------------------------------------------------------------
// src/services/worldsService.ts
//
// Phase 14 — Worlds v1 membership & roles backend. Real data/authorization
// logic behind src/worldsRegistry.ts's REST routes (migration
// 1732500000000_worlds-membership.cjs: worlds/world_members/
// world_join_requests). See that migration's doc comment for the schema
// design rationale.
//
// Role model (confirmed against main-app source, srkskrimv15-main-merged,
// before choosing this): only two roles are ever ASSIGNED in the current
// UI — the creator ('owner' here) and everyone else ('member'); no UI path
// mints 'moderator'. This service still implements the full
// owner/admin/moderator/member enum (this task's own requirement) so
// promote/demote is real and meaningful, not just a stub — only 'owner'
// and 'member' are ever assigned by the join/create flows below;
// 'admin'/'moderator' are only reachable via changeRole.
//
// CORRECTION (Phase 14 follow-up pass, adding GET .../:worldId/status):
// the previous version of this comment claimed `level` (useWorldMembership.ts's
// per-world role/tier string) was dead and never consumed. Re-checked by
// reading every consumer, not assumed — it is NOT dead: WorldDetailScreen.tsx
// gates its admin-only join-request panel with the literal check
// `isAdmin={level === "admin"}`, and CommunityFeed.tsx's `userRole` prop
// (fed the same `level` value) is checked against `"moderator"` too, for
// announcement-channel posting permission. `mapRoleToLevel` below is the
// real, functionally-load-bearing mapping from this table's role enum to
// that string, not decoration.
//
// `userId` throughout is the Cognito `sub`, same convention as every
// other user-keyed table in this repo (group_chat_members, room_members).
// -----------------------------------------------------------------------------

import { pool } from "../db/pool.js";
import { createNotification } from "./notificationsService.js";

const PG_UNIQUE_VIOLATION = "23505";

function isUniqueViolation(err: unknown): boolean {
  return typeof err === "object" && err !== null && "code" in err && (err as { code?: unknown }).code === PG_UNIQUE_VIOLATION;
}

export const WORLD_ROLES = ["owner", "admin", "moderator", "member"] as const;
export type WorldRole = (typeof WORLD_ROLES)[number];

const ROLES_THAT_CAN_MANAGE: readonly WorldRole[] = ["owner", "admin"];

export interface WorldRow {
  worldId: string;
  name: string;
  description: string | null;
  category: string | null;
  atmosphereId: string | null;
  coverUrl: string | null;
  isPrivate: boolean;
  isPaid: boolean;
  pricePaise: number | null;
  ownerUserId: string;
  memberRules: string[];
  adminRules: string[];
  channelMode: "open" | "announcement";
  createdAt: string;
  /** 3D round W3: the 3D lobby's look, or null for the default plaza. */
  lobbyTheme: string | null;
  /** Sanatana Dharma round 1: a built-in experience opened from the lobby ('dharma'), or null. */
  experience: string | null;
}

export interface WorldMemberRow {
  worldId: string;
  userId: string;
  role: WorldRole;
  joinedAt: string;
}

export interface WorldJoinRequestRow {
  worldId: string;
  requesterUserId: string;
  requestedAt: string;
  status: "pending" | "approved" | "denied";
}

interface WorldDbRow {
  world_id: string;
  name: string;
  description: string | null;
  category: string | null;
  atmosphere_id: string | null;
  cover_url: string | null;
  is_private: boolean;
  is_paid: boolean;
  price_paise: number | null;
  owner_user_id: string;
  member_rules: string[];
  admin_rules: string[];
  channel_mode: "open" | "announcement";
  created_at: string;
  lobby_theme?: string | null;
  experience?: string | null;
}

function mapWorld(row: WorldDbRow): WorldRow {
  return {
    worldId: row.world_id,
    name: row.name,
    description: row.description,
    category: row.category,
    atmosphereId: row.atmosphere_id,
    coverUrl: row.cover_url,
    isPrivate: row.is_private,
    isPaid: row.is_paid,
    pricePaise: row.price_paise,
    ownerUserId: row.owner_user_id,
    memberRules: row.member_rules ?? [],
    adminRules: row.admin_rules ?? [],
    channelMode: row.channel_mode,
    createdAt: row.created_at,
    lobbyTheme: row.lobby_theme ?? null,
    experience: row.experience ?? null,
  };
}

/** A World as a client sees it: never the owner's account id, only whether the caller owns it. */
export type ClientWorldRow = Omit<WorldRow, "ownerUserId"> & { isOwner: boolean };

export function toClientWorld(world: WorldRow, viewerUserId: string): ClientWorldRow {
  const { ownerUserId, ...rest } = world;
  return { ...rest, isOwner: ownerUserId === viewerUserId };
}

/** The original creator's public profile, for a World's About card. Null fields when they have no profile yet. */
export interface WorldOwnerPublic {
  username: string | null;
  displayName: string | null;
  avatar: string | null;
}

interface WorldMemberDbRow {
  world_id: string;
  user_id: string;
  role: WorldRole;
  joined_at: string;
}

function mapMember(row: WorldMemberDbRow): WorldMemberRow {
  return { worldId: row.world_id, userId: row.user_id, role: row.role, joinedAt: row.joined_at };
}

export async function getWorld(worldId: string): Promise<WorldRow | undefined> {
  const result = await pool.query<WorldDbRow>(
    `SELECT world_id, name, description, category, atmosphere_id, cover_url, is_private, is_paid,
            price_paise, owner_user_id, member_rules, admin_rules, channel_mode, created_at, lobby_theme, experience
     FROM worlds WHERE world_id = $1`,
    [worldId],
  );
  const row = result.rows[0];
  return row ? mapWorld(row) : undefined;
}

export async function getMember(worldId: string, userId: string): Promise<WorldMemberRow | undefined> {
  const result = await pool.query<WorldMemberDbRow>(
    "SELECT world_id, user_id, role, joined_at FROM world_members WHERE world_id = $1 AND user_id = $2",
    [worldId, userId],
  );
  const row = result.rows[0];
  return row ? mapMember(row) : undefined;
}

export async function listMembers(worldId: string): Promise<WorldMemberRow[]> {
  const result = await pool.query<WorldMemberDbRow>(
    "SELECT world_id, user_id, role, joined_at FROM world_members WHERE world_id = $1 ORDER BY joined_at ASC",
    [worldId],
  );
  return result.rows.map(mapMember);
}

// -----------------------------------------------------------------------------
// Communities (browse/discovery) — GET /skrimchat-world-members/communities
// -----------------------------------------------------------------------------

/** Same algorithm as main-app's own CommunityCreateFlow.tsx generateInitials — computed here so a world created without a client-side initials cache still renders a real avatar glyph (several screens read `world.initials` directly off the communities-list response). */
function computeInitials(name: string): string {
  const trimmed = name.trim();
  if (!trimmed) return "?";
  const words = trimmed.split(" ");
  if (words.length >= 2 && words[0][0] && words[1][0]) {
    return (words[0][0] + words[1][0]).toUpperCase();
  }
  return trimmed.substring(0, 2).toUpperCase();
}

export interface CommunityListItem {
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
  pending: boolean;
  myRole: string | null;
  isOwner: boolean;
  owner: WorldOwnerPublic;
  createdAt: string;
  voiceLive: boolean;
  /** 3D round W3: the 3D lobby's look, or null for the default plaza. */
  lobbyTheme: string | null;
  /** Sanatana Dharma round 1: 'dharma' for the official World's Yuga Yatra gate, else null. */
  experience: string | null;
}

interface CommunityListDbRow extends WorldDbRow {
  member_count: string;
  is_member: boolean;
  my_role: string | null;
  is_pending: boolean;
  voice_live: boolean;
  owner_username: string | null;
  owner_display_name: string | null;
  owner_avatar_url: string | null;
}

/**
 * Powers `useWorlds()`/`getCommunities()`. Field names deliberately match
 * main-app's real consumption (confirmed by reading DiscoverScreen.tsx/
 * WorldSearch.tsx/WorldsScreen.tsx/WorldDetailScreen.tsx before choosing
 * these): `paid` not `isPaid`, `atmosphere` not `atmosphereId`, `rules`
 * not `memberRules` (world.rules is the exact field WorldDetailScreen.tsx
 * reads), `cover` not `coverUrl`, `members` (a live COUNT, not a stored
 * counter this table doesn't have).
 *
 * Private-world visibility mirrors the EXACT filter main-app's own
 * localStorage fallback already applies
 * (`getCommunities`'s catch block: `.filter((c) => !c.isPrivate ||
 * joinedIds.includes(c.id))`) — a private world is only included for a
 * caller who is already a member of it; every other caller doesn't see it
 * in this browse list at all (they'd still need to know its worldId to
 * `request-join` it — the same "can't see what you're not part of"
 * posture Fix P1.1e established for ad hoc call rooms).
 *
 * `active`/`location`/`established` (present on main-app's mock sample
 * data and read defensively/optionally by a couple of screens) have no
 * corresponding column in this schema and are deliberately NOT
 * fabricated here — this task did not ask for engagement/activity
 * tracking or a location concept, and inventing fake values for them
 * would be worse than omitting them (every real consumer already guards
 * these with `w.category &&`-style optional checks, except the
 * "🔥 Active" quick filter in WorldSearch.tsx, which will simply show no
 * results for that filter against real worlds until a future phase adds
 * a real activity signal — a known, flagged gap, not a crash).
 */
export async function listCommunities(callerUserId: string): Promise<CommunityListItem[]> {
  const result = await pool.query<CommunityListDbRow>(
    `SELECT w.*,
            (SELECT COUNT(*) FROM world_members wm WHERE wm.world_id = w.world_id) AS member_count,
            EXISTS(SELECT 1 FROM world_members wm2 WHERE wm2.world_id = w.world_id AND wm2.user_id = $1) AS is_member,
            (SELECT wm4.role FROM world_members wm4 WHERE wm4.world_id = w.world_id AND wm4.user_id = $1) AS my_role,
            EXISTS(SELECT 1 FROM world_join_requests jr WHERE jr.world_id = w.world_id AND jr.requester_user_id = $1 AND jr.status = 'pending') AS is_pending,
            EXISTS(SELECT 1 FROM world_voice_sessions vs WHERE vs.world_id = w.world_id AND vs.status = 'active') AS voice_live,
            ou.username AS owner_username, ou.display_name AS owner_display_name, ou.avatar_url AS owner_avatar_url
     FROM worlds w
     LEFT JOIN users ou ON ou.user_id = w.owner_user_id
     WHERE w.is_private = false
        OR EXISTS(SELECT 1 FROM world_members wm3 WHERE wm3.world_id = w.world_id AND wm3.user_id = $1)
     ORDER BY w.created_at DESC`,
    [callerUserId],
  );
  return result.rows.map((row) => ({
    id: row.world_id,
    name: row.name,
    description: row.description,
    category: row.category,
    atmosphere: row.atmosphere_id,
    initials: computeInitials(row.name),
    cover: row.cover_url,
    isPrivate: row.is_private,
    paid: row.is_paid,
    price: row.is_paid ? row.price_paise : null,
    channelMode: row.channel_mode,
    rules: row.member_rules ?? [],
    adminRules: row.admin_rules ?? [],
    members: Number(row.member_count),
    joined: row.is_member,
    // Low round 5 (WLD-B09): each card's own status comes with the list, so
    // the app doesn't ask the server once per World.
    pending: !row.is_member && !!row.is_pending,
    myRole: row.my_role ?? null,
    isOwner: row.owner_user_id === callerUserId,
    owner: { username: row.owner_username, displayName: row.owner_display_name, avatar: row.owner_avatar_url },
    createdAt: row.created_at,
    // Improvements round 9 (WLD-I10): lets search show "Voice live" Worlds.
    voiceLive: !!row.voice_live,
    lobbyTheme: row.lobby_theme ?? null,
    experience: row.experience ?? null,
  }));
}

// -----------------------------------------------------------------------------
// Create
// -----------------------------------------------------------------------------

export interface CreateWorldInput {
  worldId: string;
  name: string;
  description?: string;
  category?: string;
  atmosphereId?: string;
  coverUrl?: string;
  isPrivate?: boolean;
  isPaid?: boolean;
  pricePaise?: number;
  memberRules?: string[];
  adminRules?: string[];
  channelMode?: "open" | "announcement";
}

export type CreateWorldOutcome = { outcome: "created"; world: WorldRow } | { outcome: "conflict" };

/**
 * Creates a world and inserts the creator's own membership row as 'owner',
 * both in one transaction — mirrors src/streamRegistry.ts's createStream
 * (creator becomes host in the same transaction as the room itself) and
 * src/services/groupChatService.ts's createGroupChat (creator becomes
 * admin). `worlds.owner_user_id` records the ORIGINAL creator and is never
 * updated afterward (same "created_by is immutable history" convention as
 * rooms.created_by/group_chats.created_by) — it is NOT the live source of
 * truth for "who currently holds owner privileges" if changeRole ever
 * promotes a co-owner or demotes this user; world_members.role is that
 * source of truth.
 */
export async function createWorld(input: CreateWorldInput, createdBy: string): Promise<CreateWorldOutcome> {
  const client = await pool.connect();
  try {
    await client.query("BEGIN");
    const worldResult = await client.query<WorldDbRow>(
      `INSERT INTO worlds (world_id, name, description, category, atmosphere_id, cover_url, is_private, is_paid,
                            price_paise, owner_user_id, member_rules, admin_rules, channel_mode)
       VALUES ($1, $2, $3, $4, $5, $6, $7, $8, $9, $10, $11, $12, $13)
       RETURNING *`,
      [
        input.worldId,
        input.name,
        input.description ?? null,
        input.category ?? null,
        input.atmosphereId ?? null,
        input.coverUrl ?? null,
        input.isPrivate ?? false,
        input.isPaid ?? false,
        input.pricePaise ?? null,
        createdBy,
        input.memberRules ?? [],
        input.adminRules ?? [],
        input.channelMode ?? "open",
      ],
    );
    await client.query(`INSERT INTO world_members (world_id, user_id, role) VALUES ($1, $2, 'owner')`, [input.worldId, createdBy]);
    await client.query("COMMIT");
    return { outcome: "created", world: mapWorld(worldResult.rows[0]) };
  } catch (err) {
    await client.query("ROLLBACK");
    if (isUniqueViolation(err)) return { outcome: "conflict" };
    throw err;
  } finally {
    client.release();
  }
}

// -----------------------------------------------------------------------------
// Payment enforcement (fix: Phase 14 payment-enforcement gap, found during
// Phase 16 voice-room scoping, 2026-07-16) — joinWorld/requestJoinWorld/
// approveJoinRequest previously granted a world_members row for ANY world
// regardless of world.isPaid; main-app's PaymentModal was a UI courtesy
// only, never enforced here. Confirmed by grep before this fix: zero
// razorpay/paymentOrder references anywhere in this file.
//
// Reuses the EXISTING Razorpay order/verify flow (paymentsService.ts's
// createOrder/verifyAndMarkPaid, migration 1732300000000) rather than
// building a second payment mechanism — this function only ever READS
// payment_orders, never mutates payment state. The convention:
// `purchase_type = 'world_subscription'` (already anticipated by
// paymentSchemas.ts's own purchaseType doc comment/example and
// paymentsRegistry.ts's KNOWN_PURCHASE_TYPES bounded-metric set, both
// pre-existing) + `reference_id = worldId` (new column, migration
// 1732700000000) + `status = 'paid'` is what "this user has paid for this
// specific paid world" means. No new world_subscriptions table — a
// generic reference_id on the existing table was chosen specifically to
// avoid a second, parallel payment-record shape.
// -----------------------------------------------------------------------------

// Exported so creatorAnalyticsService.ts's GET /creator/earnings can
// aggregate world-subscription revenue ACROSS all worlds a caller owns
// without duplicating this literal string — the single-world
// getWorldEarnings below can't be reused directly for that (it takes one
// worldId and re-checks requireManager, whereas the cross-world aggregate
// already filters by owner_user_id at the SQL level).
export const WORLD_SUBSCRIPTION_PURCHASE_TYPE = "world_subscription";

async function hasValidWorldPayment(worldId: string, userId: string): Promise<boolean> {
  const result = await pool.query(
    `SELECT 1 FROM payment_orders
     WHERE user_id = $1 AND purchase_type = $2 AND reference_id = $3 AND status = 'paid'
     LIMIT 1`,
    [userId, WORLD_SUBSCRIPTION_PURCHASE_TYPE, worldId],
  );
  return (result.rowCount ?? 0) > 0;
}

// -----------------------------------------------------------------------------
// Join / leave
// -----------------------------------------------------------------------------

export type JoinWorldOutcome =
  | { outcome: "joined"; isRejoin: boolean; member: WorldMemberRow }
  | { outcome: "requires_request" }
  | { outcome: "payment_required" }
  | { outcome: "not_found" };

async function insertDirectMember(worldId: string, userId: string): Promise<WorldMemberRow> {
  const result = await pool.query<WorldMemberDbRow>(
    // Idempotent: two joins racing (e.g. a double-tapped "Pay with coins")
    // used to make the second one fail with a duplicate-key 500 even though
    // the person had paid and joined. The no-op update returns the existing row.
    `INSERT INTO world_members (world_id, user_id, role) VALUES ($1, $2, 'member')
     ON CONFLICT (world_id, user_id) DO UPDATE SET world_id = EXCLUDED.world_id
     RETURNING *`,
    [worldId, userId],
  );
  return mapMember(result.rows[0]);
}

async function upsertPendingJoinRequest(worldId: string, userId: string): Promise<WorldJoinRequestRow> {
  const result = await pool.query<{ world_id: string; requester_user_id: string; requested_at: string; status: "pending" }>(
    `INSERT INTO world_join_requests (world_id, requester_user_id, status)
     VALUES ($1, $2, 'pending')
     ON CONFLICT (world_id, requester_user_id) DO UPDATE SET status = 'pending', requested_at = now()
     RETURNING world_id, requester_user_id, requested_at, status`,
    [worldId, userId],
  );
  const row = result.rows[0];
  return { worldId: row.world_id, requesterUserId: row.requester_user_id, requestedAt: row.requested_at, status: row.status };
}

/**
 * CORRECTED (Phase 14 follow-up pass): the previous version of this
 * function branched internally on `world.isPrivate` and created a
 * `world_join_requests` row itself for a private world. Re-confirmed
 * against main-app source before changing this — `WorldDetailScreen.tsx`/
 * `WorldsScreen.tsx` both branch on `world.isPrivate` BEFORE ever calling
 * this endpoint: an open world calls `join()` -> `POST .../join`; a
 * private world calls `requestJoin()` -> `POST .../request-join` instead
 * (`requestJoinWorld`, below) — `join` is never actually invoked against a
 * private world by real client code. This function now enforces that
 * boundary server-side too (fail toward the dedicated endpoint rather than
 * silently doing its job): a private world with no existing membership
 * returns `"requires_request"` (mapped to a 409 by worldsRegistry.ts,
 * telling the caller to use `request-join` instead) rather than creating a
 * pending request itself. Already-a-member rejoin is UNCHANGED — still
 * always a safe, idempotent no-op regardless of privacy (same "ensureRoomMembership"-
 * style rejoin convention this repo already established), since a
 * previously-approved member simply reconnecting should never be routed
 * through the request flow.
 *
 * Fix (payment-enforcement gap): for an open, PAID world with no existing
 * membership, this now requires a valid `payment_orders` row (see
 * hasValidWorldPayment above) before granting membership — checked AFTER
 * the rejoin/privacy checks above (a rejoin never re-checks payment any
 * more than it re-checks privacy; a private world's payment gate lives at
 * approval time instead, see approveJoinRequest below).
 */
export async function joinWorld(worldId: string, userId: string): Promise<JoinWorldOutcome> {
  const world = await getWorld(worldId);
  if (!world) return { outcome: "not_found" };

  const existingMember = await getMember(worldId, userId);
  if (existingMember) {
    return { outcome: "joined", isRejoin: true, member: existingMember };
  }

  if (world.isPrivate) {
    return { outcome: "requires_request" };
  }

  if (world.isPaid && !(await hasValidWorldPayment(worldId, userId))) {
    return { outcome: "payment_required" };
  }

  const member = await insertDirectMember(worldId, userId);
  return { outcome: "joined", isRejoin: false, member };
}

export type RequestJoinWorldOutcome =
  | { outcome: "joined"; isRejoin: boolean; member: WorldMemberRow }
  | { outcome: "pending"; request: WorldJoinRequestRow }
  | { outcome: "payment_required" }
  | { outcome: "recently_denied"; retryAfter: string }
  | { outcome: "not_found" };

/** Medium round 7 (WLD-B20): after a request is declined, the person can ask again after this long. */
export const JOIN_REQUEST_COOLDOWN_DAYS = 7;

/**
 * New (Phase 14 follow-up pass) — the real endpoint main-app's
 * `requestJoinPrivateWorld` actually calls for private worlds (confirmed
 * against source, see `joinWorld`'s doc comment above for the full
 * before/after). Idempotent, same "a rejoin/re-request is always a safe
 * no-op" convention as `joinWorld` used to embody on its own:
 *  - Already a member (any role) -> immediate success, no new request
 *    created — matters for a previously-approved member whose client
 *    re-sends a request-join it doesn't need.
 *  - Not a member, world is NOT private -> same direct-membership path as
 *    joinWorld (defensive: a client that calls request-join against an
 *    open world — main-app's real UI never does, per the confirmed
 *    isPrivate branch, but a "join request" isn't a meaningful concept
 *    for an open world either way) -> grants membership immediately
 *    rather than creating a request nobody will ever see an approve/deny
 *    UI for. Fix (payment-enforcement gap): this branch is the exact same
 *    "grant membership to a non-member of an open world" moment as
 *    joinWorld's own open-world path, so it gets the identical payment
 *    gate — this was the "not already covered" half of that gap for a
 *    world reachable via request-join.
 *  - Not a member, world IS private -> upserts a `world_join_requests`
 *    row to 'pending' (re-request after an earlier denial correctly
 *    resets status back to 'pending'). Deliberately NOT payment-gated
 *    here: for a private+paid world, REQUESTING to join never grants
 *    membership by itself (an owner/admin still has to approve it), so
 *    gating the request itself would block someone from even asking
 *    before an admin has decided whether to admit them. The payment gate
 *    for a private+paid world lives at the point membership is actually
 *    created — approveJoinRequest below — not here. (Confirmed against
 *    main-app source, not assumed: WorldDetailScreen.tsx's handleJoinClick
 *    calls requestJoin() for ANY private world, paid or not, without ever
 *    showing PaymentModal — main-app currently has no UI path to pay
 *    before requesting a private world at all. Enforcing payment here
 *    would make every private+paid request-join fail with no way for the
 *    current client to resolve it. Enforcing it at approval time instead
 *    means the request can still be made and reviewed; only the actual
 *    admission is blocked until payment exists — flagged plainly, not
 *    silently decided, since a full fix eventually needs a main-app UI
 *    change to let a user pay for a private+paid world at all.)
 */
export async function requestJoinWorld(worldId: string, userId: string): Promise<RequestJoinWorldOutcome> {
  const world = await getWorld(worldId);
  if (!world) return { outcome: "not_found" };

  const existingMember = await getMember(worldId, userId);
  if (existingMember) {
    return { outcome: "joined", isRejoin: true, member: existingMember };
  }

  if (!world.isPrivate) {
    if (world.isPaid && !(await hasValidWorldPayment(worldId, userId))) {
      return { outcome: "payment_required" };
    }
    const member = await insertDirectMember(worldId, userId);
    return { outcome: "joined", isRejoin: false, member };
  }

  // Medium round 7 (WLD-B20): asking again while a request is waiting
  // doesn't notify the managers again, and a declined person waits a week.
  const prior = await pool.query<{ status: string; requested_at: string }>(
    `SELECT status, requested_at FROM world_join_requests WHERE world_id = $1 AND requester_user_id = $2`,
    [worldId, userId],
  );
  const before = prior.rows[0];
  if (before?.status === "denied") {
    const retryAt = new Date(new Date(before.requested_at).getTime() + JOIN_REQUEST_COOLDOWN_DAYS * 86_400_000);
    if (retryAt.getTime() > Date.now()) return { outcome: "recently_denied", retryAfter: retryAt.toISOString() };
  }
  if (before?.status === "pending") {
    return {
      outcome: "pending",
      request: { worldId, requesterUserId: userId, requestedAt: before.requested_at, status: "pending" },
    };
  }

  const request = await upsertPendingJoinRequest(worldId, userId);
  // Tell the owner and admins someone is waiting (they had no way to know).
  void notifyManagersOfJoinRequest(world, userId);
  return { outcome: "pending", request };
}

async function notifyManagersOfJoinRequest(world: WorldRow, requesterUserId: string): Promise<void> {
  try {
    const managers = await pool.query<{ user_id: string }>(
      `SELECT user_id FROM world_members WHERE world_id = $1 AND role IN ('owner','admin')`,
      [world.worldId],
    );
    const muted = await pool.query<{ user_id: string }>(
      `SELECT user_id FROM world_notification_settings
       WHERE world_id = $1 AND (settings->>'enabled' = 'false' OR settings->>'joinRequests' = 'false')`,
      [world.worldId],
    );
    const mutedIds = new Set(muted.rows.map((r) => r.user_id));
    await Promise.all(
      managers.rows
        .filter((m) => !mutedIds.has(m.user_id))
        .map((m) =>
          createNotification({
            recipientUserId: m.user_id,
            actorUserId: requesterUserId,
            type: "world_join_request",
            contentType: "world",
            contentId: world.worldId,
            metadata: { worldId: world.worldId, worldName: world.name },
          }).catch(() => undefined),
        ),
    );
  } catch {
    // Best effort — the request itself is already saved.
  }
}

export type CancelJoinRequestOutcome = { outcome: "cancelled" } | { outcome: "not_found" };

/** New (Phase 14 follow-up pass) — withdraws the CALLER's own pending request. Only a 'pending' row is ever deleted — an already-approved request has become real membership (use leave instead) and an already-denied one is already terminal, so cancelling either doesn't apply. */
export async function cancelJoinRequest(worldId: string, userId: string): Promise<CancelJoinRequestOutcome> {
  const result = await pool.query(
    `DELETE FROM world_join_requests WHERE world_id = $1 AND requester_user_id = $2 AND status = 'pending' RETURNING world_id`,
    [worldId, userId],
  );
  return result.rowCount && result.rowCount > 0 ? { outcome: "cancelled" } : { outcome: "not_found" };
}

/**
 * Returns true if removing/demoting `userId` (whose current role is
 * `currentRole`) out of the 'owner' role would leave `worldId` with zero
 * owners while other members remain — the exact "last admin" shape this
 * repo already established in src/services/groupChatService.ts's
 * removeMember, applied here to 'owner' instead of 'admin'. The world's
 * very LAST member overall (owner or not) is always allowed through — that
 * just empties the world, same as an ended stream or an emptied group
 * chat, and needs no special-casing here.
 */
async function wouldOrphanWorld(worldId: string, userId: string, currentRole: WorldRole): Promise<boolean> {
  if (currentRole !== "owner") return false;
  const counts = await pool.query<{ owner_count: string; total_count: string }>(
    `SELECT COUNT(*) FILTER (WHERE role = 'owner') AS owner_count, COUNT(*) AS total_count
     FROM world_members WHERE world_id = $1`,
    [worldId],
  );
  const ownerCount = Number(counts.rows[0].owner_count);
  const totalCount = Number(counts.rows[0].total_count);
  return ownerCount <= 1 && totalCount > 1 && (await getMember(worldId, userId))?.role === "owner";
}

export type LeaveWorldOutcome = { outcome: "left" } | { outcome: "not_found" } | { outcome: "last_owner" };

/** Self-removal only (the caller always leaves themselves — see worldsRegistry.ts). Guarded by wouldOrphanWorld above: the sole owner cannot leave while other members remain, without first transferring/promoting a co-owner via changeRole. */
export async function leaveWorld(worldId: string, userId: string): Promise<LeaveWorldOutcome> {
  const member = await getMember(worldId, userId);
  if (!member) return { outcome: "not_found" };

  if (await wouldOrphanWorld(worldId, userId, member.role)) {
    return { outcome: "last_owner" };
  }

  await pool.query("DELETE FROM world_members WHERE world_id = $1 AND user_id = $2", [worldId, userId]);
  return { outcome: "left" };
}

// -----------------------------------------------------------------------------
// Approve / deny (private-world join requests)
// -----------------------------------------------------------------------------

export type ApproveJoinRequestOutcome =
  | { outcome: "approved"; member: WorldMemberRow }
  | { outcome: "not_found" }
  | { outcome: "forbidden" }
  | { outcome: "payment_required" };

async function requireManager(worldId: string, requesterId: string): Promise<WorldMemberRow | undefined> {
  const requester = await getMember(worldId, requesterId);
  if (!requester || !ROLES_THAT_CAN_MANAGE.includes(requester.role)) return undefined;
  return requester;
}

/**
 * Phase 16 (worlds voice rooms) — exported so authorizationService.ts can
 * reuse the SAME owner/admin definition this file already uses internally
 * (`requireManager`/`ROLES_THAT_CAN_MANAGE`), rather than re-deriving what
 * "world manager" means a second time. Backs decision #1 from the Phase 16
 * scoping report: a world's owner/admin may moderate ANY voice session in
 * their world, even one they didn't start and aren't the current host of.
 */
export async function isWorldManager(worldId: string, userId: string): Promise<boolean> {
  const member = await getMember(worldId, userId);
  return member !== undefined && ROLES_THAT_CAN_MANAGE.includes(member.role);
}

/**
 * owner/admin only. Idempotent: approving an already-approved request just
 * re-confirms membership rather than erroring.
 *
 * Fix (payment-enforcement gap): this is the actual membership-granting
 * moment for a PRIVATE world (see requestJoinWorld's doc comment above for
 * why the payment gate lives here, not at request-join, for the
 * private+paid case) — if `world.isPaid` and the target has no valid
 * `payment_orders` row, the approval is rejected `payment_required` and
 * the request is left exactly as it was (still 'pending', via ROLLBACK —
 * the UPDATE to 'approved' below is rolled back along with everything
 * else), so the owner/admin can retry the same approval once the target
 * has paid, without needing to re-request.
 *
 * Phase 0a: this is the one existing flow in this repo where one user's
 * action clearly produces a notification for a different, specific user
 * — chosen as notificationsService.ts's first real caller (a smoke test
 * for that whole new pipeline) rather than any other approve/deny-style
 * action in this file. The notification write happens AFTER COMMIT (via
 * the plain `pool`, not the `client` this function's own transaction
 * uses) — it's a genuinely separate concern from the membership grant
 * itself, not something that should roll back the approval if it fails.
 */
export async function approveJoinRequest(worldId: string, requesterId: string, targetUserId: string): Promise<ApproveJoinRequestOutcome> {
  const world = await getWorld(worldId);
  if (!world) return { outcome: "not_found" };
  if (!(await requireManager(worldId, requesterId))) return { outcome: "forbidden" };

  const client = await pool.connect();
  try {
    await client.query("BEGIN");
    const reqResult = await client.query(
      `UPDATE world_join_requests SET status = 'approved' WHERE world_id = $1 AND requester_user_id = $2 AND status = 'pending' RETURNING world_id`,
      [worldId, targetUserId],
    );
    if (reqResult.rowCount === 0) {
      await client.query("ROLLBACK");
      return { outcome: "not_found" };
    }

    if (world.isPaid && !(await hasValidWorldPayment(worldId, targetUserId))) {
      await client.query("ROLLBACK");
      return { outcome: "payment_required" };
    }

    const memberResult = await client.query<WorldMemberDbRow>(
      `INSERT INTO world_members (world_id, user_id, role) VALUES ($1, $2, 'member')
       ON CONFLICT (world_id, user_id) DO UPDATE SET role = world_members.role
       RETURNING *`,
      [worldId, targetUserId],
    );
    await client.query("COMMIT");
    await createNotification({
      recipientUserId: targetUserId,
      actorUserId: requesterId,
      type: "world_join_approved",
      contentType: "world",
      contentId: worldId,
      metadata: { worldId, worldName: world.name },
    });
    return { outcome: "approved", member: mapMember(memberResult.rows[0]) };
  } catch (err) {
    await client.query("ROLLBACK");
    throw err;
  } finally {
    client.release();
  }
}

export type DenyJoinRequestOutcome = { outcome: "denied" } | { outcome: "not_found" } | { outcome: "forbidden" };

/** owner/admin only. Does NOT create a world_members row — a denied requester stays a non-member. */
export async function denyJoinRequest(worldId: string, requesterId: string, targetUserId: string): Promise<DenyJoinRequestOutcome> {
  const world = await getWorld(worldId);
  if (!world) return { outcome: "not_found" };
  if (!(await requireManager(worldId, requesterId))) return { outcome: "forbidden" };

  const result = await pool.query(
    // Medium round 7 (WLD-B20): only a waiting request can be declined; the
    // time is kept so the person can ask again after a week.
    `UPDATE world_join_requests SET status = 'denied', requested_at = now()
      WHERE world_id = $1 AND requester_user_id = $2 AND status = 'pending' RETURNING world_id`,
    [worldId, targetUserId],
  );
  if (result.rowCount === 0) return { outcome: "not_found" };
  // Low round 5 (WLD-B07): tell the person, the same way approval does.
  // Best-effort: a failed notification doesn't undo the decision.
  await createNotification({
    recipientUserId: targetUserId,
    actorUserId: requesterId,
    type: "world_join_denied",
    contentType: "world",
    contentId: worldId,
    metadata: { worldId, worldName: world.name },
  }).catch(() => undefined);
  return { outcome: "denied" };
}

// -----------------------------------------------------------------------------
// Pending requests list — GET /skrimchat-world-members/:worldId/pending
// -----------------------------------------------------------------------------

export interface PendingRequestItem {
  id: string;
  name: string;
  requestedAt: number;
}

export type ListPendingRequestsOutcome = { outcome: "listed"; requests: PendingRequestItem[] } | { outcome: "not_found" } | { outcome: "forbidden" };

/**
 * owner/admin only — same `requireManager` gate as approve/deny (this is
 * the read side of that same admin-only surface). Field names/shapes
 * match main-app's real `PendingRequest` type
 * (`useWorldMembership.ts`: `{id, name, requestedAt: number}`) exactly —
 * `requestedAt` is converted to epoch milliseconds here specifically
 * because that type is `number`, not an ISO string, unlike every
 * timestamp elsewhere in this service.
 *
 * `name` is the requester's own userId (Cognito sub), not a real display
 * name — this server has no display-name store anywhere (same
 * "display name/avatar are NOT denormalized" precedent as
 * src/groupChatRegistry.ts's roster and GET /users/resolve). This is not
 * just a documentation choice: `WorldDetailScreen.tsx` calls
 * `req.name.slice(0, 1)` directly on this field with no null-guard — an
 * absent/undefined `name` would THROW client-side, so returning a
 * non-null placeholder here is a correctness requirement, not
 * decoration.
 */
export async function listPendingRequests(worldId: string, requesterId: string): Promise<ListPendingRequestsOutcome> {
  const world = await getWorld(worldId);
  if (!world) return { outcome: "not_found" };
  if (!(await requireManager(worldId, requesterId))) return { outcome: "forbidden" };

  const result = await pool.query<{ requester_user_id: string; requested_at: string }>(
    `SELECT requester_user_id, requested_at FROM world_join_requests WHERE world_id = $1 AND status = 'pending' ORDER BY requested_at ASC`,
    [worldId],
  );
  return {
    outcome: "listed",
    requests: result.rows.map((row) => ({
      id: row.requester_user_id,
      name: row.requester_user_id,
      requestedAt: new Date(row.requested_at).getTime(),
    })),
  };
}

// -----------------------------------------------------------------------------
// Branding
// -----------------------------------------------------------------------------

export interface UpdateBrandingInput {
  atmosphereId?: string;
  coverUrl?: string;
  /** 3D round W3. */
  lobbyTheme?: string;
}

export type UpdateBrandingOutcome = { outcome: "updated"; world: WorldRow } | { outcome: "not_found" } | { outcome: "forbidden" };

/** owner/admin only. At least one of atmosphereId/coverUrl must be present — enforced at the validator layer (worldsSchemas.ts), not re-checked here. */
export async function updateBranding(worldId: string, requesterId: string, input: UpdateBrandingInput): Promise<UpdateBrandingOutcome> {
  const world = await getWorld(worldId);
  if (!world) return { outcome: "not_found" };
  if (!(await requireManager(worldId, requesterId))) return { outcome: "forbidden" };

  const result = await pool.query<WorldDbRow>(
    `UPDATE worlds
     SET atmosphere_id = COALESCE($2, atmosphere_id),
         cover_url = COALESCE($3, cover_url),
         lobby_theme = COALESCE($4, lobby_theme)
     WHERE world_id = $1
     RETURNING *`,
    [worldId, input.atmosphereId ?? null, input.coverUrl ?? null, input.lobbyTheme ?? null],
  );
  return { outcome: "updated", world: mapWorld(result.rows[0]) };
}

// -----------------------------------------------------------------------------
// Delete
// -----------------------------------------------------------------------------

export type DeleteWorldOutcome = { outcome: "deleted" } | { outcome: "not_found" } | { outcome: "forbidden" };

/** owner only (not admin — deleting the whole world is more destructive than the owner/admin-shared management actions above). Cascades to world_members/world_join_requests via the migration's ON DELETE CASCADE foreign keys — no manual cleanup needed here. */
export async function deleteWorld(worldId: string, requesterId: string): Promise<DeleteWorldOutcome> {
  const world = await getWorld(worldId);
  if (!world) return { outcome: "not_found" };
  const requester = await getMember(worldId, requesterId);
  if (!requester || requester.role !== "owner") return { outcome: "forbidden" };
  // Sanatana Dharma round 1: a World with a built-in experience (the official
  // Sanatana Dharma World) is never deleted from the app.
  if (world.experience) return { outcome: "forbidden" };

  await pool.query("DELETE FROM worlds WHERE world_id = $1", [worldId]);
  return { outcome: "deleted" };
}

// -----------------------------------------------------------------------------
// Promote / demote (changeRole) — new, not in the original 6-endpoint list,
// but required to make the 4-value role enum meaningful (this task's own
// framing). Not yet consumed by main-app (confirmed by grep — no
// promote/demote call exists anywhere in useWorldMembership.ts or any
// screen), same "signaling-side built, main-app adoption is separate"
// pattern already established for group chat's inviteIds/role fields.
// -----------------------------------------------------------------------------

export type ChangeRoleOutcome =
  | { outcome: "changed"; member: WorldMemberRow }
  | { outcome: "not_found" }
  | { outcome: "forbidden" }
  | { outcome: "last_owner" };

/**
 * owner/admin only, with one extra restriction on top of that shared gate:
 * only an existing 'owner' may GRANT the 'owner' role to someone else
 * (minting a co-owner) — a plain 'admin' can freely set a target's role to
 * 'admin'/'moderator'/'member', but cannot unilaterally hand out ownership
 * itself. This wasn't explicitly specified by this task, but follows
 * directly from "owner/admin only" plus this repo's existing carefulness
 * about privilege escalation (see the ad hoc call-room host-assignment
 * fix's race-safe single-host claim) — an admin minting arbitrary new
 * owners would make "owner/admin only" a much weaker gate than it reads.
 *
 * `last_owner`: demoting (or, symmetrically, removing via this same path —
 * there is no separate "remove" in the promote/demote endpoint, a caller
 * removes someone via DELETE .../:worldId which is self-removal-only, see
 * leaveWorld) the sole remaining owner away from 'owner' while other
 * members are present is rejected, mirroring leaveWorld's own
 * wouldOrphanWorld guard exactly — same helper, reused here.
 */
export async function changeRole(worldId: string, requesterId: string, targetUserId: string, newRole: WorldRole): Promise<ChangeRoleOutcome> {
  const world = await getWorld(worldId);
  if (!world) return { outcome: "not_found" };

  const requester = await requireManager(worldId, requesterId);
  if (!requester) return { outcome: "forbidden" };
  if (newRole === "owner" && requester.role !== "owner") return { outcome: "forbidden" };

  const target = await getMember(worldId, targetUserId);
  if (!target) return { outcome: "not_found" };

  // Fix round 2 (WLD-B24): an admin can't change the role of an Owner or of
  // another admin. Only an Owner can. (An admin may still step themselves
  // down.) Before this, an admin could demote the Owner to a plain member
  // and the server only stopped it when that Owner was the very last one.
  if (requester.role !== "owner") {
    if (target.role === "owner") return { outcome: "forbidden" };
    if (target.role === "admin" && targetUserId !== requesterId) return { outcome: "forbidden" };
  }

  if (newRole !== "owner" && (await wouldOrphanWorld(worldId, targetUserId, target.role))) {
    return { outcome: "last_owner" };
  }

  const result = await pool.query<WorldMemberDbRow>(
    `UPDATE world_members SET role = $3 WHERE world_id = $1 AND user_id = $2 RETURNING *`,
    [worldId, targetUserId, newRole],
  );
  return { outcome: "changed", member: mapMember(result.rows[0]) };
}

// -----------------------------------------------------------------------------
// Membership status — GET /skrimchat-world-members/:worldId/status
// -----------------------------------------------------------------------------

export type WorldMembershipLevel = "admin" | "moderator" | "member" | "explorer";

/**
 * Maps this table's real role enum to the string main-app's UI actually
 * gates on. NOT decoration — confirmed by reading every consumer, not
 * assumed: `WorldDetailScreen.tsx` computes `isAdmin={level === "admin"}`
 * directly off this value, and `CommunityFeed.tsx`'s `userRole` prop (fed
 * the same value) is separately checked against `"moderator"` for
 * announcement-channel posting permission. 'owner' maps to `"admin"`
 * (main-app's UI has no separate "owner" tier — an owner should have at
 * least every capability an admin has), and a non-member (including a
 * pending requester, who holds no role yet) maps to `"explorer"`, the
 * exact default `useWorldMembership.ts`'s own `res.level || 'explorer'`
 * fallback already assumes.
 */
function mapRoleToLevel(role: WorldRole | undefined): WorldMembershipLevel {
  if (role === "owner" || role === "admin") return "admin";
  if (role === "moderator") return "moderator";
  if (role === "member") return "member";
  return "explorer";
}

export interface MembershipStatus {
  joined: boolean;
  pending: boolean;
  level: WorldMembershipLevel;
  role: WorldRole | null;
  daysActive: number;
}

export type GetMembershipStatusOutcome = { outcome: "found"; status: MembershipStatus } | { outcome: "not_found" };

/**
 * Powers `useWorldMembership(worldId)`'s `fetchStatus`. Field names match
 * that hook's real read shape exactly (`res.joined`, `res.pending`,
 * `res.level`, `res.daysActive`) — `role` is this task's own addition
 * (the real, precise enum alongside the coarser `level` main-app already
 * expects), included for forward-compatibility without breaking anything
 * main-app currently reads.
 */
/**
 * Medium round 7 (WLD-B18): a private World's price and coin payment are only
 * for members and people with a waiting join request.
 */
export async function canSeePrivateWorld(worldId: string, userId: string): Promise<boolean> {
  const r = await pool.query(
    `SELECT 1 FROM world_members WHERE world_id = $1 AND user_id = $2
     UNION ALL
     SELECT 1 FROM world_join_requests WHERE world_id = $1 AND requester_user_id = $2 AND status = 'pending'
     LIMIT 1`,
    [worldId, userId],
  );
  return (r.rowCount ?? 0) > 0;
}

export async function getMembershipStatus(worldId: string, userId: string): Promise<GetMembershipStatusOutcome> {
  const world = await getWorld(worldId);
  if (!world) return { outcome: "not_found" };

  const member = await getMember(worldId, userId);
  if (member) {
    const daysActive = Math.max(0, Math.floor((Date.now() - new Date(member.joinedAt).getTime()) / (24 * 60 * 60 * 1000)));
    return {
      outcome: "found",
      status: { joined: true, pending: false, level: mapRoleToLevel(member.role), role: member.role, daysActive },
    };
  }

  const pendingResult = await pool.query(
    `SELECT 1 FROM world_join_requests WHERE world_id = $1 AND requester_user_id = $2 AND status = 'pending'`,
    [worldId, userId],
  );
  const isPending = (pendingResult.rowCount ?? 0) > 0;

  return {
    outcome: "found",
    status: { joined: false, pending: isPending, level: "explorer", role: null, daysActive: 0 },
  };
}

// -----------------------------------------------------------------------------
// Monetization Pass A (Phase 17b) — GET /worlds/:worldId/earnings and
// disable-paid-access. Both build directly on the payment-enforcement-gap
// fix above (hasValidWorldPayment, WORLD_SUBSCRIPTION_PURCHASE_TYPE,
// payment_orders.reference_id) — no new payment mechanism, no new table.
// This is a one-time-unlock model, not a subscription: payment_orders has
// no valid-until/expiry column and world_members has no expiry column
// either, so there is no "period ends" concept to build against — recurring
// billing is a separate, larger future pass (Pass B), out of scope here.
//
// Confirmed against main-app source before choosing the earnings response
// shape (CreatorEarningsScreen.tsx, srkskrimv15-main-merged): unlike Phase
// 14's useWorldMembership.ts, this screen's `apiClient.get('/world/:worldId/earnings')`
// result is NEVER actually read — it's only used to toggle an
// "unavailable" banner on success/failure; every number the screen
// renders (paidMembers, newThisMonth, cancelledThisMonth, trialMembers,
// payout.nextDate/amount, the revenue chart) comes from a hardcoded
// EARNINGS_DATA constant regardless of what this endpoint returns. So
// there is no existing wire contract to match byte-for-byte here (same
// situation Phase 15 was in for CommunityFeed.tsx) — the field names below
// are a clean, real design, not a verified-against-a-real-call fact. Per
// this task's explicit instruction, fields with no real backing anywhere
// in this schema (trial members, cancelled-this-month, next payout
// date/amount) are omitted entirely rather than fabricated.
// -----------------------------------------------------------------------------

export interface WorldEarningsPaidMember {
  userId: string;
  paidSince: string;
}

export interface WorldEarnings {
  worldId: string;
  totalPaidMembers: number;
  grossRevenuePaise: number;
  /**
   * Medium round 7 (WLD-B40): entries paid with SkrimCoins are counted
   * here, not in grossRevenuePaise, because no rupees reached the World
   * for them (the coins were bought earlier, from the app).
   */
  coinEntries: number;
  members: WorldEarningsPaidMember[];
}

export type GetWorldEarningsOutcome = { outcome: "found"; earnings: WorldEarnings } | { outcome: "not_found" } | { outcome: "forbidden" };

/**
 * owner/admin only (`requireManager` — same gate as branding/approve/
 * deny/pending). Every number here is derived live from payment_orders/
 * world_members, never fabricated or cached:
 *  - `members`/`totalPaidMembers`: real world_members rows for this world
 *    that ALSO have a valid (status='paid') payment_orders row for it —
 *    i.e. hasValidWorldPayment's own condition, computed set-wise here via
 *    a LATERAL join rather than N+1-calling that function once per member.
 *    `paidSince` is that member's earliest paid order's `verified_at` — the
 *    real timestamp Razorpay verification stamped
 *    (paymentsService.ts's verifyAndMarkPaid sets status='paid' and
 *    verified_at=now() together, in the same UPDATE, so a 'paid' row
 *    always has a real verified_at — never fabricated or estimated).
 *  - `grossRevenuePaise`: sum of payment_orders.amount for this world's
 *    reference_id + purchase_type='world_subscription' + status='paid' —
 *    ALL such orders, independent of current world_members membership (a
 *    member who paid and later left the world still contributed real
 *    revenue) and independent of worlds.is_paid's CURRENT value —
 *    disabling paid access (disablePaidAccess, below) never erases
 *    payment history, so historical earnings stay visible to the
 *    owner/admin afterward.
 *
 * Does NOT return trial members, new/cancelled-this-month counts, or a
 * payout date/amount — none of those concepts exist anywhere in this
 * schema (no trial period, no subscription lifecycle, no payout
 * processing), and this task's own instruction was to omit rather than
 * fabricate them.
 */
export async function getWorldEarnings(worldId: string, requesterId: string): Promise<GetWorldEarningsOutcome> {
  const world = await getWorld(worldId);
  if (!world) return { outcome: "not_found" };
  if (!(await requireManager(worldId, requesterId))) return { outcome: "forbidden" };

  const membersResult = await pool.query<{ user_id: string; paid_since: string }>(
    `SELECT wm.user_id, po.verified_at AS paid_since
     FROM world_members wm
     JOIN LATERAL (
       SELECT verified_at FROM payment_orders p
       WHERE p.user_id = wm.user_id AND p.purchase_type = $2 AND p.reference_id = wm.world_id AND p.status = 'paid'
       ORDER BY p.verified_at ASC NULLS LAST
       LIMIT 1
     ) po ON true
     WHERE wm.world_id = $1
     ORDER BY po.verified_at ASC`,
    [worldId, WORLD_SUBSCRIPTION_PURCHASE_TYPE],
  );

  const revenueResult = await pool.query<{ gross: string; coin_entries: string }>(
    `SELECT COALESCE(SUM(amount) FILTER (WHERE order_id NOT LIKE 'coins\\_%'), 0) AS gross,
            COUNT(*) FILTER (WHERE order_id LIKE 'coins\\_%') AS coin_entries
     FROM payment_orders
     WHERE reference_id = $1 AND purchase_type = $2 AND status = 'paid'`,
    [worldId, WORLD_SUBSCRIPTION_PURCHASE_TYPE],
  );

  return {
    outcome: "found",
    earnings: {
      worldId,
      totalPaidMembers: membersResult.rowCount ?? 0,
      grossRevenuePaise: Number(revenueResult.rows[0].gross),
      coinEntries: Number(revenueResult.rows[0].coin_entries),
      members: membersResult.rows.map((row) => ({ userId: row.user_id, paidSince: row.paid_since })),
    },
  };
}

export type DisablePaidAccessOutcome = { outcome: "disabled"; world: WorldRow } | { outcome: "not_found" } | { outcome: "forbidden" };

/**
 * Owner-only (stricter than the owner/admin-shared `requireManager` gate
 * above — same "more destructive than a shared management action"
 * reasoning as deleteWorld). Flips worlds.is_paid to false; idempotent if
 * already false (a second call just re-confirms the same state, same
 * "repeating a state-setting action is a safe no-op" convention as
 * joinWorld's rejoin path).
 *
 * Grandfathering decision (this task's own explicit ask): existing paid
 * members KEEP ACCESS PERMANENTLY. There is no subscription-period/expiry
 * concept anywhere in this schema (payment_orders has no valid-until date,
 * world_members has no expiry column) — "keep access until their period
 * ends" has no real meaning to enforce here, so the only correct behavior
 * is unconditional: this function does not touch or re-check any existing
 * world_members row or its backing payment_orders row at all. New joins
 * after this point are simply free, as an automatic consequence of
 * `joinWorld`/`requestJoinWorld`/`approveJoinRequest` all gating on
 * `world.isPaid` (now false) before ever calling hasValidWorldPayment — no
 * separate code path was needed to make that true.
 */
export async function disablePaidAccess(worldId: string, requesterId: string): Promise<DisablePaidAccessOutcome> {
  const world = await getWorld(worldId);
  if (!world) return { outcome: "not_found" };
  const requester = await getMember(worldId, requesterId);
  if (!requester || requester.role !== "owner") return { outcome: "forbidden" };

  const result = await pool.query<WorldDbRow>(`UPDATE worlds SET is_paid = false WHERE world_id = $1 RETURNING *`, [worldId]);
  return { outcome: "disabled", world: mapWorld(result.rows[0]) };
}
