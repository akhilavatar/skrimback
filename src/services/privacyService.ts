// -----------------------------------------------------------------------------
// src/services/privacyService.ts
//
// Real data logic behind src/privacySettingsRegistry.ts's REST routes
// (migration 1735000000000_privacy-blocks-mutes-restrictions.cjs:
// users.is_private, blocked_users, muted_users, restricted_users). See
// that migration's doc comment for the exact, picked definition of what
// BLOCK/MUTE/RESTRICT each mean in this app — this module enforces those
// definitions, it doesn't redefine them.
//
// `userId` throughout is the Cognito `sub`, same convention as every other
// user-keyed table in this repo (room_members, follows, group_chat_members).
// No FK to `users` on any of the three relationship tables — see the
// migration's doc comment for why.
// -----------------------------------------------------------------------------

import { pool } from "../db/pool.js";

// -----------------------------------------------------------------------------
// Private Account — PATCH /users/me/privacy
// -----------------------------------------------------------------------------

/**
 * Upsert, same shape as userProfileService.ts's upsertProfile — a caller
 * who has never saved a profile yet (no `users` row) can still go
 * private; the row is created lazily here exactly like PATCH /users/me
 * already does, relying on every OTHER column's own DB default.
 */
export async function setIsPrivate(userId: string, isPrivate: boolean): Promise<void> {
  await pool.query(
    `INSERT INTO users (user_id, is_private) VALUES ($1, $2)
     ON CONFLICT (user_id) DO UPDATE SET is_private = $2, updated_at = now()`,
    [userId, isPrivate],
  );
  // Low round 4 (SET-B10): going public lets anyone follow, so the requests
  // still waiting are accepted (except people blocked either way, whose
  // requests are closed as denied) instead of being left behind.
  if (!isPrivate) {
    await pool.query(
      `WITH pending AS (
         UPDATE follow_requests fr SET
           status = CASE WHEN EXISTS (
             SELECT 1 FROM blocked_users b
             WHERE (b.blocker_id = fr.requester_id AND b.blocked_id = fr.target_id)
                OR (b.blocker_id = fr.target_id AND b.blocked_id = fr.requester_id)
           ) THEN 'denied' ELSE 'approved' END,
           responded_at = now()
         WHERE fr.target_id = $1 AND fr.status = 'pending'
         RETURNING fr.requester_id, fr.status
       )
       INSERT INTO follows (follower_id, followee_id)
       SELECT requester_id, $1 FROM pending WHERE status = 'approved'
       ON CONFLICT (follower_id, followee_id) DO NOTHING`,
      [userId],
    );
  }
}

// -----------------------------------------------------------------------------
// Shared relation list shape (blocked/muted/restricted users)
// -----------------------------------------------------------------------------

/** Same LEFT-JOIN-against-users reasoning as userProfileService.ts's listFollowers — a real block/mute/restrict target with no saved profile yet must not be silently dropped from the list. */
export interface PrivacyRelationView {
  userId: string;
  hasProfile: boolean;
  displayName: string | null;
  username: string | null;
  avatarUrl: string | null;
  /** When this block/mute/restriction was created (the relationship row's own created_at), not the target's profile creation time. */
  since: string;
}

interface PrivacyRelationDbRow {
  user_id: string;
  display_name: string | null;
  username: string | null;
  avatar_url: string | null;
  profile_created_at: string | null;
  since: string;
}

function mapRelationRow(row: PrivacyRelationDbRow): PrivacyRelationView {
  return {
    userId: row.user_id,
    hasProfile: row.profile_created_at !== null,
    displayName: row.display_name,
    username: row.username,
    avatarUrl: row.avatar_url,
    since: row.since,
  };
}

// -----------------------------------------------------------------------------
// Block — POST/DELETE /blocked-users/:userId, GET /blocked-users
// -----------------------------------------------------------------------------

/**
 * Idempotent (ON CONFLICT DO NOTHING, same convention as follows' composite
 * PK). Blocking someone also removes any existing follow relationship in
 * BOTH directions (this migration's own documented BLOCK definition) — done
 * in the same transaction as the block insert so the two can't observably
 * diverge (e.g. a crash between them leaving a block in place with a follow
 * still active). Self-check is the registry layer's job (400), same
 * "self-check happens before the service call" convention as
 * userProfileRegistry.ts's follow handler — the DB's
 * blocked_users_no_self_block_check is defense-in-depth underneath that.
 */
export async function blockUser(blockerId: string, blockedId: string): Promise<{ isNew: boolean }> {
  const client = await pool.connect();
  try {
    await client.query("BEGIN");
    const insertResult = await client.query(
      `INSERT INTO blocked_users (blocker_id, blocked_id) VALUES ($1, $2) ON CONFLICT (blocker_id, blocked_id) DO NOTHING RETURNING blocker_id`,
      [blockerId, blockedId],
    );
    await client.query(
      `DELETE FROM follows WHERE (follower_id = $1 AND followee_id = $2) OR (follower_id = $2 AND followee_id = $1)`,
      [blockerId, blockedId],
    );
    await client.query("COMMIT");
    return { isNew: (insertResult.rowCount ?? 0) > 0 };
  } catch (err) {
    await client.query("ROLLBACK");
    throw err;
  } finally {
    client.release();
  }
}

/** Idempotent — unblocking someone you haven't blocked is a safe no-op, same convention as removeFollow. Does NOT restore any follow relationship removed at block time (that's a genuine, separate action the user must take again if they want it back). */
export async function unblockUser(blockerId: string, blockedId: string): Promise<void> {
  await pool.query(`DELETE FROM blocked_users WHERE blocker_id = $1 AND blocked_id = $2`, [blockerId, blockedId]);
}

export async function listBlockedUsers(blockerId: string): Promise<PrivacyRelationView[]> {
  const result = await pool.query<PrivacyRelationDbRow>(
    `SELECT bu.blocked_id AS user_id, u.display_name, u.username, u.avatar_url, u.created_at AS profile_created_at, bu.created_at AS since
     FROM blocked_users bu
     LEFT JOIN users u ON u.user_id = bu.blocked_id
     WHERE bu.blocker_id = $1
     ORDER BY bu.created_at DESC`,
    [blockerId],
  );
  return result.rows.map(mapRelationRow);
}

/**
 * The block's EFFECT is bidirectional even though the row itself is
 * directional (see the migration's doc comment) — every enforcement call
 * site in this repo checks BOTH directions via this one function, never a
 * one-directional `SELECT ... WHERE blocker_id = $1 AND blocked_id = $2`.
 */
export async function areBlockedEitherDirection(userA: string, userB: string): Promise<boolean> {
  const result = await pool.query(
    `SELECT 1 FROM blocked_users
     WHERE (blocker_id = $1 AND blocked_id = $2) OR (blocker_id = $2 AND blocked_id = $1)
     LIMIT 1`,
    [userA, userB],
  );
  return (result.rowCount ?? 0) > 0;
}

// -----------------------------------------------------------------------------
// Mute — POST/DELETE /muted-users/:userId, GET /muted-users
// -----------------------------------------------------------------------------

/** Idempotent. Deliberately does NOT touch `follows` — matches this app's own existing UI copy ("Muted users can still follow and message you"), unlike blockUser above. */
export async function muteUser(muterId: string, mutedId: string): Promise<{ isNew: boolean }> {
  const result = await pool.query(
    `INSERT INTO muted_users (muter_id, muted_id) VALUES ($1, $2) ON CONFLICT (muter_id, muted_id) DO NOTHING RETURNING muter_id`,
    [muterId, mutedId],
  );
  return { isNew: (result.rowCount ?? 0) > 0 };
}

export async function unmuteUser(muterId: string, mutedId: string): Promise<void> {
  await pool.query(`DELETE FROM muted_users WHERE muter_id = $1 AND muted_id = $2`, [muterId, mutedId]);
}

export async function listMutedUsers(muterId: string): Promise<PrivacyRelationView[]> {
  const result = await pool.query<PrivacyRelationDbRow>(
    `SELECT mu.muted_id AS user_id, u.display_name, u.username, u.avatar_url, u.created_at AS profile_created_at, mu.created_at AS since
     FROM muted_users mu
     LEFT JOIN users u ON u.user_id = mu.muted_id
     WHERE mu.muter_id = $1
     ORDER BY mu.created_at DESC`,
    [muterId],
  );
  return result.rows.map(mapRelationRow);
}

// -----------------------------------------------------------------------------
// Restrict — POST/DELETE /restricted-users/:userId, GET /restricted-users
// -----------------------------------------------------------------------------

/** Idempotent. Deliberately does NOT touch `follows`/`blocked_users` — restriction only ever affects comment visibility on the restrictor's own content (see the migration's doc comment). */
export async function restrictUser(restrictorId: string, restrictedId: string): Promise<{ isNew: boolean }> {
  const result = await pool.query(
    `INSERT INTO restricted_users (restrictor_id, restricted_id) VALUES ($1, $2) ON CONFLICT (restrictor_id, restricted_id) DO NOTHING RETURNING restrictor_id`,
    [restrictorId, restrictedId],
  );
  return { isNew: (result.rowCount ?? 0) > 0 };
}

export async function unrestrictUser(restrictorId: string, restrictedId: string): Promise<void> {
  await pool.query(`DELETE FROM restricted_users WHERE restrictor_id = $1 AND restricted_id = $2`, [restrictorId, restrictedId]);
}

export async function listRestrictedUsers(restrictorId: string): Promise<PrivacyRelationView[]> {
  const result = await pool.query<PrivacyRelationDbRow>(
    `SELECT ru.restricted_id AS user_id, u.display_name, u.username, u.avatar_url, u.created_at AS profile_created_at, ru.created_at AS since
     FROM restricted_users ru
     LEFT JOIN users u ON u.user_id = ru.restricted_id
     WHERE ru.restrictor_id = $1
     ORDER BY ru.created_at DESC`,
    [restrictorId],
  );
  return result.rows.map(mapRelationRow);
}

/**
 * Batched — the set of userIds `ownerUserId` (a content owner, NOT
 * necessarily the caller) has restricted. Used by commentsService.ts's
 * listComments to hide a restricted commenter's comments from everyone
 * except the content owner and the comment's own author — see that
 * function's doc comment for the exact visibility rule.
 */
export async function getRestrictedUserIdSet(ownerUserId: string): Promise<Set<string>> {
  const result = await pool.query<{ restricted_id: string }>(`SELECT restricted_id FROM restricted_users WHERE restrictor_id = $1`, [ownerUserId]);
  return new Set(result.rows.map((row) => row.restricted_id));
}

// -----------------------------------------------------------------------------
// Close Friends — POST/DELETE /close-friends/:userId, GET /close-friends
// (Feature: real Spark "Who can see" + Close Friends). Deliberately
// one-directional, no mutual-confirmation step — see migration
// 1735600000000_spark-visibility-close-friends.cjs's doc comment. Actual
// visibility ENFORCEMENT (checking whether a viewer is on an author's
// close_friends list) lives in sparksService.ts's appendVisibilityCondition,
// not here — this is purely the settings CRUD, same layering as
// block/mute/restrict above.
// -----------------------------------------------------------------------------

/** Idempotent. Deliberately does NOT touch `follows`/`blocked_users`/etc. — being added to someone's close-friends list has no effect on any other relationship. */
export async function addCloseFriend(userId: string, friendUserId: string): Promise<{ isNew: boolean }> {
  const result = await pool.query(
    `INSERT INTO close_friends (user_id, friend_user_id) VALUES ($1, $2) ON CONFLICT (user_id, friend_user_id) DO NOTHING RETURNING user_id`,
    [userId, friendUserId],
  );
  return { isNew: (result.rowCount ?? 0) > 0 };
}

export async function removeCloseFriend(userId: string, friendUserId: string): Promise<void> {
  await pool.query(`DELETE FROM close_friends WHERE user_id = $1 AND friend_user_id = $2`, [userId, friendUserId]);
}

export async function listCloseFriends(userId: string): Promise<PrivacyRelationView[]> {
  const result = await pool.query<PrivacyRelationDbRow>(
    `SELECT cf.friend_user_id AS user_id, u.display_name, u.username, u.avatar_url, u.created_at AS profile_created_at, cf.created_at AS since
     FROM close_friends cf
     LEFT JOIN users u ON u.user_id = cf.friend_user_id
     WHERE cf.user_id = $1
     ORDER BY cf.created_at DESC`,
    [userId],
  );
  return result.rows.map(mapRelationRow);
}

// -----------------------------------------------------------------------------
// Content-feed enforcement (contentRegistry.ts's GET /posts, /sparks, /vibes)
// -----------------------------------------------------------------------------

/**
 * The set of author userIds `viewerUserId` should never see content from —
 * called by `resolveContentAuthorFilter` below (in turn used by
 * pulsePostsService.ts/sparksService.ts/vibesService.ts's list functions)
 * to build a `<> ALL(...)` exclusion filter.
 *
 * Always includes both-directions-blocked authors (blocking is the
 * strongest of the three — hides content everywhere, not just the
 * unfiltered feed). `includeMuted` additionally folds in users the viewer
 * has muted — only meaningful for the general/unfiltered feed (muting is
 * specifically a "not in MY feed" concept, not a "can't be seen even if I
 * visit their profile directly" one — see the migration's doc comment).
 */
export async function getContentFeedExclusionIds(viewerUserId: string, options: { includeMuted: boolean }): Promise<string[]> {
  const blockedResult = await pool.query<{ user_id: string }>(
    `SELECT blocked_id AS user_id FROM blocked_users WHERE blocker_id = $1
     UNION
     SELECT blocker_id AS user_id FROM blocked_users WHERE blocked_id = $1`,
    [viewerUserId],
  );
  const excluded = new Set(blockedResult.rows.map((row) => row.user_id));

  if (options.includeMuted) {
    const mutedResult = await pool.query<{ muted_id: string }>(`SELECT muted_id FROM muted_users WHERE muter_id = $1`, [viewerUserId]);
    for (const row of mutedResult.rows) excluded.add(row.muted_id);
  }

  return Array.from(excluded);
}

/**
 * Private Account gating. Returns true only when ALL of: the target has
 * `is_private = true`, the viewer is not the target themselves, and the
 * viewer does not currently follow the target. A target with no `users`
 * row at all defaults to `is_private = false` (never locked) — same
 * "no row means the default" posture as every other nullable-settings
 * lookup in this repo.
 *
 * CORRECTED: this repo's private account model now requires the target's
 * approval before a `follows` row is created (Fix: Private Account
 * approval-gating — userProfileService.ts's followOrRequestFollow) —
 * previously (see privacySettingsRegistry.ts's module doc comment) a
 * private account had no approval step at all. This function's own logic
 * is unaffected by that fix: it only ever checks whether a real `follows`
 * row exists, and doesn't care HOW it came to exist (instant follow vs.
 * an approved follow_requests row look identical here).
 */
export async function isPrivateAndLockedForViewer(targetUserId: string, viewerUserId: string): Promise<boolean> {
  if (targetUserId === viewerUserId) return false;

  const profileResult = await pool.query<{ is_private: boolean }>(`SELECT is_private FROM users WHERE user_id = $1`, [targetUserId]);
  const isPrivate = profileResult.rows[0]?.is_private ?? false;
  if (!isPrivate) return false;

  const followResult = await pool.query(`SELECT 1 FROM follows WHERE follower_id = $1 AND followee_id = $2`, [viewerUserId, targetUserId]);
  return (followResult.rowCount ?? 0) === 0;
}

/**
 * Batched version of isPrivateAndLockedForViewer, for filtering a
 * multi-author `authorIds` list (e.g. a "Following" feed query) down to
 * only the authors `viewerUserId` may actually see. A single joined query
 * rather than N calls to the single-author check above — this can be
 * called with up to MAX_AUTHOR_IDS (200, see contentSchemas.ts) entries at
 * once, so an N+1 pattern here would mean up to 200 extra round trips per
 * feed request.
 */
export async function getPrivateLockedAuthorIds(authorIds: string[], viewerUserId: string): Promise<Set<string>> {
  if (authorIds.length === 0) return new Set();

  const result = await pool.query<{ user_id: string }>(
    `SELECT u.user_id
     FROM users u
     WHERE u.user_id = ANY($1::text[])
       AND u.user_id <> $2
       AND u.is_private = true
       AND NOT EXISTS (SELECT 1 FROM follows f WHERE f.follower_id = $2 AND f.followee_id = u.user_id)`,
    [authorIds, viewerUserId],
  );
  return new Set(result.rows.map((row) => row.user_id));
}

/**
 * Shared author-filtering decision for pulsePostsService.ts/
 * sparksService.ts/vibesService.ts's list functions — one function so the
 * three content types can't drift out of sync on this logic.
 *
 * - No `authorIds` filter (a true general/unfiltered feed): returns
 *   `includeAuthorIds: null` (no author restriction) and
 *   `excludeAuthorIds` = blocked (either direction) UNION muted authors —
 *   Private Account content is deliberately NOT excluded here (see
 *   isPrivateAndLockedForViewer's doc comment — that gating only applies
 *   to a single-author-targeted query, so a private author's post simply
 *   isn't filtered out of a feed a viewer already has SOME other reason to
 *   see it in, e.g. this app's Following tab always supplies only
 *   already-followed authorIds and never hits this branch at all).
 * - `authorIds` present (an author-filtered query, e.g. viewing one
 *   profile's grid, or a "Following" tab feed): returns `excludeAuthorIds:
 *   []` (filtering already happened via `includeAuthorIds`) and
 *   `includeAuthorIds` = the requested list with blocked-either-direction
 *   AND private-and-not-followed authors removed. An empty resulting
 *   array is valid (the query then correctly returns zero rows via
 *   `= ANY($n)` on an empty array) — contentRegistry.ts separately checks
 *   isPrivateAndLockedForViewer for the exact single-author case to decide
 *   whether to report `isPrivateAndLocked: true` back to the caller.
 */
export interface ContentAuthorFilter {
  includeAuthorIds: string[] | null;
  excludeAuthorIds: string[];
}

export async function resolveContentAuthorFilter(requestedAuthorIds: string[] | null, viewerUserId: string): Promise<ContentAuthorFilter> {
  if (requestedAuthorIds === null) {
    const excludeAuthorIds = await getContentFeedExclusionIds(viewerUserId, { includeMuted: true });
    return { includeAuthorIds: null, excludeAuthorIds };
  }

  const [blockedIds, privateLockedIds] = await Promise.all([
    getContentFeedExclusionIds(viewerUserId, { includeMuted: false }),
    getPrivateLockedAuthorIds(requestedAuthorIds, viewerUserId),
  ]);
  const blockedSet = new Set(blockedIds);
  const includeAuthorIds = requestedAuthorIds.filter((id) => !blockedSet.has(id) && !privateLockedIds.has(id));
  return { includeAuthorIds, excludeAuthorIds: [] };
}

// -----------------------------------------------------------------------------
// Shared "can this viewer see this author's content?" check (fix round 1:
// SET-B08, PUL-B17/18/19, SPK-B22, VIB-B10, IDN-B40/41/42, DIS-B03). ONE
// rule, used by every list and single-item read of Pulse posts, Sparks and
// Vibes, so the content types and the feed/link/repost paths can't drift
// apart again:
//
//   the viewer IS the author
//   OR ( no block between them in either direction
//        AND the author is not a private account the viewer doesn't follow )
//
// Before this fix the general feeds (For You, Trending, hashtag pages)
// skipped the private-account half, and the by-id routes (GET /posts/:id,
// /sparks/:id, /vibes/:id) skipped both halves.
// -----------------------------------------------------------------------------

/**
 * Appends `viewerUserId` to `params` and returns a SQL boolean expression
 * that is true iff the viewer may see content written by the row's
 * `authorColumn`. `authorColumn` defaults to the unqualified
 * `author_user_id`, so callers that later re-alias their WHERE clause (the
 * Trending queries rewrite `author_user_id` to `pp.author_user_id` /
 * `vv.author_user_id`) keep working. The sub-selects use their own aliases
 * (`vbu`, `vpu`, `vpf`) and none of those tables has an `author_user_id`
 * column, so the unqualified name always resolves to the outer row.
 */
export function appendViewerCanSeeAuthorCondition(params: unknown[], viewerUserId: string, authorColumn = "author_user_id"): string {
  params.push(viewerUserId);
  const viewer = `$${params.length}`;
  return `(${authorColumn} = ${viewer} OR (
    NOT EXISTS (
      SELECT 1 FROM blocked_users vbu
      WHERE (vbu.blocker_id = ${viewer} AND vbu.blocked_id = ${authorColumn})
         OR (vbu.blocker_id = ${authorColumn} AND vbu.blocked_id = ${viewer})
    )
    AND NOT EXISTS (
      SELECT 1 FROM users vpu
      WHERE vpu.user_id = ${authorColumn}
        AND vpu.is_private = true
        AND NOT EXISTS (SELECT 1 FROM follows vpf WHERE vpf.follower_id = ${viewer} AND vpf.followee_id = vpu.user_id)
    )
  ))`;
}

/**
 * Single-author form of the same rule, for code paths that already hold
 * an author id (repost create, followers/following lists, portfolio).
 * Same result as appendViewerCanSeeAuthorCondition for that author.
 */
export async function canViewerSeeAuthorContent(viewerUserId: string, authorUserId: string): Promise<boolean> {
  if (viewerUserId === authorUserId) return true;
  if (await areBlockedEitherDirection(viewerUserId, authorUserId)) return false;
  return !(await isPrivateAndLockedForViewer(authorUserId, viewerUserId));
}
