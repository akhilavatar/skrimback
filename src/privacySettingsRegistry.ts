// -----------------------------------------------------------------------------
// src/privacySettingsRegistry.ts
//
// Real Privacy & Safety backend: Private Account, Block, Mute, Restrict.
// Today all four are pure UI toggles with zero server-side enforcement —
// going private does nothing (main-app's Privacy & Safety screen has no
// backend to call), and blocking/muting/restricting someone has no
// backing table anywhere in this repo (confirmed by grep before this task:
// zero `blocked_users`/`muted_users`/`restricted_users` references
// anywhere). This is the real backend, plus the enforcement wired into
// every route that needed it — see migration
// 1735000000000_privacy-blocks-mutes-restrictions.cjs's doc comment for
// the exact, picked definition of what each of the three relationship
// types means in this app, and src/services/privacyService.ts for the
// data layer these routes call.
//
// Routes (all requireJwtAuth — accessToken-only, same single checkpoint
// every other authenticated route in this repo uses):
//   PATCH  /users/me/privacy              — {isPrivate: boolean}.
//   POST   /blocked-users/:userId         — block. Also removes any
//     existing follow relationship between the two users, in BOTH
//     directions (see privacyService.ts's blockUser).
//   DELETE /blocked-users/:userId         — unblock. Idempotent.
//   GET    /blocked-users                 — the caller's block list.
//   POST   /muted-users/:userId           — mute. Idempotent.
//   DELETE /muted-users/:userId           — unmute. Idempotent.
//   GET    /muted-users                   — the caller's mute list.
//   POST   /restricted-users/:userId      — restrict. Idempotent.
//   DELETE /restricted-users/:userId      — unrestrict. Idempotent.
//   GET    /restricted-users              — the caller's restricted list.
//   POST   /close-friends/:userId         — add to close friends. Idempotent.
//     Feature: real Spark "Who can see" + Close Friends — one-directional,
//     no mutual confirmation (see privacyService.ts's addCloseFriend doc
//     comment). Enforcement lives in sparksService.ts, not here.
//   DELETE /close-friends/:userId         — remove. Idempotent.
//   GET    /close-friends                 — the caller's close-friends list.
//   POST   /keyword-filters               — {keyword}. Add. Idempotent.
//   DELETE /keyword-filters/:keyword      — remove. Idempotent.
//   GET    /keyword-filters               — the caller's keyword list.
//   POST   /hidden-words                  — {word}. Add. Idempotent.
//   DELETE /hidden-words/:word            — remove. Idempotent.
//   GET    /hidden-words                  — the caller's hidden-word list.
//
// -----------------------------------------------------------------------------
// Where the actual ENFORCEMENT lives (this file only owns the settings
// CRUD above) — listed here so a future reader doesn't have to rediscover
// it by grepping:
// -----------------------------------------------------------------------------
//   - Private Account gating: userProfileRegistry.ts's GET /users/:username
//     (returns a reduced profile + isPrivateAndLocked: true for a private,
//     not-yet-followed target) and contentRegistry.ts's GET /posts,
//     /sparks, /vibes when filtered to a specific author (authorIds).
//     CORRECTED: originally implemented as the simpler "hides from
//     non-followers, no approval step" version. A later fix ("Fix: Private
//     Account approval-gating") replaced that with the real Instagram-style
//     approval-gated model — PRIVATE ACCOUNTS REQUIRE THE TARGET'S APPROVAL
//     BEFORE A FOLLOWER RELATIONSHIP IS CREATED, matching this app's Worlds
//     (world_join_requests) and message-request (message_requests) patterns
//     for consistency. See userProfileRegistry.ts's own module doc comment
//     and userProfileService.ts's followOrRequestFollow for the real,
//     current design — this content-gating logic itself (is_private +
//     "does the viewer currently follow the target") is UNCHANGED by that
//     fix: it still gates on the real `follows` row, which now simply
//     takes an extra approval step to come into existence for a private
//     target.
//   - Block enforcement: userProfileRegistry.ts's POST /follows/:userId
//     (403 if either party has blocked the other), conversationsRegistry.ts's
//     POST /conversations and POST /message-requests (same), veilInvitesRegistry.ts's
//     POST /veil-invites (same), and server.ts's handleLiveChatMessage/
//     handleLiveChatAttachment (rejects a NEW message into an
//     already-open conversation once either side has blocked the other —
//     see server.ts's isMessageBlockedByRecipient doc comment for the
//     known limitation this depends on the client-supplied
//     recipientUserId field, same posture as the new_message
//     notification feature that field was originally added for).
//   - Mute enforcement: pulsePostsService.ts/sparksService.ts/
//     vibesService.ts's list functions exclude a muted author's content
//     from the caller's own general/unfiltered feed only (see
//     privacyService.ts's getContentFeedExclusionIds doc comment).
//   - Restrict enforcement: commentsService.ts's listComments hides a
//     restricted commenter's comments on the RESTRICTOR's own content from
//     everyone except the restrictor and the comment's own author.
//   - Keyword Filters enforcement: commentsService.ts's listComments hides
//     comments containing any of the VIEWER's own filtered keywords — see
//     keywordFilterService.ts's module doc comment for the confirmed, real
//     distinction between Keyword Filters (comments) and Hidden Words (own
//     feed), read directly from main-app's Privacy & Safety UI copy rather
//     than assumed.
//   - Hidden Words enforcement: pulsePostsService.ts/sparksService.ts/
//     vibesService.ts's list functions hide feed items containing any of
//     the CALLER's own hidden words from their own feed listing.
//   - Close Friends enforcement: sparksService.ts's
//     appendVisibilityCondition (used by listSparks/getSpark/
//     listHighlights) — gates a visibility='close_friends' spark to the
//     author plus whoever's on the author's close_friends list. This
//     file only owns the close-friends list CRUD itself, same layering as
//     every other relationship above.
// -----------------------------------------------------------------------------

import { Router } from "express";
import type { NextFunction, Request, Response } from "express";
import { config } from "./config.js";
import { requireJwtAuth } from "./middleware/requireJwtAuth.js";
import { TokenBucketRateLimiter } from "./ratelimit/tokenBucket.js";
import { logInfo, logWarn, logAudit } from "./logger.js";
import { sendValidationError } from "./utils/httpResponse.js";
import { targetUserIdParamSchema, updatePrivacySchema } from "./validators/privacySchemas.js";
import {
  addHiddenWordSchema,
  addKeywordFilterSchema,
  hiddenWordParamSchema,
  keywordFilterParamSchema,
} from "./validators/keywordFilterSchemas.js";
import {
  setIsPrivate,
  blockUser,
  unblockUser,
  listBlockedUsers,
  muteUser,
  unmuteUser,
  listMutedUsers,
  restrictUser,
  unrestrictUser,
  listRestrictedUsers,
  addCloseFriend,
  removeCloseFriend,
  listCloseFriends,
} from "./services/privacyService.js";
import {
  addKeywordFilter,
  removeKeywordFilter,
  listKeywordFilters,
  addHiddenWord,
  removeHiddenWord,
  listHiddenWords,
} from "./services/keywordFilterService.js";
import { privacySettingsRequestsTotal, keywordFilterRequestsTotal } from "./metrics/definitions.js";

const readLimiter = new TokenBucketRateLimiter("http-privacy-settings-read");
const writeLimiter = new TokenBucketRateLimiter("http-privacy-settings-write");
const READ_RATE_LIMIT = config.privacySettingsRateLimits.read;
const WRITE_RATE_LIMIT = config.privacySettingsRateLimits.write;

const wordListReadLimiter = new TokenBucketRateLimiter("http-keyword-filters-read");
const wordListWriteLimiter = new TokenBucketRateLimiter("http-keyword-filters-write");
const WORD_LIST_READ_RATE_LIMIT = config.keywordFilterRateLimits.read;
const WORD_LIST_WRITE_RATE_LIMIT = config.keywordFilterRateLimits.write;

const privacySettingsRouter = Router();

function rateLimited(res: Response, action: string): void {
  privacySettingsRequestsTotal.inc({ action, outcome: "rate_limited" });
  res.status(429).json({ success: false, error: "Too many requests. Try again later." });
}

// -----------------------------------------------------------------------------
// PATCH /users/me/privacy
// -----------------------------------------------------------------------------

privacySettingsRouter.patch("/users/me/privacy", requireJwtAuth, (req: Request, res: Response, next: NextFunction) => {
  const bodyParsed = updatePrivacySchema.safeParse(req.body);
  if (!bodyParsed.success) {
    sendValidationError(res, bodyParsed.error.issues[0]?.message ?? "Invalid request body");
    return;
  }
  const callerUserId = req.authUser!.userId;
  const { isPrivate } = bodyParsed.data;

  (async () => {
    const allowed = await writeLimiter.consume(callerUserId, WRITE_RATE_LIMIT);
    if (!allowed) {
      logWarn("Privacy settings update rate limited", { callerUserId });
      rateLimited(res, "set_private");
      return;
    }

    await setIsPrivate(callerUserId, isPrivate);
    logInfo("Privacy setting updated", { callerUserId, isPrivate });
    logAudit("privacy_is_private_updated", { actorUserId: callerUserId, isPrivate }, true);
    privacySettingsRequestsTotal.inc({ action: "set_private", outcome: "success" });
    res.status(200).json({ success: true, isPrivate });
  })().catch(next);
});

// -----------------------------------------------------------------------------
// Shared helper — builds the three near-identical block/mute/restrict route
// triples below. Not exported; a private helper purely to keep this file
// from repeating the same request-handling boilerplate nine times.
// -----------------------------------------------------------------------------

interface RelationRouteConfig {
  addAction: string;
  removeAction: string;
  listAction: string;
  auditAddEvent: string;
  auditRemoveEvent: string;
  add: (actorId: string, targetId: string) => Promise<{ isNew: boolean }>;
  remove: (actorId: string, targetId: string) => Promise<void>;
  list: (actorId: string) => Promise<Awaited<ReturnType<typeof listBlockedUsers>>>;
  selfErrorMessage: string;
}

function registerRelationRoutes(pathPrefix: string, cfg: RelationRouteConfig): void {
  privacySettingsRouter.post(`/${pathPrefix}/:userId`, requireJwtAuth, (req: Request, res: Response, next: NextFunction) => {
    const paramsParsed = targetUserIdParamSchema.safeParse(req.params);
    if (!paramsParsed.success) {
      sendValidationError(res, "Invalid userId");
      return;
    }
    const { userId: targetUserId } = paramsParsed.data;
    const actorUserId = req.authUser!.userId;

    if (targetUserId === actorUserId) {
      privacySettingsRequestsTotal.inc({ action: cfg.addAction, outcome: "invalid" });
      res.status(400).json({ success: false, error: cfg.selfErrorMessage });
      return;
    }

    (async () => {
      const allowed = await writeLimiter.consume(actorUserId, WRITE_RATE_LIMIT);
      if (!allowed) {
        logWarn(`${cfg.addAction} rate limited`, { targetUserId, actorUserId });
        rateLimited(res, cfg.addAction);
        return;
      }

      const result = await cfg.add(actorUserId, targetUserId);
      logInfo(`${cfg.addAction} recorded`, { targetUserId, actorUserId, isNew: result.isNew });
      logAudit(cfg.auditAddEvent, { actorUserId, targetUserId, isNew: result.isNew }, true);
      privacySettingsRequestsTotal.inc({ action: cfg.addAction, outcome: "success" });
      res.status(200).json({ success: true, isNew: result.isNew });
    })().catch(next);
  });

  privacySettingsRouter.delete(`/${pathPrefix}/:userId`, requireJwtAuth, (req: Request, res: Response, next: NextFunction) => {
    const paramsParsed = targetUserIdParamSchema.safeParse(req.params);
    if (!paramsParsed.success) {
      sendValidationError(res, "Invalid userId");
      return;
    }
    const { userId: targetUserId } = paramsParsed.data;
    const actorUserId = req.authUser!.userId;

    (async () => {
      const allowed = await writeLimiter.consume(actorUserId, WRITE_RATE_LIMIT);
      if (!allowed) {
        logWarn(`${cfg.removeAction} rate limited`, { targetUserId, actorUserId });
        rateLimited(res, cfg.removeAction);
        return;
      }

      await cfg.remove(actorUserId, targetUserId);
      logInfo(`${cfg.removeAction} recorded`, { targetUserId, actorUserId });
      logAudit(cfg.auditRemoveEvent, { actorUserId, targetUserId }, true);
      privacySettingsRequestsTotal.inc({ action: cfg.removeAction, outcome: "success" });
      res.status(200).json({ success: true });
    })().catch(next);
  });

  privacySettingsRouter.get(`/${pathPrefix}`, requireJwtAuth, (req: Request, res: Response, next: NextFunction) => {
    const actorUserId = req.authUser!.userId;

    (async () => {
      const allowed = await readLimiter.consume(actorUserId, READ_RATE_LIMIT);
      if (!allowed) {
        logWarn(`${cfg.listAction} rate limited`, { actorUserId });
        rateLimited(res, cfg.listAction);
        return;
      }

      const users = await cfg.list(actorUserId);
      privacySettingsRequestsTotal.inc({ action: cfg.listAction, outcome: "success" });
      res.status(200).json({ success: true, users });
    })().catch(next);
  });
}

registerRelationRoutes("blocked-users", {
  addAction: "block",
  removeAction: "unblock",
  listAction: "list_blocked",
  auditAddEvent: "user_blocked",
  auditRemoveEvent: "user_unblocked",
  add: blockUser,
  remove: unblockUser,
  list: listBlockedUsers,
  selfErrorMessage: "You cannot block yourself.",
});

registerRelationRoutes("muted-users", {
  addAction: "mute",
  removeAction: "unmute",
  listAction: "list_muted",
  auditAddEvent: "user_muted",
  auditRemoveEvent: "user_unmuted",
  add: muteUser,
  remove: unmuteUser,
  list: listMutedUsers,
  selfErrorMessage: "You cannot mute yourself.",
});

registerRelationRoutes("restricted-users", {
  addAction: "restrict",
  removeAction: "unrestrict",
  listAction: "list_restricted",
  auditAddEvent: "user_restricted",
  auditRemoveEvent: "user_unrestricted",
  add: restrictUser,
  remove: unrestrictUser,
  list: listRestrictedUsers,
  selfErrorMessage: "You cannot restrict yourself.",
});

// Feature: real Spark "Who can see" + Close Friends — one-directional,
// no mutual-confirmation step (see privacyService.ts's addCloseFriend doc
// comment). Same registerRelationRoutes shape as blocked/muted/restricted
// above; enforcement (does a viewer's own presence on the AUTHOR's list
// unlock a visibility='close_friends' spark) lives in
// sparksService.ts's appendVisibilityCondition, not here.
registerRelationRoutes("close-friends", {
  addAction: "add_close_friend",
  removeAction: "remove_close_friend",
  listAction: "list_close_friends",
  auditAddEvent: "close_friend_added",
  auditRemoveEvent: "close_friend_removed",
  add: addCloseFriend,
  remove: removeCloseFriend,
  list: listCloseFriends,
  selfErrorMessage: "You cannot add yourself as a close friend.",
});

// -----------------------------------------------------------------------------
// Keyword Filters / Hidden Words — a second shared helper, distinct from
// registerRelationRoutes above: these two resources are per-user WORD
// lists (add/remove/list a short string), not userId-targeted relations —
// no self-check, no targetUserIdParamSchema, and the add/remove word comes
// from a body field (POST) or a path param (DELETE) rather than always
// being a :userId param. See keywordFilterService.ts's module doc comment
// for the confirmed, real distinction between the two resources this
// helper registers identically (same CRUD shape, same rate-limit bucket —
// see KeywordFilterRateLimitConfig's doc comment in config.ts).
// -----------------------------------------------------------------------------

interface WordListRouteConfig {
  addAction: string;
  removeAction: string;
  listAction: string;
  auditAddEvent: string;
  auditRemoveEvent: string;
  add: (userId: string, word: string) => Promise<{ isNew: boolean }>;
  remove: (userId: string, word: string) => Promise<void>;
  list: (userId: string) => Promise<string[]>;
}

function wordListRateLimited(res: Response, action: string): void {
  keywordFilterRequestsTotal.inc({ action, outcome: "rate_limited" });
  res.status(429).json({ success: false, error: "Too many requests. Try again later." });
}

function registerWordListRoutes(
  pathPrefix: string,
  paramName: "keyword" | "word",
  addBodySchema: typeof addKeywordFilterSchema | typeof addHiddenWordSchema,
  paramSchema: typeof keywordFilterParamSchema | typeof hiddenWordParamSchema,
  cfg: WordListRouteConfig,
): void {
  privacySettingsRouter.post(`/${pathPrefix}`, requireJwtAuth, (req: Request, res: Response, next: NextFunction) => {
    const bodyParsed = addBodySchema.safeParse(req.body);
    if (!bodyParsed.success) {
      keywordFilterRequestsTotal.inc({ action: cfg.addAction, outcome: "invalid" });
      sendValidationError(res, bodyParsed.error.issues[0]?.message ?? "Invalid request body");
      return;
    }
    const word = (bodyParsed.data as Record<string, string>)[paramName];
    const actorUserId = req.authUser!.userId;

    (async () => {
      const allowed = await wordListWriteLimiter.consume(actorUserId, WORD_LIST_WRITE_RATE_LIMIT);
      if (!allowed) {
        logWarn(`${cfg.addAction} rate limited`, { actorUserId });
        wordListRateLimited(res, cfg.addAction);
        return;
      }

      const result = await cfg.add(actorUserId, word);
      logInfo(`${cfg.addAction} recorded`, { actorUserId, isNew: result.isNew });
      logAudit(cfg.auditAddEvent, { actorUserId, isNew: result.isNew }, true);
      keywordFilterRequestsTotal.inc({ action: cfg.addAction, outcome: "success" });
      res.status(200).json({ success: true, isNew: result.isNew });
    })().catch(next);
  });

  privacySettingsRouter.delete(`/${pathPrefix}/:${paramName}`, requireJwtAuth, (req: Request, res: Response, next: NextFunction) => {
    const paramsParsed = paramSchema.safeParse(req.params);
    if (!paramsParsed.success) {
      keywordFilterRequestsTotal.inc({ action: cfg.removeAction, outcome: "invalid" });
      sendValidationError(res, paramsParsed.error.issues[0]?.message ?? `Invalid ${paramName}`);
      return;
    }
    const word = (paramsParsed.data as Record<string, string>)[paramName];
    const actorUserId = req.authUser!.userId;

    (async () => {
      const allowed = await wordListWriteLimiter.consume(actorUserId, WORD_LIST_WRITE_RATE_LIMIT);
      if (!allowed) {
        logWarn(`${cfg.removeAction} rate limited`, { actorUserId });
        wordListRateLimited(res, cfg.removeAction);
        return;
      }

      await cfg.remove(actorUserId, word);
      logInfo(`${cfg.removeAction} recorded`, { actorUserId });
      logAudit(cfg.auditRemoveEvent, { actorUserId }, true);
      keywordFilterRequestsTotal.inc({ action: cfg.removeAction, outcome: "success" });
      res.status(200).json({ success: true });
    })().catch(next);
  });

  privacySettingsRouter.get(`/${pathPrefix}`, requireJwtAuth, (req: Request, res: Response, next: NextFunction) => {
    const actorUserId = req.authUser!.userId;

    (async () => {
      const allowed = await wordListReadLimiter.consume(actorUserId, WORD_LIST_READ_RATE_LIMIT);
      if (!allowed) {
        logWarn(`${cfg.listAction} rate limited`, { actorUserId });
        wordListRateLimited(res, cfg.listAction);
        return;
      }

      const words = await cfg.list(actorUserId);
      keywordFilterRequestsTotal.inc({ action: cfg.listAction, outcome: "success" });
      res.status(200).json({ success: true, words });
    })().catch(next);
  });
}

registerWordListRoutes("keyword-filters", "keyword", addKeywordFilterSchema, keywordFilterParamSchema, {
  addAction: "add_keyword",
  removeAction: "remove_keyword",
  listAction: "list_keywords",
  auditAddEvent: "keyword_filter_added",
  auditRemoveEvent: "keyword_filter_removed",
  add: addKeywordFilter,
  remove: removeKeywordFilter,
  list: listKeywordFilters,
});

registerWordListRoutes("hidden-words", "word", addHiddenWordSchema, hiddenWordParamSchema, {
  addAction: "add_hidden_word",
  removeAction: "remove_hidden_word",
  listAction: "list_hidden_words",
  auditAddEvent: "hidden_word_added",
  auditRemoveEvent: "hidden_word_removed",
  add: addHiddenWord,
  remove: removeHiddenWord,
  list: listHiddenWords,
});

export { privacySettingsRouter };
