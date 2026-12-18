// -----------------------------------------------------------------------------
// src/userProfileRegistry.ts
//
// Real user profile + follow graph backend. Today, main-app (a separate
// repo) fakes both of these entirely client-side with
// mockUsers/mockSocialGraph.ts and localStorage — there is no real profile
// storage or follow graph anywhere server-side before this file. This is
// the real backend that repo's profile-editing screens and follow-graph UI
// will be wired to next; it replaces what that repo currently fakes with
// mock data, same "signaling side, done; not yet consumed by main-app"
// posture as every other phase in this repo's CLAUDE.md.
//
// Routes (all requireJwtAuth — accessToken-only, same single checkpoint
// every other authenticated route in this repo uses):
//   GET    /users/me                    — the caller's own profile, or a
//     default shape (hasProfile: false) if they've never saved one.
//   PATCH  /users/me                    — upsert. Body: {displayName?,
//     username?, bio?, avatarUrl?, coverUrl?, location?, links?,
//     dateOfBirth?}, at least one required. 409 if username is already
//     taken by someone else. Feature: real Age Filter (Orbit) —
//     `dateOfBirth` is a genuinely sensitive, WRITE-ONLY field: accepted
//     and persisted here, but never returned by this route (or any other
//     read route in this file) — see userProfileService.ts's
//     UpdateProfileInput doc comment.
//   GET    /users/me/verification-status — Feature: real Account
//     Verification. {isVerified, emailVerified, phoneVerified}, derived
//     live from the caller's own real Cognito email/phone verification
//     attributes — see that route's own doc comment for the "honest
//     signal, not real KYC" framing.
//   PATCH  /users/me/mood                — Connect real-features pass:
//     real mood status. Body: {mood}. Pushes a live user-mood-updated
//     WS event to every connected conversation partner.
//   GET    /users/:userId/mood           — a specific person's current
//     real mood ({mood, moodUpdatedAt}).
//   GET    /users/:username             — profile lookup by username (for
//     viewing someone else's profile). 404 if no one has saved that
//     username. Phase 8B follow-up: on a successful, non-self lookup,
//     also records a real profile view (userStatsService.ts's
//     recordProfileView, deduped per (viewer, target) pair over a
//     rolling 24h — see migration 1734800000000's doc comment) —
//     the real trigger user_stats.profile_views was left waiting for.
//   POST   /follows/:userId             — follow, OR request to follow.
//     Idempotent (already following is a 200, not an error — see
//     worldsService.ts's joinWorld isRejoin precedent). 404 if the target
//     has no saved profile yet (see userProfileService.ts's createFollow
//     doc comment for why that's the only "does this user exist" signal
//     available here). 400 on a self-follow attempt. Fix: Private Account
//     approval-gating — PRIVATE ACCOUNTS REQUIRE THE TARGET'S APPROVAL
//     BEFORE A FOLLOWER RELATIONSHIP IS CREATED. This matches this app's
//     Worlds (world_join_requests) and message-request (message_requests)
//     patterns for consistency — see userProfileService.ts's
//     followOrRequestFollow doc comment for the exact branch logic. A
//     follow against a private, not-yet-followed target creates a
//     `follow_requests` row and returns `{status: "pending"}` instead of
//     `{isFollowing: true}`, so the client can render "Requested" rather
//     than "Following". A follow against a NON-private target is
//     unaffected — still instant, exactly as before this fix.
//   DELETE /follows/:userId             — unfollow. Idempotent (not
//     currently following is still a 200).
//   GET    /users/:userId/followers     — paginated (limit/offset, same
//     lenient-clamp convention as GET /notifications), the users who
//     follow :userId.
//   GET    /users/:userId/following     — same shape, the other direction.
//   GET    /users/:userId/follow-status — {isFollowing, isFollowedBy} for
//     the relationship between the caller and :userId.
//   GET    /follow-requests/pending     — the caller's own incoming
//     pending follow requests (a "Follow Requests" inbox), mirroring
//     Worlds' pending-join-requests UI pattern.
//   POST   /follow-requests/:requestId/approve — target-only. Creates the
//     real `follows` row (this is the point where the requester actually
//     starts following) and marks the request approved.
//   POST   /follow-requests/:requestId/deny    — target-only. Marks
//     denied, no follow relationship created.
//
// `/users/me` is registered BEFORE `/users/:username` so the literal "me"
// path always wins over the username param route for a GET on that exact
// path — both are 2-segment GET routes and Express resolves same-shape
// conflicts by registration order.
// -----------------------------------------------------------------------------

import { Router } from "express";
import { pool } from "./db/pool.js";
import type { NextFunction, Request, Response } from "express";
import { config } from "./config.js";
import { requireJwtAuth } from "./middleware/requireJwtAuth.js";
import { TokenBucketRateLimiter } from "./ratelimit/tokenBucket.js";
import { logInfo, logWarn, logAudit, logError } from "./logger.js";
import { sendValidationError } from "./utils/httpResponse.js";
import {
  userIdParamSchema,
  usernameParamSchema,
  updateProfileSchema,
  paginationQuerySchema,
  followRequestIdParamSchema,
  updateMoodSchema,
  lookupUsersSchema,
} from "./validators/userProfileSchemas.js";
import {
  RESERVED_USERNAMES,
  getOwnProfile,
  getOwnAgeStatus,
  getProfileByUsername,
  upsertProfile,
  removeFollow,
  getFollowStatus,
  getFollowCounts,
  listFollowers,
  listFollowing,
  followOrRequestFollow,
  listPendingFollowRequests,
  respondToFollowRequest,
  updateMood,
  getMood,
  lookupUserSummaries,
  findRenamedUsername,
} from "./services/userProfileService.js";
import { createNotification } from "./services/notificationsService.js";
import { recordProfileView, getProfileViewsByDay } from "./services/userStatsService.js";
import { areBlockedEitherDirection, isPrivateAndLockedForViewer } from "./services/privacyService.js";
import { listPeopleAlsoFollow } from "./services/alsoFollowService.js";
import { getCognitoVerificationStatus } from "./services/cognitoAdminService.js";
import { updateOrbitVerifiedFlag } from "./services/orbitService.js";
import { listConversationPartnerUserIds, shareAnyConversation } from "./services/conversationsService.js";
import { pushToUser } from "./redis/userNotify.js";
import { userProfileRequestsTotal, followsRequestsTotal, profileViewsRecordedTotal } from "./metrics/definitions.js";

const profileReadLimiter = new TokenBucketRateLimiter("http-user-profile-read");
const profileWriteLimiter = new TokenBucketRateLimiter("http-user-profile-write");
const verificationStatusLimiter = new TokenBucketRateLimiter("http-user-verification-status");
const PROFILE_READ_RATE_LIMIT = config.userProfileRateLimits.read;
const PROFILE_WRITE_RATE_LIMIT = config.userProfileRateLimits.write;
const VERIFICATION_STATUS_RATE_LIMIT = config.userProfileRateLimits.verificationStatus;

const followsReadLimiter = new TokenBucketRateLimiter("http-follows-read");
const followsWriteLimiter = new TokenBucketRateLimiter("http-follows-write");
const FOLLOWS_READ_RATE_LIMIT = config.followsRateLimits.read;
const FOLLOWS_WRITE_RATE_LIMIT = config.followsRateLimits.write;

// Fix: Private Account approval-gating — see FollowRequestsRateLimitConfig's
// doc comment (config.ts) for why this is one shared bucket, not a
// create/manage pair.
const followRequestsManageLimiter = new TokenBucketRateLimiter("http-follow-requests-manage");
const FOLLOW_REQUESTS_MANAGE_RATE_LIMIT = config.followRequestsRateLimits.manage;

const userProfileRouter = Router();

function profileRateLimited(res: Response, action: string): void {
  userProfileRequestsTotal.inc({ action, outcome: "rate_limited" });
  res.status(429).json({ success: false, error: "Too many requests. Try again later." });
}

function followsRateLimited(res: Response, action: string): void {
  followsRequestsTotal.inc({ action, outcome: "rate_limited" });
  res.status(429).json({ success: false, error: "Too many requests. Try again later." });
}

userProfileRouter.get("/users/me", requireJwtAuth, (req: Request, res: Response, next: NextFunction) => {
  const callerUserId = req.authUser!.userId;

  (async () => {
    const allowed = await profileReadLimiter.consume(callerUserId, PROFILE_READ_RATE_LIMIT);
    if (!allowed) {
      logWarn("Own profile read rate limited", { callerUserId });
      profileRateLimited(res, "get_me");
      return;
    }

    const [profile, counts, ageStatus] = await Promise.all([
      getOwnProfile(callerUserId),
      getFollowCounts(callerUserId),
      getOwnAgeStatus(callerUserId),
    ]);
    userProfileRequestsTotal.inc({ action: "get_me", outcome: "success" });
    // Real follower/following counts, so the Identity screen never has to guess.
    // Fix round 4 (JRN-B48): hasDateOfBirth / isMinor let every device show
    // the right age notice without the date itself ever being sent back.
    res.status(200).json({
      success: true,
      profile: { ...profile, followerCount: counts.followerCount, followingCount: counts.followingCount, ...ageStatus },
    });
  })().catch(next);
});

// GET /users/me/username-available?username=x — real check (is anyone else
// using it?), without counting as a profile view the way GET /users/:username does.
userProfileRouter.get("/users/me/username-available", requireJwtAuth, (req: Request, res: Response, next: NextFunction) => {
  const raw = typeof req.query.username === "string" ? req.query.username.trim().replace(/^@/, "") : "";
  if (!/^[a-zA-Z0-9_]{3,30}$/.test(raw)) {
    res.status(200).json({ success: true, available: false, reason: "Use 3-30 letters, numbers or _" });
    return;
  }
  const callerUserId = req.authUser!.userId;
  (async () => {
    const allowed = await profileReadLimiter.consume(callerUserId, PROFILE_READ_RATE_LIMIT);
    if (!allowed) {
      profileRateLimited(res, "username_available");
      return;
    }
    const existing = await getProfileByUsername(raw.toLowerCase());
    if (!existing && RESERVED_USERNAMES.has(raw.toLowerCase())) {
      res.status(200).json({ success: true, available: false, reason: "That username isn't available" });
      return;
    }
    const available = !existing || existing.userId === callerUserId;
    res.status(200).json({ success: true, available, reason: available ? undefined : "That username is taken" });
  })().catch(next);
});

userProfileRouter.patch("/users/me", requireJwtAuth, (req: Request, res: Response, next: NextFunction) => {
  const bodyParsed = updateProfileSchema.safeParse(req.body);
  if (!bodyParsed.success) {
    sendValidationError(res, bodyParsed.error.issues[0]?.message ?? "Invalid request body");
    return;
  }
  const callerUserId = req.authUser!.userId;

  (async () => {
    const allowed = await profileWriteLimiter.consume(callerUserId, PROFILE_WRITE_RATE_LIMIT);
    if (!allowed) {
      logWarn("Profile update rate limited", { callerUserId });
      profileRateLimited(res, "update_me");
      return;
    }

    const result = await upsertProfile(callerUserId, bodyParsed.data);
    if (result.outcome === "dob_locked") {
      userProfileRequestsTotal.inc({ action: "update_me", outcome: "dob_locked" });
      logAudit("date_of_birth_change_refused", { actorUserId: callerUserId }, false);
      res.status(409).json({
        success: false,
        code: "DOB_LOCKED",
        error: "Your date of birth is already saved and can't be changed here. Contact support if it's wrong.",
      });
      return;
    }
    if (result.outcome === "reserved_username") {
      userProfileRequestsTotal.inc({ action: "update_me", outcome: "invalid" });
      res.status(400).json({ success: false, code: "USERNAME_RESERVED", error: `The username '${bodyParsed.data.username}' isn't available.` });
      return;
    }
    if (result.outcome === "bad_media_url") {
      userProfileRequestsTotal.inc({ action: "update_me", outcome: "invalid" });
      res.status(400).json({ success: false, code: "BAD_MEDIA_URL", error: "Profile photos and covers must be uploaded through the app." });
      return;
    }
    if (result.outcome === "conflict") {
      userProfileRequestsTotal.inc({ action: "update_me", outcome: "conflict" });
      res.status(409).json({ success: false, error: `Username '${bodyParsed.data.username}' is already taken.` });
      return;
    }

    logInfo("Profile updated", { callerUserId });
    logAudit("profile_updated", { actorUserId: callerUserId }, true);
    userProfileRequestsTotal.inc({ action: "update_me", outcome: "success" });
    res.status(200).json({ success: true, profile: result.profile });
  })().catch(next);
});

// -----------------------------------------------------------------------------
// Connect real-features pass — real mood status.
//
// PATCH /users/me/mood: {mood}. On a genuine update, pushes a real
// `user-mood-updated` WS event to every OTHER user this caller shares a
// conversation with who is currently connected (pushToUser itself no-ops
// for anyone who isn't). GET /users/:userId/mood: fetches a specific
// person's current real mood (e.g. opening a chat thread and needing their
// status immediately, not waiting for the next WS push). Both reuse
// `userProfileRateLimits.read`/`.write` — mood is just another
// profile-adjacent action, same magnitude/abuse profile as the rest of
// this file, so no dedicated new rate-limit bucket was introduced.
// -----------------------------------------------------------------------------

userProfileRouter.patch("/users/me/mood", requireJwtAuth, (req: Request, res: Response, next: NextFunction) => {
  const bodyParsed = updateMoodSchema.safeParse(req.body);
  if (!bodyParsed.success) {
    sendValidationError(res, bodyParsed.error.issues[0]?.message ?? "Invalid request body");
    return;
  }
  const callerUserId = req.authUser!.userId;
  const { mood } = bodyParsed.data;

  (async () => {
    const allowed = await profileWriteLimiter.consume(callerUserId, PROFILE_WRITE_RATE_LIMIT);
    if (!allowed) {
      logWarn("Mood update rate limited", { callerUserId });
      profileRateLimited(res, "update_mood");
      return;
    }

    const result = await updateMood(callerUserId, mood);

    // Real-time delivery — every OTHER user sharing a conversation with the
    // caller, not just one peer (a group conversation partner should see
    // this too). Fire-and-forget: this must never delay or fail the
    // caller's own response, the same posture server.ts's
    // maybeNotifyNewMessage already established for chat-triggered pushes.
    void (async () => {
      try {
        const partnerIds = await listConversationPartnerUserIds(callerUserId);
        await Promise.all(
          partnerIds.map((partnerId) => pushToUser(partnerId, { type: "user-mood-updated", userId: callerUserId, mood: result.mood })),
        );
      } catch (err) {
        logError("Failed to push user-mood-updated to conversation partners", {
          callerUserId,
          message: err instanceof Error ? err.message : String(err),
        });
      }
    })();

    logAudit("mood_updated", { actorUserId: callerUserId }, true);
    userProfileRequestsTotal.inc({ action: "update_mood", outcome: "success" });
    res.status(200).json({ success: true, mood: result.mood, moodUpdatedAt: result.moodUpdatedAt });
  })().catch(next);
});

userProfileRouter.get("/users/:userId/mood", requireJwtAuth, (req: Request, res: Response, next: NextFunction) => {
  const paramsParsed = userIdParamSchema.safeParse(req.params);
  if (!paramsParsed.success) {
    sendValidationError(res, "Invalid userId");
    return;
  }
  const { userId } = paramsParsed.data;
  const callerUserId = req.authUser!.userId;

  (async () => {
    const allowed = await profileReadLimiter.consume(callerUserId, PROFILE_READ_RATE_LIMIT);
    if (!allowed) {
      logWarn("Mood read rate limited", { userId, callerUserId });
      profileRateLimited(res, "get_mood");
      return;
    }

    // Real Privacy & Safety backend — same block gate as every other
    // user-observable surface in this repo (a blocked party shouldn't be
    // able to see the other's current status any more than they can
    // message or follow them).
    if (userId !== callerUserId && (await areBlockedEitherDirection(callerUserId, userId))) {
      userProfileRequestsTotal.inc({ action: "get_mood", outcome: "forbidden" });
      res.status(403).json({ success: false, code: "USER_BLOCKED", error: "You cannot view this user's mood." });
      return;
    }

    // Mood is only for people you chat with (the same people who get the
    // live mood push), not for anyone who knows a userId.
    if (userId !== callerUserId && !(await shareAnyConversation(callerUserId, userId))) {
      userProfileRequestsTotal.inc({ action: "get_mood", outcome: "forbidden" });
      res.status(403).json({ success: false, code: "NOT_A_CONTACT", error: "You can only see the mood of people you chat with." });
      return;
    }

    const result = await getMood(userId);
    userProfileRequestsTotal.inc({ action: "get_mood", outcome: "success" });
    res.status(200).json({ success: true, userId, mood: result.mood, moodUpdatedAt: result.moodUpdatedAt });
  })().catch(next);
});

// -----------------------------------------------------------------------------
// Feature: real Account Verification (via existing Cognito status).
//
// This is intentionally a LIGHTWEIGHT, HONEST "verified contact info"
// signal — `isVerified: true` means the caller has confirmed at least one
// of their email or phone number with Cognito (a real, already-established
// fact this app's own signup/login flow already produces) — NOT a full
// identity/KYC verification system (no government ID, no liveness check,
// no manual review). Building real identity verification would be a much
// larger, separate future project if this app ever needs it; this route
// reuses the Cognito integration this repo already has
// (cognitoAdminService.ts) rather than inventing a new one.
//
// A lookup failure (network hiccup, or a sub that somehow doesn't resolve
// to exactly one real Cognito user — should not happen for an
// already-JWT-verified caller) fails CLOSED to `isVerified: false`, never
// silently reports verified.
// -----------------------------------------------------------------------------

userProfileRouter.get("/users/me/verification-status", requireJwtAuth, (req: Request, res: Response, next: NextFunction) => {
  const callerUserId = req.authUser!.userId;

  (async () => {
    const allowed = await verificationStatusLimiter.consume(callerUserId, VERIFICATION_STATUS_RATE_LIMIT);
    if (!allowed) {
      logWarn("Verification status read rate limited", { callerUserId });
      profileRateLimited(res, "verification_status");
      return;
    }

    const status = await getCognitoVerificationStatus(callerUserId);
    const emailVerified = status?.emailVerified ?? false;
    const phoneVerified = status?.phoneVerified ?? false;
    const isVerified = emailVerified || phoneVerified;

    // Best-effort: also refresh this caller's Orbit "verified" badge right
    // now, rather than waiting for their next Orbit profile edit — see
    // orbitService.ts's updateOrbitVerifiedFlag doc comment. A no-op if
    // they have no Orbit profile at all; any failure here is logged, never
    // allowed to fail this route's own response (the caller's own
    // verification-status read has already succeeded by this point).
    updateOrbitVerifiedFlag(callerUserId, isVerified).catch((err) => {
      logWarn("Failed to refresh Orbit verified flag from verification-status check", {
        callerUserId,
        error: err instanceof Error ? err.message : String(err),
      });
    });

    userProfileRequestsTotal.inc({ action: "verification_status", outcome: "success" });
    res.status(200).json({ success: true, isVerified, emailVerified, phoneVerified });
  })().catch(next);
});

userProfileRouter.get(
  "/users/:userId/followers",
  requireJwtAuth,
  (req: Request, res: Response, next: NextFunction) => {
    const paramsParsed = userIdParamSchema.safeParse(req.params);
    if (!paramsParsed.success) {
      sendValidationError(res, "Invalid userId");
      return;
    }
    const queryParsed = paginationQuerySchema.safeParse(req.query);
    if (!queryParsed.success) {
      sendValidationError(res, "Invalid limit/offset");
      return;
    }
    const { userId } = paramsParsed.data;
    const callerUserId = req.authUser!.userId;

    (async () => {
      const allowed = await followsReadLimiter.consume(callerUserId, FOLLOWS_READ_RATE_LIMIT);
      if (!allowed) {
        logWarn("Followers list rate limited", { userId, callerUserId });
        followsRateLimited(res, "followers_list");
        return;
      }

      // Fix round 1 (IDN-B40): people who blocked you (or whom you
      // blocked) can't read your lists at all, and a private account's
      // lists are only for its approved followers.
      if (userId !== callerUserId) {
        if (await areBlockedEitherDirection(callerUserId, userId)) {
          followsRequestsTotal.inc({ action: "followers_list", outcome: "not_found" });
          res.status(404).json({ success: false, error: "User not found." });
          return;
        }
        if (await isPrivateAndLockedForViewer(userId, callerUserId)) {
          followsRequestsTotal.inc({ action: "followers_list", outcome: "success" });
          res.status(200).json({ success: true, followers: [], isPrivateAndLocked: true });
          return;
        }
      }

      const followers = await listFollowers(userId, queryParsed.data);
      followsRequestsTotal.inc({ action: "followers_list", outcome: "success" });
      res.status(200).json({ success: true, followers });
    })().catch(next);
  },
);

// Low round 4 (IDN-B17): accounts this person's followers also follow.
userProfileRouter.get(
  "/users/:userId/also-follow",
  requireJwtAuth,
  (req: Request, res: Response, next: NextFunction) => {
    const paramsParsed = userIdParamSchema.safeParse(req.params);
    if (!paramsParsed.success) {
      sendValidationError(res, "Invalid userId");
      return;
    }
    const { userId } = paramsParsed.data;
    const callerUserId = req.authUser!.userId;
    (async () => {
      if (!(await followsReadLimiter.consume(callerUserId, FOLLOWS_READ_RATE_LIMIT))) {
        followsRateLimited(res, "followers_list");
        return;
      }
      if (userId !== callerUserId) {
        if (await areBlockedEitherDirection(callerUserId, userId)) {
          res.status(404).json({ success: false, error: "User not found." });
          return;
        }
        if (await isPrivateAndLockedForViewer(userId, callerUserId)) {
          res.status(200).json({ success: true, people: [], isPrivateAndLocked: true });
          return;
        }
      }
      res.status(200).json({ success: true, people: await listPeopleAlsoFollow(userId, callerUserId) });
    })().catch(next);
  },
);

userProfileRouter.get(
  "/users/:userId/following",
  requireJwtAuth,
  (req: Request, res: Response, next: NextFunction) => {
    const paramsParsed = userIdParamSchema.safeParse(req.params);
    if (!paramsParsed.success) {
      sendValidationError(res, "Invalid userId");
      return;
    }
    const queryParsed = paginationQuerySchema.safeParse(req.query);
    if (!queryParsed.success) {
      sendValidationError(res, "Invalid limit/offset");
      return;
    }
    const { userId } = paramsParsed.data;
    const callerUserId = req.authUser!.userId;

    (async () => {
      const allowed = await followsReadLimiter.consume(callerUserId, FOLLOWS_READ_RATE_LIMIT);
      if (!allowed) {
        logWarn("Following list rate limited", { userId, callerUserId });
        followsRateLimited(res, "following_list");
        return;
      }

      // Fix round 1 (IDN-B40): people who blocked you (or whom you
      // blocked) can't read your lists at all, and a private account's
      // lists are only for its approved followers.
      if (userId !== callerUserId) {
        if (await areBlockedEitherDirection(callerUserId, userId)) {
          followsRequestsTotal.inc({ action: "following_list", outcome: "not_found" });
          res.status(404).json({ success: false, error: "User not found." });
          return;
        }
        if (await isPrivateAndLockedForViewer(userId, callerUserId)) {
          followsRequestsTotal.inc({ action: "following_list", outcome: "success" });
          res.status(200).json({ success: true, following: [], isPrivateAndLocked: true });
          return;
        }
      }

      const following = await listFollowing(userId, queryParsed.data);
      followsRequestsTotal.inc({ action: "following_list", outcome: "success" });
      res.status(200).json({ success: true, following });
    })().catch(next);
  },
);

userProfileRouter.get(
  "/users/:userId/follow-status",
  requireJwtAuth,
  (req: Request, res: Response, next: NextFunction) => {
    const paramsParsed = userIdParamSchema.safeParse(req.params);
    if (!paramsParsed.success) {
      sendValidationError(res, "Invalid userId");
      return;
    }
    const { userId } = paramsParsed.data;
    const callerUserId = req.authUser!.userId;

    (async () => {
      const allowed = await followsReadLimiter.consume(callerUserId, FOLLOWS_READ_RATE_LIMIT);
      if (!allowed) {
        logWarn("Follow-status read rate limited", { userId, callerUserId });
        followsRateLimited(res, "follow_status");
        return;
      }

      const status = await getFollowStatus(callerUserId, userId);
      followsRequestsTotal.inc({ action: "follow_status", outcome: "success" });
      res.status(200).json({ success: true, ...status });
    })().catch(next);
  },
);

/**
 * Medium round 10 (IDN-B02): POST /users/follow-status/batch
 * { userIds: string[] (1-100) } → { statuses: { [userId]: {isFollowing, isFollowedBy} } }.
 * One call for a whole list of suggested people instead of one call each,
 * which used to run into the rate limit and show wrong Follow buttons.
 */
userProfileRouter.post("/users/follow-status/batch", requireJwtAuth, (req: Request, res: Response, next: NextFunction) => {
  const bodyParsed = lookupUsersSchema.safeParse(req.body);
  if (!bodyParsed.success) {
    sendValidationError(res, bodyParsed.error.issues[0]?.message ?? "Invalid request body");
    return;
  }
  const callerUserId = req.authUser!.userId;
  const ids = [...new Set(bodyParsed.data.userIds)];

  (async () => {
    const allowed = await followsReadLimiter.consume(callerUserId, FOLLOWS_READ_RATE_LIMIT);
    if (!allowed) {
      logWarn("Follow-status batch read rate limited", { callerUserId });
      followsRateLimited(res, "follow_status");
      return;
    }
    const result = await pool.query<{ user_id: string; is_following: boolean; is_followed_by: boolean; is_requested: boolean }>(
      `SELECT u.id AS user_id,
              EXISTS(SELECT 1 FROM follows WHERE follower_id = $1 AND followee_id = u.id) AS is_following,
              EXISTS(SELECT 1 FROM follows WHERE follower_id = u.id AND followee_id = $1) AS is_followed_by,
              EXISTS(SELECT 1 FROM follow_requests WHERE requester_id = $1 AND target_id = u.id AND status = 'pending') AS is_requested
       FROM unnest($2::text[]) AS u(id)`,
      [callerUserId, ids],
    );
    const statuses: Record<string, { isFollowing: boolean; isFollowedBy: boolean; isRequested: boolean }> = {};
    for (const r of result.rows) statuses[r.user_id] = { isFollowing: r.is_following, isFollowedBy: r.is_followed_by, isRequested: r.is_requested };
    followsRequestsTotal.inc({ action: "follow_status", outcome: "success" });
    res.status(200).json({ success: true, statuses });
  })().catch(next);
});

/**
 * POST /users/lookup — { userIds: string[] (1-100) } → public display info
 * (username, displayName, avatarUrl) for each id that has a profile. Lets
 * feeds show real author names instead of "Member #xxxxxx" placeholders.
 * Blocked users (either direction) are left out, same as their content.
 */
userProfileRouter.post("/users/lookup", requireJwtAuth, (req: Request, res: Response, next: NextFunction) => {
  const bodyParsed = lookupUsersSchema.safeParse(req.body);
  if (!bodyParsed.success) {
    sendValidationError(res, bodyParsed.error.issues[0]?.message ?? "Invalid request body");
    return;
  }
  const callerUserId = req.authUser!.userId;

  (async () => {
    const allowed = await profileReadLimiter.consume(callerUserId, PROFILE_READ_RATE_LIMIT);
    if (!allowed) {
      profileRateLimited(res, "lookup");
      return;
    }
    const summaries = await lookupUserSummaries(bodyParsed.data.userIds);
    const visible: typeof summaries = [];
    for (const s of summaries) {
      if (s.userId !== callerUserId && (await areBlockedEitherDirection(callerUserId, s.userId))) continue;
      visible.push(s);
    }
    userProfileRequestsTotal.inc({ action: "lookup", outcome: "success" });
    res.status(200).json({ success: true, users: visible });
  })().catch(next);
});

// Improvements round 8 (IDN-I15): your own profile views per day, last 7
// (or up to 30) days, oldest first.
userProfileRouter.get("/users/me/profile-views", requireJwtAuth, (req: Request, res: Response, next: NextFunction) => {
  const callerUserId = req.authUser!.userId;
  const rawDays = Number(typeof req.query.days === "string" ? req.query.days : "7");
  const days = Number.isFinite(rawDays) ? Math.min(Math.max(Math.floor(rawDays), 1), 30) : 7;
  (async () => {
    if (!(await profileReadLimiter.consume(callerUserId, PROFILE_READ_RATE_LIMIT))) {
      profileRateLimited(res, "profile_views_by_day");
      return;
    }
    const byDay = await getProfileViewsByDay(callerUserId, days);
    userProfileRequestsTotal.inc({ action: "profile_views_by_day", outcome: "success" });
    res.status(200).json({ success: true, days: byDay });
  })().catch(next);
});

// Improvements round 8 (IDN-I13): the short "about" line a visitor sees —
// when they joined, their city and the languages they chose to show, and
// how many public Worlds you are both in. A private account you don't
// follow shows only the month they joined.
userProfileRouter.get("/users/:userId/intro", requireJwtAuth, (req: Request, res: Response, next: NextFunction) => {
  const paramsParsed = userIdParamSchema.safeParse(req.params);
  if (!paramsParsed.success) {
    sendValidationError(res, "Invalid userId");
    return;
  }
  const { userId } = paramsParsed.data;
  const callerUserId = req.authUser!.userId;
  (async () => {
    if (!(await profileReadLimiter.consume(callerUserId, PROFILE_READ_RATE_LIMIT))) {
      profileRateLimited(res, "get_intro");
      return;
    }
    if (userId !== callerUserId && (await areBlockedEitherDirection(callerUserId, userId))) {
      res.status(404).json({ success: false, error: "No user found." });
      return;
    }
    const u = await pool.query<{ created_at: Date; location: string | null; is_private: boolean; app_settings: { profileLanguages?: unknown } | null }>(
      `SELECT created_at, location, is_private, app_settings FROM users WHERE user_id = $1`,
      [userId],
    );
    const row = u.rows[0];
    if (!row) {
      res.status(404).json({ success: false, error: "No user found." });
      return;
    }
    const joinedAt = new Date(row.created_at).toISOString();
    if (userId !== callerUserId && (await isPrivateAndLockedForViewer(userId, callerUserId))) {
      res.status(200).json({ success: true, intro: { joinedAt, city: null, languages: [], worldsInCommon: 0 } });
      return;
    }
    const city = row.location ? row.location.split(",")[0].trim() || null : null;
    const rawLangs = row.app_settings?.profileLanguages;
    const languages = Array.isArray(rawLangs) ? rawLangs.filter((l): l is string => typeof l === "string").slice(0, 5) : [];
    let worldsInCommon = 0;
    if (userId !== callerUserId) {
      const w = await pool.query<{ n: string }>(
        `SELECT count(*) AS n FROM world_members a
           JOIN world_members b ON b.world_id = a.world_id AND b.user_id = $2
           JOIN worlds w ON w.world_id = a.world_id AND NOT w.is_private
          WHERE a.user_id = $1`,
        [callerUserId, userId],
      );
      worldsInCommon = Number(w.rows[0]?.n ?? 0);
    }
    res.status(200).json({ success: true, intro: { joinedAt, city, languages, worldsInCommon } });
  })().catch(next);
});

userProfileRouter.get("/users/:username", requireJwtAuth, (req: Request, res: Response, next: NextFunction) => {
  const paramsParsed = usernameParamSchema.safeParse(req.params);
  if (!paramsParsed.success) {
    sendValidationError(res, "Invalid username");
    return;
  }
  const { username } = paramsParsed.data;
  const callerUserId = req.authUser!.userId;

  (async () => {
    const allowed = await profileReadLimiter.consume(callerUserId, PROFILE_READ_RATE_LIMIT);
    if (!allowed) {
      logWarn("Profile-by-username read rate limited", { username, callerUserId });
      profileRateLimited(res, "get_by_username");
      return;
    }

    const profile = await getProfileByUsername(username);
    if (!profile) {
      // Improvements round 8 (SET-I02): an old username (changed in the last
      // 90 days, and not taken by anyone since) points to the new one, so
      // old links and QR codes still work. Blocks still hide everything.
      const renamed = await findRenamedUsername(username);
      if (renamed && (renamed.userId === callerUserId || !(await areBlockedEitherDirection(callerUserId, renamed.userId)))) {
        userProfileRequestsTotal.inc({ action: "get_by_username", outcome: "renamed" });
        res.status(404).json({ success: false, code: "USERNAME_CHANGED", movedTo: renamed.username, error: `This person changed their username to @${renamed.username}.` });
        return;
      }
    }
    // Improvements round 8 (SET-I03): someone YOU blocked shows as a small
    // "Blocked" page with an Unblock button (name only, nothing else), so you
    // can undo it from their profile. Only your own block counts here; if
    // they blocked you, it stays "not found" below.
    if (profile && profile.userId !== callerUserId) {
      const mine = await pool.query(`SELECT 1 FROM blocked_users WHERE blocker_id = $1 AND blocked_id = $2`, [callerUserId, profile.userId]);
      if ((mine.rowCount ?? 0) > 0) {
        userProfileRequestsTotal.inc({ action: "get_by_username", outcome: "blocked_by_me" });
        res.status(200).json({
          success: true,
          profile: { userId: profile.userId, hasProfile: profile.hasProfile, displayName: profile.displayName, username: profile.username, avatarUrl: null },
          isPrivateAndLocked: true,
          blockedByMe: true,
          followerCount: 0,
          followingCount: 0,
        });
        return;
      }
    }
    // Medium round 10 (IDN-B12): a block in either direction hides the
    // profile completely, the same answer as a missing user, and no view is
    // counted.
    if (!profile || (profile.userId !== callerUserId && (await areBlockedEitherDirection(callerUserId, profile.userId)))) {
      userProfileRequestsTotal.inc({ action: "get_by_username", outcome: "not_found" });
      res.status(404).json({ success: false, error: `No user found with username '${username}'.` });
      return;
    }

    // Phase 8B follow-up — real profile-view tracking. Only counts when
    // the viewer isn't the profile owner themselves (viewing your own
    // profile shouldn't inflate your own view count); recordProfileView
    // itself is also a no-op for a self-view (defense-in-depth), but the
    // check here additionally saves a doomed round trip. Awaited
    // synchronously (unlike notificationsService.ts's fire-and-forget WS
    // push) — this is a single fast atomic UPSERT pair, not a best-effort
    // delivery to a possibly-offline device, and callers reasonably
    // expect "the profile view was returned" to mean "the view was
    // recorded" by the time this response lands. A failure here DOES
    // still surface as a 500 (via the outer .catch(next)) rather than
    // silently dropping the view — same posture as every other real
    // write in this route file.
    // Round 14 (IDN-B43): only count a view when the app says the profile
    // screen itself was opened (?view=1). Avatars, name lookups and other
    // background reads of this route used to count as profile visits.
    if (profile.userId !== callerUserId && req.query.view === "1") {
      const viewResult = await recordProfileView(callerUserId, profile.userId);
      profileViewsRecordedTotal.inc({ outcome: viewResult.counted ? "counted" : "deduped" });
    }

    // Real Privacy & Safety backend — Private Account gating. Simpler
    // "hides from non-followers, no approval step" version (see
    // privacySettingsRegistry.ts's module doc comment for why): a private,
    // not-yet-followed target's real profile fields (bio/cover/location/
    // links) are withheld entirely, replaced with a reduced, explicitly
    // flagged shape (isPrivateAndLocked: true) so the client can render a
    // "This account is private" state instead of guessing from an absent
    // field. The profile owner viewing their own profile, and anyone who
    // already follows them, always sees the real, full profile.
    if (profile.userId !== callerUserId && profile.isPrivate) {
      const followStatus = await getFollowStatus(callerUserId, profile.userId);
      if (!followStatus.isFollowing) {
        const counts = await getFollowCounts(profile.userId);
        userProfileRequestsTotal.inc({ action: "get_by_username", outcome: "success" });
        res.status(200).json({
          success: true,
          profile: {
            userId: profile.userId,
            hasProfile: profile.hasProfile,
            displayName: profile.displayName,
            username: profile.username,
            avatarUrl: profile.avatarUrl,
          },
          isPrivateAndLocked: true,
          followerCount: counts.followerCount,
          followingCount: counts.followingCount,
        });
        return;
      }
    }

    // Medium round 10 (IDN-B04): real follower counts, so the app no longer
    // counts a list that stops at 50.
    const fullCounts = await getFollowCounts(profile.userId);
    userProfileRequestsTotal.inc({ action: "get_by_username", outcome: "success" });
    res.status(200).json({ success: true, profile, isPrivateAndLocked: false, followerCount: fullCounts.followerCount, followingCount: fullCounts.followingCount });
  })().catch(next);
});

userProfileRouter.post("/follows/:userId", requireJwtAuth, (req: Request, res: Response, next: NextFunction) => {
  const paramsParsed = userIdParamSchema.safeParse(req.params);
  if (!paramsParsed.success) {
    sendValidationError(res, "Invalid userId");
    return;
  }
  const { userId: targetUserId } = paramsParsed.data;
  const followerId = req.authUser!.userId;

  if (targetUserId === followerId) {
    followsRequestsTotal.inc({ action: "follow", outcome: "invalid" });
    res.status(400).json({ success: false, error: "You cannot follow yourself." });
    return;
  }

  (async () => {
    const allowed = await followsWriteLimiter.consume(followerId, FOLLOWS_WRITE_RATE_LIMIT);
    if (!allowed) {
      logWarn("Follow rate limited", { targetUserId, followerId });
      followsRateLimited(res, "follow");
      return;
    }

    // Real Privacy & Safety backend — a block (either direction) closes
    // this off entirely, same reasoning blockUser itself uses to remove
    // an EXISTING follow: the two shouldn't be able to follow each other
    // at all while a block is in effect.
    if (await areBlockedEitherDirection(followerId, targetUserId)) {
      followsRequestsTotal.inc({ action: "follow", outcome: "invalid" });
      res.status(403).json({ success: false, code: "USER_BLOCKED", error: "You cannot follow this user." });
      return;
    }

    // Fix: Private Account approval-gating — followOrRequestFollow decides
    // whether this is an instant follow (target not private, or already
    // following) or a pending follow_requests row (target private, not yet
    // followed). See that function's own doc comment for the exact branch
    // order.
    const result = await followOrRequestFollow(followerId, targetUserId);

    if (result.outcome === "not_found") {
      followsRequestsTotal.inc({ action: "follow", outcome: "not_found" });
      res.status(404).json({ success: false, error: `User '${targetUserId}' has no saved profile yet.` });
      return;
    }

    if (result.outcome === "already_following") {
      followsRequestsTotal.inc({ action: "follow", outcome: "success" });
      res.status(200).json({ success: true, isFollowing: true, isNew: false });
      return;
    }

    if (result.outcome === "pending") {
      logInfo("Follow request created (target is private)", { targetUserId, followerId, requestId: result.request.id });
      logAudit("follow_request_created", { actorUserId: followerId, targetUserId, requestId: result.request.id }, true);
      followsRequestsTotal.inc({ action: "follow", outcome: "pending" });
      res.status(200).json({ success: true, isFollowing: false, status: "pending", request: result.request });
      return;
    }

    // Notifications completeness pass: only on a GENUINELY new follow, not
    // an idempotent re-follow of someone already followed (this route is
    // idempotent by design — see this file's own module doc comment — and
    // a repeat POST shouldn't spam the target with a second "new follower"
    // notification for a relationship that already existed). Same call
    // pattern as worldsService.ts's approveJoinRequest (the first real
    // caller of createNotification): recipientUserId is the one gaining a
    // follower, actorUserId is the follower. No contentType/contentId — a
    // follow isn't "about" a piece of content the way a reaction/comment
    // is.
    await createNotification({
      recipientUserId: targetUserId,
      actorUserId: followerId,
      type: "new_follower",
    });

    logInfo("User followed", { targetUserId, followerId, isNew: true });
    logAudit("user_followed", { targetUserId, actorUserId: followerId, isNew: true }, true);
    followsRequestsTotal.inc({ action: "follow", outcome: "success" });
    res.status(200).json({ success: true, isFollowing: true, isNew: true });
  })().catch(next);
});

userProfileRouter.delete("/follows/:userId", requireJwtAuth, (req: Request, res: Response, next: NextFunction) => {
  const paramsParsed = userIdParamSchema.safeParse(req.params);
  if (!paramsParsed.success) {
    sendValidationError(res, "Invalid userId");
    return;
  }
  const { userId: targetUserId } = paramsParsed.data;
  const followerId = req.authUser!.userId;

  (async () => {
    const allowed = await followsWriteLimiter.consume(followerId, FOLLOWS_WRITE_RATE_LIMIT);
    if (!allowed) {
      logWarn("Unfollow rate limited", { targetUserId, followerId });
      followsRateLimited(res, "unfollow");
      return;
    }

    await removeFollow(followerId, targetUserId);
    logInfo("User unfollowed", { targetUserId, followerId });
    logAudit("user_unfollowed", { targetUserId, actorUserId: followerId }, true);
    followsRequestsTotal.inc({ action: "unfollow", outcome: "success" });
    res.status(200).json({ success: true, isFollowing: false });
  })().catch(next);
});

// -----------------------------------------------------------------------------
// Fix: Private Account approval-gating — GET /follow-requests/pending,
// POST /follow-requests/:requestId/{approve,deny}
// -----------------------------------------------------------------------------

userProfileRouter.get("/follow-requests/pending", requireJwtAuth, (req: Request, res: Response, next: NextFunction) => {
  const callerUserId = req.authUser!.userId;

  (async () => {
    const allowed = await followRequestsManageLimiter.consume(callerUserId, FOLLOW_REQUESTS_MANAGE_RATE_LIMIT);
    if (!allowed) {
      logWarn("Follow requests list rate limited", { callerUserId });
      followsRateLimited(res, "follow_requests_list");
      return;
    }

    const requests = await listPendingFollowRequests(callerUserId);
    followsRequestsTotal.inc({ action: "follow_requests_list", outcome: "success" });
    res.status(200).json({ success: true, requests });
  })().catch(next);
});

function respondToFollowRequestRoute(action: "approve" | "deny") {
  return (req: Request, res: Response, next: NextFunction) => {
    const paramsParsed = followRequestIdParamSchema.safeParse(req.params);
    if (!paramsParsed.success) {
      sendValidationError(res, "Invalid requestId");
      return;
    }
    const { requestId } = paramsParsed.data;
    const callerUserId = req.authUser!.userId;
    const metricAction = action === "approve" ? "follow_request_approve" : "follow_request_deny";

    (async () => {
      const allowed = await followRequestsManageLimiter.consume(callerUserId, FOLLOW_REQUESTS_MANAGE_RATE_LIMIT);
      if (!allowed) {
        logWarn(`Follow request ${action} rate limited`, { requestId, callerUserId });
        followsRateLimited(res, metricAction);
        return;
      }

      const result = await respondToFollowRequest(requestId, callerUserId, action === "approve");

      if (result.outcome === "not_found") {
        followsRequestsTotal.inc({ action: metricAction, outcome: "not_found" });
        res.status(404).json({ success: false, error: `No follow request found with id '${requestId}'.` });
        return;
      }
      if (result.outcome === "forbidden") {
        followsRequestsTotal.inc({ action: metricAction, outcome: "forbidden" });
        res.status(403).json({ success: false, error: "You are not the target of this follow request." });
        return;
      }
      if (result.outcome === "conflict") {
        followsRequestsTotal.inc({ action: metricAction, outcome: "conflict" });
        res.status(409).json({ success: false, error: "This follow request has already been responded to." });
        return;
      }

      if (result.outcome === "approved") {
        // The follow relationship is only created NOW, at approval — fire
        // the same new_follower notification the instant-follow path
        // fires, same reasoning as that path's own comment (recipient is
        // the one gaining a follower — the approver/target — actor is the
        // requester).
        await createNotification({
          recipientUserId: callerUserId,
          actorUserId: result.requesterId,
          type: "new_follower",
        });
        // Medium round 6 (SIG-B10): the requester hears that they were accepted.
        await createNotification({
          recipientUserId: result.requesterId,
          actorUserId: callerUserId,
          type: "follow_request_accepted",
        });
      }
      // Medium round 6 (SIG-B10): the request notice remembers how it was
      // answered, so reloading doesn't bring the buttons back.
      if (result.outcome === "approved" || result.outcome === "denied") {
        await pool.query(
          `UPDATE notifications SET metadata = metadata || jsonb_build_object('status', $3::text), read_at = COALESCE(read_at, now())
            WHERE recipient_user_id = $1 AND type = 'follow_request' AND content_id = $2`,
          [callerUserId, requestId, result.outcome],
        );
      }

      logInfo(`Follow request ${action}d`, { requestId, callerUserId });
      logAudit(`follow_request_${action}d`, { actorUserId: callerUserId, requestId }, true);
      followsRequestsTotal.inc({ action: metricAction, outcome: "success" });
      res.status(200).json({ success: true, status: result.outcome });
    })().catch(next);
  };
}

userProfileRouter.post("/follow-requests/:requestId/approve", requireJwtAuth, respondToFollowRequestRoute("approve"));
userProfileRouter.post("/follow-requests/:requestId/deny", requireJwtAuth, respondToFollowRequestRoute("deny"));

export { userProfileRouter };
