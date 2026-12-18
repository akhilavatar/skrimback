// -----------------------------------------------------------------------------
// src/services/userProfileService.ts
//
// Real data logic behind src/userProfileRegistry.ts's REST routes
// (migration 1734000000000_user-profiles-follows.cjs: users/follows). See
// that migration's doc comment for the schema design rationale, in
// particular why `follows` has no FK to `users` and why a `users` row is
// only ever created lazily on the caller's first PATCH /users/me save.
//
// `userId` throughout is the Cognito `sub`, same convention as every other
// user-keyed table in this repo (room_members, group_chat_members,
// world_members).
// -----------------------------------------------------------------------------

import { isAppMediaUrl } from "./mediaUrl.js";
import { pool } from "../db/pool.js";

const PG_UNIQUE_VIOLATION = "23505";

function isUniqueViolation(err: unknown): boolean {
  return typeof err === "object" && err !== null && "code" in err && (err as { code?: unknown }).code === PG_UNIQUE_VIOLATION;
}

export interface ProfileLink {
  label: string;
  url: string;
}

export interface UserProfile {
  userId: string;
  /** False when this user has never called PATCH /users/me — every other field is then a default (null/[]), not fetched from a nonexistent row. Not decoration: main-app needs a real signal to distinguish "no bio yet" from "no profile at all". */
  hasProfile: boolean;
  displayName: string | null;
  username: string | null;
  bio: string | null;
  avatarUrl: string | null;
  coverUrl: string | null;
  location: string | null;
  links: ProfileLink[];
  createdAt: string | null;
  updatedAt: string | null;
  /** Real Privacy & Safety backend (migration 1735000000000) — false for a user with no `users` row yet (never trusted as an implicit "private" signal for a nonexistent profile). See privacySettingsRegistry.ts's module doc comment for the full private-account enforcement design. */
  isPrivate: boolean;
  /** Banner theme id shown behind your profile header (null = cover photo / default gradient). */
  bannerTheme: string | null;
  /** Improvements round 8 (IDN-I11): accent colour id for the profile (null = default). */
  profileAccent?: string | null;
  /** Improvements round 8 (IDN-I11): avatar frame id (null = none). */
  avatarFrame?: string | null;
  /** Short "away" status shown on your profile (null = none). */
  statusMessage: string | null;
  /** When the status clears itself (null = it stays until changed). */
  statusExpiresAt?: string | null;
}

interface UserDbRow {
  user_id: string;
  display_name: string | null;
  username: string | null;
  bio: string | null;
  avatar_url: string | null;
  cover_url: string | null;
  location: string | null;
  links: ProfileLink[];
  created_at: string;
  updated_at: string;
  is_private: boolean;
  banner_theme?: string | null;
  profile_accent?: string | null;
  avatar_frame?: string | null;
  status_message?: string | null;
  status_expires_at?: string | Date | null;
}

/**
 * Improvements round 2 (IDN-I05): a status with a clear time that has
 * passed reads as no status at all.
 */
export function liveStatus(message: string | null | undefined, expiresAt: string | Date | null | undefined, now: Date = new Date()): string | null {
  if (!message) return null;
  if (expiresAt && new Date(expiresAt).getTime() <= now.getTime()) return null;
  return message;
}

function liveStatusExpiry(message: string | null | undefined, expiresAt: string | Date | null | undefined): string | null {
  if (!liveStatus(message, expiresAt) || !expiresAt) return null;
  return new Date(expiresAt).toISOString();
}

function mapProfile(row: UserDbRow): UserProfile {
  return {
    userId: row.user_id,
    hasProfile: true,
    displayName: row.display_name,
    username: row.username,
    bio: row.bio,
    avatarUrl: row.avatar_url,
    coverUrl: row.cover_url,
    location: row.location,
    links: row.links ?? [],
    createdAt: row.created_at,
    updatedAt: row.updated_at,
    isPrivate: row.is_private,
    bannerTheme: row.banner_theme || null,
    profileAccent: row.profile_accent || null,
    avatarFrame: row.avatar_frame || null,
    statusMessage: liveStatus(row.status_message, row.status_expires_at),
    statusExpiresAt: liveStatusExpiry(row.status_message, row.status_expires_at),
  };
}

function defaultProfile(userId: string): UserProfile {
  return {
    userId,
    hasProfile: false,
    displayName: null,
    username: null,
    bio: null,
    avatarUrl: null,
    coverUrl: null,
    location: null,
    links: [],
    createdAt: null,
    updatedAt: null,
    isPrivate: false,
    bannerTheme: null,
    statusMessage: null,
    statusExpiresAt: null,
  };
}

// -----------------------------------------------------------------------------
// GET /users/me
// -----------------------------------------------------------------------------

/** Never 404s — a caller with no saved profile yet gets a default shape (hasProfile: false), never persisted, matching this task's own explicit instruction ("sensible default shape if the row doesn't exist yet"). */
export async function getOwnProfile(userId: string): Promise<UserProfile> {
  const result = await pool.query<UserDbRow>(
    `SELECT user_id, display_name, username, bio, avatar_url, cover_url, location, links, created_at, updated_at, is_private, banner_theme, profile_accent, avatar_frame, status_message, status_expires_at
     FROM users WHERE user_id = $1`,
    [userId],
  );
  const row = result.rows[0];
  return row ? mapProfile(row) : defaultProfile(userId);
}

// -----------------------------------------------------------------------------
// POST /users/lookup
// -----------------------------------------------------------------------------

/** Public display info for showing who wrote a post, Vibe, Spark or comment. */
export interface PublicUserSummary {
  userId: string;
  username: string | null;
  displayName: string | null;
  avatarUrl: string | null;
}

/** Batch id → display info. Ids with no saved profile are simply absent from the result. */
export async function lookupUserSummaries(userIds: string[]): Promise<PublicUserSummary[]> {
  const unique = Array.from(new Set(userIds)).slice(0, 100);
  if (unique.length === 0) return [];
  const result = await pool.query<{ user_id: string; username: string | null; display_name: string | null; avatar_url: string | null }>(
    `SELECT user_id, username, display_name, avatar_url FROM users WHERE user_id = ANY($1)`,
    [unique],
  );
  return result.rows.map((r) => ({ userId: r.user_id, username: r.username, displayName: r.display_name, avatarUrl: r.avatar_url }));
}

// -----------------------------------------------------------------------------
// GET /users/:username
// -----------------------------------------------------------------------------

/** `username` is already lowercased by the zod layer (userProfileSchemas.ts) before reaching here. Returns undefined (mapped to 404 by the registry) if no user has saved this username — this is a real lookup-miss, unlike getOwnProfile's own-profile default shape. */
export async function getProfileByUsername(username: string): Promise<UserProfile | undefined> {
  const result = await pool.query<UserDbRow>(
    `SELECT user_id, display_name, username, bio, avatar_url, cover_url, location, links, created_at, updated_at, is_private, banner_theme, profile_accent, avatar_frame, status_message, status_expires_at
     FROM users WHERE username = $1`,
    [username],
  );
  const row = result.rows[0];
  return row ? mapProfile(row) : undefined;
}

// -----------------------------------------------------------------------------
// PATCH /users/me
// -----------------------------------------------------------------------------

export interface UpdateProfileInput {
  displayName?: string;
  username?: string;
  bio?: string;
  /** "" removes the photo (Medium round 10, IDN-B46). */
  avatarUrl?: string;
  /** "" removes the cover (Medium round 10, IDN-B46). */
  coverUrl?: string;
  location?: string;
  links?: ProfileLink[];
  /**
   * Feature: real Age Filter (Orbit) — genuinely sensitive, write-only.
   * Stored in `users.date_of_birth` (migration 1735400000000) but
   * DELIBERATELY absent from `UserProfile`/`mapProfile`'s returned shape —
   * never read back by `getOwnProfile`, `getProfileByUsername`, or this
   * function's own return value, matching this task's explicit instruction
   * that it "should never be returned...in any user-facing read." Used
   * purely as internal ground truth for Orbit's server-computed age-range
   * filter and its safety-critical 18+ hard gate
   * (src/services/orbitService.ts) — never for display, and never derived
   * from a client-supplied age number the way `orbit_profiles.age`
   * (self-reported, display-only) already is.
   */
  dateOfBirth?: string;
  /** "" clears it. */
  bannerTheme?: string;
  /** Round 8 (IDN-I11): "" clears it. */
  profileAccent?: string;
  /** Round 8 (IDN-I11): "" clears it. */
  avatarFrame?: string;
  /** "" clears it. */
  statusMessage?: string;
  /** With statusMessage: when it clears itself (null or omitted = never). */
  statusExpiresAt?: string | null;
}

export type UpsertProfileOutcome =
  | { outcome: "updated"; profile: UserProfile }
  | { outcome: "conflict" }
  | { outcome: "dob_locked" }
  | { outcome: "reserved_username" }
  | { outcome: "bad_media_url" };

/**
 * Medium round 10 (IDN-B03): names nobody can take, because they read as
 * the app or its staff. Someone who already has one keeps it.
 */
export const RESERVED_USERNAMES = new Set([
  "admin", "administrator", "root", "system", "support", "help", "helpdesk", "skrimchat", "skrim",
  "official", "staff", "moderator", "mod", "security", "team", "me", "settings", "api", "null", "undefined",
]);

/** The minimum age for the whole app (owner decision 1 in DECISIONS.md). */
export const MINIMUM_AGE = 18;

/**
 * Fix round 4 (ORB-B01, JRN-B48): what the app may know about the caller's
 * own date of birth — whether one is saved, and whether it makes them
 * under 18 — without ever sending the date itself back.
 */
export async function getOwnAgeStatus(userId: string): Promise<{ hasDateOfBirth: boolean; isMinor: boolean }> {
  const r = await pool.query<{ age: number | null }>(
    `SELECT CASE WHEN date_of_birth IS NULL THEN NULL ELSE EXTRACT(YEAR FROM age(current_date, date_of_birth))::int END AS age
     FROM users WHERE user_id = $1`,
    [userId],
  );
  const age = r.rows[0]?.age;
  if (age === null || age === undefined) return { hasDateOfBirth: false, isMinor: false };
  return { hasDateOfBirth: true, isMinor: age < MINIMUM_AGE };
}

/**
 * Upsert semantics — creates the row on the caller's first save (see this
 * migration's doc comment for why GET /users/me deliberately does NOT do
 * this itself). `COALESCE` on every column means an omitted field leaves
 * the existing value untouched on an update, but has no effect on the
 * very first insert (there is no existing value to fall back to, so the
 * provided value — or the column's own DB default — is used directly).
 *
 * Username uniqueness is enforced by letting the DB's real unique
 * constraint do the work — a pre-check-then-insert here would leave the
 * exact same TOCTOU race window this repo already avoids elsewhere (e.g.
 * worldsService.ts's createWorld catches the same PG_UNIQUE_VIOLATION
 * rather than pre-checking) — the conflict is only ever reported via that
 * catch, not a separate SELECT.
 */
export async function upsertProfile(userId: string, input: UpdateProfileInput): Promise<UpsertProfileOutcome> {
  // Fix round 4 (ORB-B01, JRN-B48): a date of birth is set once. Changing a
  // saved one used to be a plain PATCH, so someone refused by the 18+
  // checks could type an adult date and get in. Sending the same date again
  // is harmless; a different one is refused (changes go through support).
  let previousUsername: string | null = null;
  if (input.username !== undefined || input.avatarUrl || input.coverUrl) {
    const current = await pool.query<{ username: string | null; avatar_url: string | null; cover_url: string | null }>(
      `SELECT username, avatar_url, cover_url FROM users WHERE user_id = $1`,
      [userId],
    );
    const row = current.rows[0];
    previousUsername = row?.username ?? null;
    if (input.username !== undefined && RESERVED_USERNAMES.has(input.username) && row?.username !== input.username) {
      return { outcome: "reserved_username" };
    }
    // A new photo must come from our own storage; the one already saved is
    // accepted again so older profiles can still be saved.
    if (input.avatarUrl && input.avatarUrl !== row?.avatar_url && !isAppMediaUrl(input.avatarUrl)) return { outcome: "bad_media_url" };
    if (input.coverUrl && input.coverUrl !== row?.cover_url && !isAppMediaUrl(input.coverUrl)) return { outcome: "bad_media_url" };
  }
  if (input.dateOfBirth !== undefined) {
    const existing = await pool.query<{ dob: string | null }>(
      `SELECT to_char(date_of_birth, 'YYYY-MM-DD') AS dob FROM users WHERE user_id = $1`,
      [userId],
    );
    const saved = existing.rows[0]?.dob ?? null;
    if (saved !== null && saved !== input.dateOfBirth) return { outcome: "dob_locked" };
  }
  try {
    const result = await pool.query<UserDbRow>(
      // links is NOT NULL — on the very first INSERT there's no existing
      // row for the UPDATE branch's COALESCE to fall back to, so the
      // insert side needs its OWN default ('[]'::jsonb) when the caller
      // didn't provide links, distinct from the update side's "leave
      // existing value untouched" COALESCE below. Every other column here
      // is nullable, so this two-defaults split is only needed for links.
      //
      // date_of_birth is written here (COALESCE-on-update, same as every
      // other nullable column) but deliberately NOT in the RETURNING list
      // below — see UpdateProfileInput's dateOfBirth doc comment: this
      // sensitive field is write-only, never read back by this function's
      // own return value either.
      `INSERT INTO users (user_id, display_name, username, bio, avatar_url, cover_url, location, links, date_of_birth, banner_theme, status_message, status_expires_at, profile_accent, avatar_frame)
       VALUES ($1, $2, $3, $4, NULLIF($5, ''), NULLIF($6, ''), $7, COALESCE($8, '[]'::jsonb), $9, NULLIF($10, ''), NULLIF($11, ''), CASE WHEN NULLIF($11, '') IS NULL THEN NULL ELSE $12::timestamptz END, NULLIF($13, ''), NULLIF($14, ''))
       ON CONFLICT (user_id) DO UPDATE SET
         display_name = COALESCE($2, users.display_name),
         username = COALESCE($3, users.username),
         bio = COALESCE($4, users.bio),
         avatar_url = CASE WHEN $5::text IS NULL THEN users.avatar_url ELSE NULLIF($5, '') END,
         cover_url = CASE WHEN $6::text IS NULL THEN users.cover_url ELSE NULLIF($6, '') END,
         location = COALESCE($7, users.location),
         links = COALESCE($8, users.links),
         -- Write-once (fix round 4): a saved date of birth is never replaced,
         -- even by a request that raced past the check above.
         date_of_birth = COALESCE(users.date_of_birth, $9),
         banner_theme = CASE WHEN $10::text IS NULL THEN users.banner_theme ELSE NULLIF($10, '') END,
         profile_accent = CASE WHEN $13::text IS NULL THEN users.profile_accent ELSE NULLIF($13, '') END,
         avatar_frame = CASE WHEN $14::text IS NULL THEN users.avatar_frame ELSE NULLIF($14, '') END,
         status_message = CASE WHEN $11::text IS NULL THEN users.status_message ELSE NULLIF($11, '') END,
         -- Improvements round 2 (IDN-I05): a new status brings its own clear
         -- time (none = it stays); saving other fields leaves it alone.
         status_expires_at = CASE WHEN $11::text IS NULL THEN users.status_expires_at
                                  WHEN NULLIF($11, '') IS NULL THEN NULL
                                  ELSE $12::timestamptz END,
         updated_at = now()
       RETURNING user_id, display_name, username, bio, avatar_url, cover_url, location, links, created_at, updated_at, is_private, banner_theme, profile_accent, avatar_frame, status_message, status_expires_at`,
      [
        userId,
        input.displayName ?? null,
        input.username ?? null,
        input.bio ?? null,
        input.avatarUrl ?? null,
        input.coverUrl ?? null,
        input.location ?? null,
        input.links ? JSON.stringify(input.links) : null,
        input.dateOfBirth ?? null,
        input.bannerTheme ?? null,
        input.statusMessage === undefined ? null : input.statusMessage.trim(),
        input.statusExpiresAt ?? null,
        input.profileAccent ?? null,
        input.avatarFrame ?? null,
      ],
    );
    const profile = mapProfile(result.rows[0]);
    if (input.username !== undefined) await rememberUsernameChange(userId, previousUsername, profile.username ?? null);
    return { outcome: "updated", profile };
  } catch (err) {
    if (isUniqueViolation(err)) return { outcome: "conflict" };
    throw err;
  }
}

/** How long an old username keeps pointing at its owner (SET-I02). */
export const USERNAME_REDIRECT_DAYS = 90;

/**
 * Improvements round 8 (SET-I02): keep the old username for a while so old
 * links and QR codes still find the person. A name someone now uses for
 * real never redirects anywhere else.
 */
async function rememberUsernameChange(userId: string, oldUsername: string | null, newUsername: string | null): Promise<void> {
  if (newUsername) await pool.query(`DELETE FROM username_history WHERE old_username = $1`, [newUsername]);
  if (!oldUsername || oldUsername === newUsername) return;
  await pool.query(
    `INSERT INTO username_history (old_username, user_id, changed_at) VALUES ($1, $2, now())
     ON CONFLICT (old_username) DO UPDATE SET user_id = EXCLUDED.user_id, changed_at = now()`,
    [oldUsername, userId],
  );
}

/**
 * SET-I02: the current username of whoever used `oldUsername` in the last
 * 90 days, when nobody uses that name now. Undefined otherwise.
 */
export async function findRenamedUsername(oldUsername: string): Promise<{ userId: string; username: string } | undefined> {
  const r = await pool.query<{ user_id: string; username: string }>(
    `SELECT u.user_id, u.username
       FROM username_history h JOIN users u ON u.user_id = h.user_id
      WHERE h.old_username = $1
        AND h.changed_at > now() - make_interval(days => $2)
        AND u.username IS NOT NULL AND u.username <> $1
        AND NOT EXISTS (SELECT 1 FROM users taken WHERE taken.username = $1)`,
    [oldUsername, USERNAME_REDIRECT_DAYS],
  );
  const row = r.rows[0];
  return row ? { userId: row.user_id, username: row.username } : undefined;
}

// -----------------------------------------------------------------------------
// Follow graph
// -----------------------------------------------------------------------------

export type CreateFollowOutcome = { outcome: "followed"; isNew: boolean } | { outcome: "not_found" };

/**
 * Idempotent — following an already-followed user is a 200, not an error
 * (matches worldsService.ts's joinWorld isRejoin precedent, cited by this
 * task directly). `not_found` if the target has no `users` row — see the
 * migration's doc comment for why that's the only "does this user exist"
 * signal available here, and its known scope limitation.
 *
 * Self-follow is rejected at the registry layer (400), before this
 * function is ever called — mirrors orbitRegistry.ts's own
 * self-request check placement. The DB's `follows_no_self_follow_check`
 * constraint is defense-in-depth underneath that, not the primary guard.
 */
export async function createFollow(followerId: string, followeeId: string): Promise<CreateFollowOutcome> {
  const targetExists = await pool.query("SELECT 1 FROM users WHERE user_id = $1", [followeeId]);
  if ((targetExists.rowCount ?? 0) === 0) return { outcome: "not_found" };

  const result = await pool.query(
    `INSERT INTO follows (follower_id, followee_id) VALUES ($1, $2) ON CONFLICT (follower_id, followee_id) DO NOTHING RETURNING follower_id`,
    [followerId, followeeId],
  );
  return { outcome: "followed", isNew: (result.rowCount ?? 0) > 0 };
}

/** Idempotent — unfollowing a user you don't follow is a safe no-op 200, same convention as cancelJoinRequest/leaveWorld's own idempotent-delete shape elsewhere in this repo. */
export async function removeFollow(followerId: string, followeeId: string): Promise<void> {
  await pool.query("DELETE FROM follows WHERE follower_id = $1 AND followee_id = $2", [followerId, followeeId]);
}

// -----------------------------------------------------------------------------
// Fix: Private Account approval-gating (follow requests)
//
// Private accounts require the target's approval before a follower
// relationship is created — this matches this app's Worlds
// (world_join_requests) and message-request (message_requests) patterns
// for consistency. See migration 1735300000000_follow-requests.cjs's doc
// comment for the schema design, and this function's own doc comment for
// exactly how the branch between "instant follow" and "pending request" is
// decided.
// -----------------------------------------------------------------------------

export type FollowRequestStatus = "pending" | "approved" | "denied";

export interface FollowRequestRow {
  id: string;
  requesterId: string;
  targetId: string;
  status: FollowRequestStatus;
  createdAt: string;
  respondedAt: string | null;
}

interface FollowRequestDbRow {
  id: string;
  requester_id: string;
  target_id: string;
  status: FollowRequestStatus;
  created_at: string;
  responded_at: string | null;
}

function mapFollowRequest(row: FollowRequestDbRow): FollowRequestRow {
  return {
    id: row.id,
    requesterId: row.requester_id,
    targetId: row.target_id,
    status: row.status,
    createdAt: row.created_at,
    respondedAt: row.responded_at,
  };
}

export type FollowOrRequestOutcome =
  | { outcome: "already_following" }
  | { outcome: "followed"; isNew: true }
  | { outcome: "pending"; request: FollowRequestRow }
  | { outcome: "not_found" };

/**
 * The one function that decides "does POST /follows/:userId instantly
 * follow, or create a pending request" — userProfileRegistry.ts calls this
 * INSTEAD of createFollow directly (createFollow above is kept, unused by
 * this route now, in case a future internal caller needs an unconditional
 * direct-follow with no privacy branch).
 *
 * Order of checks matters:
 *   1. Target must have a `users` row at all (`not_found` otherwise — same
 *      "only signal available" limitation createFollow's own doc comment
 *      already states).
 *   2. Already following? Idempotent short-circuit, regardless of the
 *      target's CURRENT privacy setting — an existing follower shouldn't
 *      be un-followed or degraded to "pending" just because the target
 *      went private after the fact (matches real Instagram: going private
 *      never touches your existing followers).
 *   3. Target is private? Upsert a `follow_requests` row instead of a
 *      `follows` row — same idempotent, direction-sensitive,
 *      reset-from-denied-back-to-pending shape as
 *      conversationsService.ts's createMessageRequest.
 *   4. Target is not private? The original, unconditional instant-follow
 *      insert.
 *
 * Self-follow and block checks are NOT this function's job — both happen
 * at the registry layer before this is ever called (self: 400 same as
 * before; block: areBlockedEitherDirection, same as before), so this
 * function only ever runs for a self-check-passed, not-blocked pair.
 */
export async function followOrRequestFollow(followerId: string, targetUserId: string): Promise<FollowOrRequestOutcome> {
  const targetResult = await pool.query<{ is_private: boolean }>("SELECT is_private FROM users WHERE user_id = $1", [targetUserId]);
  const targetRow = targetResult.rows[0];
  if (!targetRow) return { outcome: "not_found" };

  const existingFollow = await pool.query("SELECT 1 FROM follows WHERE follower_id = $1 AND followee_id = $2", [followerId, targetUserId]);
  if ((existingFollow.rowCount ?? 0) > 0) return { outcome: "already_following" };

  if (!targetRow.is_private) {
    await pool.query(
      `INSERT INTO follows (follower_id, followee_id) VALUES ($1, $2) ON CONFLICT (follower_id, followee_id) DO NOTHING`,
      [followerId, targetUserId],
    );
    return { outcome: "followed", isNew: true };
  }

  const result = await pool.query<FollowRequestDbRow & { old_status: string | null }>(
    `INSERT INTO follow_requests (requester_id, target_id, status)
     VALUES ($1, $2, 'pending')
     ON CONFLICT (requester_id, target_id) DO UPDATE SET
       -- Medium round 12 (JRN-B36): an 'approved' row is dead once you no
       -- longer follow (we checked above), so it starts over like 'denied'.
       status = CASE WHEN follow_requests.status IN ('denied', 'approved') THEN 'pending' ELSE follow_requests.status END,
       created_at = CASE WHEN follow_requests.status IN ('denied', 'approved') THEN now() ELSE follow_requests.created_at END,
       responded_at = CASE WHEN follow_requests.status IN ('denied', 'approved') THEN NULL ELSE follow_requests.responded_at END
     RETURNING id, requester_id, target_id, status, created_at, responded_at,
       (SELECT status FROM follow_requests WHERE requester_id = $1 AND target_id = $2) AS old_status`,
    [followerId, targetUserId],
  );
  const request = mapFollowRequest(result.rows[0]);
  // Tell the target once per new or restarted request, not on every repeat tap.
  if (request.status === "pending" && result.rows[0].old_status !== "pending") {
    void (async () => {
      const { createNotification } = await import("./notificationsService.js");
      await createNotification({ recipientUserId: targetUserId, actorUserId: followerId, type: "follow_request", contentType: null, contentId: request.id, metadata: { requestId: request.id } });
    })().catch(() => {});
  }
  return { outcome: "pending", request };
}

export interface IncomingFollowRequestView {
  id: string;
  status: FollowRequestStatus;
  createdAt: string;
  requester: UserProfile;
}

/** Pending requests where the caller is the TARGET only (the "Follow Requests" inbox) — mirrors conversationsService.ts's listIncomingMessageRequests exactly (LEFT JOIN against `users`, same hasProfile-preserving reasoning). */
export async function listPendingFollowRequests(targetId: string): Promise<IncomingFollowRequestView[]> {
  const result = await pool.query<{
    id: string;
    status: FollowRequestStatus;
    created_at: string;
    user_id: string;
    display_name: string | null;
    username: string | null;
    bio: string | null;
    avatar_url: string | null;
    cover_url: string | null;
    location: string | null;
    links: ProfileLink[] | null;
    profile_created_at: string | null;
    updated_at: string | null;
    is_private: boolean | null;
  }>(
    `SELECT fr.id, fr.status, fr.created_at,
            fr.requester_id AS user_id, u.display_name, u.username, u.bio, u.avatar_url, u.cover_url, u.location, u.links,
            u.created_at AS profile_created_at, u.updated_at, u.is_private
     FROM follow_requests fr
     LEFT JOIN users u ON u.user_id = fr.requester_id
     WHERE fr.target_id = $1 AND fr.status = 'pending'
     ORDER BY fr.created_at DESC`,
    [targetId],
  );
  return result.rows.map((row) => ({
    id: row.id,
    status: row.status,
    createdAt: row.created_at,
    requester: {
      userId: row.user_id,
      hasProfile: row.profile_created_at !== null,
      displayName: row.display_name,
      username: row.username,
      bio: row.bio,
      avatarUrl: row.avatar_url,
      coverUrl: row.cover_url,
      location: row.location,
      links: row.links ?? [],
      createdAt: row.profile_created_at,
      updatedAt: row.updated_at,
      isPrivate: row.is_private ?? false,
      bannerTheme: null,
      statusMessage: null,
    },
  }));
}

export type RespondToFollowRequestOutcome =
  | { outcome: "approved"; requesterId: string }
  | { outcome: "denied" }
  | { outcome: "not_found" }
  | { outcome: "forbidden" }
  | { outcome: "conflict" };

/**
 * Target-only (403 for the requester themselves or any uninvolved third
 * party — same recipient-only posture as conversationsService.ts's
 * respondToMessageRequest/orbitService.ts's respondToRequest). Race-safe:
 * the UPDATE carries its own `WHERE status = 'pending'` guard, so two
 * concurrent approve/deny calls for the same request can't both succeed.
 *
 * Approval is the ONE point a `follows` row is actually created for a
 * private-target request — `ON CONFLICT DO NOTHING` since the requester
 * could theoretically already follow the target via some other path (there
 * isn't one today, but this makes approval safe to retry/re-run
 * regardless).
 */
export async function respondToFollowRequest(requestId: string, callerId: string, approve: boolean): Promise<RespondToFollowRequestOutcome> {
  const existing = await pool.query<FollowRequestDbRow>("SELECT * FROM follow_requests WHERE id = $1", [requestId]);
  const row = existing.rows[0];
  if (!row) return { outcome: "not_found" };
  if (row.target_id !== callerId) return { outcome: "forbidden" };
  if (row.status !== "pending") return { outcome: "conflict" };

  const newStatus: FollowRequestStatus = approve ? "approved" : "denied";
  const updateResult = await pool.query(
    `UPDATE follow_requests SET status = $2, responded_at = now() WHERE id = $1 AND status = 'pending' RETURNING id`,
    [requestId, newStatus],
  );
  if ((updateResult.rowCount ?? 0) === 0) return { outcome: "conflict" };

  if (!approve) return { outcome: "denied" };

  await pool.query(
    `INSERT INTO follows (follower_id, followee_id) VALUES ($1, $2) ON CONFLICT (follower_id, followee_id) DO NOTHING`,
    [row.requester_id, row.target_id],
  );
  return { outcome: "approved", requesterId: row.requester_id };
}

export interface FollowStatus {
  isFollowing: boolean;
  isFollowedBy: boolean;
  /** Medium round 11 (SET-B09): you asked to follow and they haven't answered. */
  isRequested: boolean;
}

export interface FollowCounts {
  followerCount: number;
  followingCount: number;
}

/**
 * Real Privacy & Safety backend — the reduced ("locked") profile shape
 * returned by GET /users/:username for a private, not-yet-followed target
 * still needs SOMETHING to show (per this task's own explicit "basic info
 * only: name/username/avatar/follower-following counts" instruction) —
 * see privacySettingsRegistry.ts's module doc comment. Two plain COUNT(*)s
 * rather than reusing listFollowers/listFollowing (which fetch full,
 * paginated profile rows this reduced view has no use for).
 */
export async function getFollowCounts(userId: string): Promise<FollowCounts> {
  const result = await pool.query<{ follower_count: string; following_count: string }>(
    `SELECT
       (SELECT COUNT(*) FROM follows WHERE followee_id = $1)::text AS follower_count,
       (SELECT COUNT(*) FROM follows WHERE follower_id = $1)::text AS following_count`,
    [userId],
  );
  return {
    followerCount: Number(result.rows[0]?.follower_count ?? 0),
    followingCount: Number(result.rows[0]?.following_count ?? 0),
  };
}

export async function getFollowStatus(callerId: string, targetUserId: string): Promise<FollowStatus> {
  const result = await pool.query<{ is_following: boolean; is_followed_by: boolean; is_requested: boolean }>(
    `SELECT
       EXISTS(SELECT 1 FROM follows WHERE follower_id = $1 AND followee_id = $2) AS is_following,
       EXISTS(SELECT 1 FROM follows WHERE follower_id = $2 AND followee_id = $1) AS is_followed_by,
       EXISTS(SELECT 1 FROM follow_requests WHERE requester_id = $1 AND target_id = $2 AND status = 'pending') AS is_requested`,
    [callerId, targetUserId],
  );
  return { isFollowing: result.rows[0].is_following, isFollowedBy: result.rows[0].is_followed_by, isRequested: result.rows[0].is_requested };
}

const DEFAULT_LIST_LIMIT = 20;
const MAX_LIST_LIMIT = 50;

function clampPagination(options: { limit?: number; offset?: number }): { limit: number; offset: number } {
  return {
    limit: Math.min(Math.max(options.limit ?? DEFAULT_LIST_LIMIT, 1), MAX_LIST_LIMIT),
    offset: Math.max(options.offset ?? 0, 0),
  };
}

interface FollowListDbRow {
  user_id: string;
  display_name: string | null;
  username: string | null;
  bio: string | null;
  avatar_url: string | null;
  cover_url: string | null;
  location: string | null;
  links: ProfileLink[] | null;
  created_at: string | null;
  updated_at: string | null;
  is_private: boolean | null;
}

/**
 * LEFT JOIN against `users`, not INNER JOIN — deliberate. A follow
 * relationship can exist for a follower/followee who has never saved a
 * profile (see the migration's doc comment on why `follows` has no FK to
 * `users`); an INNER JOIN would silently drop those rows from the list,
 * making the returned count quietly disagree with the real number of
 * followers. `hasProfile` (derived from `created_at IS NOT NULL`, since
 * that column is NOT NULL whenever a real `users` row is joined) lets the
 * caller distinguish "a real follower with no profile yet" from a missing
 * result, rather than silently hiding them.
 */
function mapFollowListRow(row: FollowListDbRow): UserProfile {
  return {
    userId: row.user_id,
    hasProfile: row.created_at !== null,
    displayName: row.display_name,
    username: row.username,
    bio: row.bio,
    avatarUrl: row.avatar_url,
    coverUrl: row.cover_url,
    location: row.location,
    links: row.links ?? [],
    createdAt: row.created_at,
    updatedAt: row.updated_at,
    isPrivate: row.is_private ?? false,
    bannerTheme: null,
    statusMessage: null,
  };
}

/** Newest-follow-first, paginated (same lenient-clamp convention as notificationsService.ts's listNotifications). Returns the users who follow `userId`. */
export async function listFollowers(userId: string, options: { limit?: number; offset?: number } = {}): Promise<UserProfile[]> {
  const { limit, offset } = clampPagination(options);
  const result = await pool.query<FollowListDbRow>(
    `SELECT f.follower_id AS user_id, u.display_name, u.username, u.bio, u.avatar_url, u.cover_url, u.location, u.links, u.created_at, u.updated_at, u.is_private, u.banner_theme, u.profile_accent, u.avatar_frame, u.status_message, u.status_expires_at
     FROM follows f
     LEFT JOIN users u ON u.user_id = f.follower_id
     WHERE f.followee_id = $1
     ORDER BY f.created_at DESC
     LIMIT $2 OFFSET $3`,
    [userId, limit, offset],
  );
  return result.rows.map(mapFollowListRow);
}

/** Same shape as listFollowers, other direction — returns the users `userId` follows. */
export async function listFollowing(userId: string, options: { limit?: number; offset?: number } = {}): Promise<UserProfile[]> {
  const { limit, offset } = clampPagination(options);
  const result = await pool.query<FollowListDbRow>(
    `SELECT f.followee_id AS user_id, u.display_name, u.username, u.bio, u.avatar_url, u.cover_url, u.location, u.links, u.created_at, u.updated_at, u.is_private, u.banner_theme, u.profile_accent, u.avatar_frame, u.status_message, u.status_expires_at
     FROM follows f
     LEFT JOIN users u ON u.user_id = f.followee_id
     WHERE f.follower_id = $1
     ORDER BY f.created_at DESC
     LIMIT $2 OFFSET $3`,
    [userId, limit, offset],
  );
  return result.rows.map(mapFollowListRow);
}

// -----------------------------------------------------------------------------
// Connect real-features pass — real mood status (PATCH/GET .../mood).
// `users.current_mood`/`mood_updated_at` (migration 1735900000000) — see
// that migration's doc comment for why this lives on `users`, not on the
// ephemeral Redis presence record. Same lazy-row-creation upsert
// convention as upsertProfile above (a user who has never saved a profile
// can still set a mood — their very first PATCH .../mood creates the row).
// -----------------------------------------------------------------------------

export interface MoodInfo {
  mood: string | null;
  moodUpdatedAt: string | null;
}

export async function updateMood(userId: string, mood: string): Promise<MoodInfo> {
  const result = await pool.query<{ current_mood: string | null; mood_updated_at: string | null }>(
    `INSERT INTO users (user_id, current_mood, mood_updated_at)
     VALUES ($1, $2, now())
     ON CONFLICT (user_id) DO UPDATE SET current_mood = $2, mood_updated_at = now()
     RETURNING current_mood, mood_updated_at`,
    [userId, mood],
  );
  const row = result.rows[0];
  return { mood: row.current_mood, moodUpdatedAt: row.mood_updated_at };
}

/** Never 404s, same "sensible default shape" posture as getOwnProfile — a user with no `users` row at all, or one who has never set a mood, simply has {mood: null, moodUpdatedAt: null}. */
export async function getMood(userId: string): Promise<MoodInfo> {
  const result = await pool.query<{ current_mood: string | null; mood_updated_at: string | null }>(
    `SELECT current_mood, mood_updated_at FROM users WHERE user_id = $1`,
    [userId],
  );
  const row = result.rows[0];
  return row ? { mood: row.current_mood, moodUpdatedAt: row.mood_updated_at } : { mood: null, moodUpdatedAt: null };
}
