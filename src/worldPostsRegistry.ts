// -----------------------------------------------------------------------------
// src/worldPostsRegistry.ts
//
// Phase 15 — Worlds v1 posts/channels + events/RSVP backend. Real REST
// routes replacing main-app's CommunityFeed.tsx localStorage-only
// `world_posts_<id>` blob — confirmed by reading that file in full before
// building this that it makes ZERO backend calls today (unlike Phase 14's
// useWorldMembership.ts, which already made real, failing calls with a
// confirmed expected shape). See src/services/worldPostsService.ts's
// module doc comment for what that means for this file's response field
// naming (mirrors CommunityFeed.tsx's own post-object shape as closely as
// reasonable, but isn't verified against a live client call).
//
// Routes (all requireJwtAuth, all membership-gated — a caller must have a
// real world_members row, re-derived from the database every call, never
// trusted from the client):
//   POST   /worlds/:worldId/posts               — create a post. In an
//     'announcement'-mode world, only owner/admin/moderator may create
//     ANY post (not just type='announcement') — see
//     ROLES_THAT_CAN_POST_IN_ANNOUNCEMENT_MODE's doc comment
//     (worldPostsService.ts) for how this was confirmed against
//     CommunityFeed.tsx's own compose-bar gating logic.
//   GET    /worlds/:worldId/posts               — list, pinned-first then
//     newest-first (matches CommunityFeed.tsx's own sortedPosts).
//   GET    /worlds/:worldId/posts/:postId        — get a single post.
//   DELETE /worlds/:worldId/posts/:postId        — delete. Author-or-
//     moderator (owner/admin/moderator) gate — confirmed against
//     CommunityFeed.tsx's post dropdown's exact delete-button condition.
//   POST   /worlds/:worldId/posts/:postId/vote   — {optionId}. Any member
//     may vote on any poll post; race-safe vote-switching (see
//     castVote's doc comment, worldPostsService.ts).
//   POST   /worlds/:worldId/posts/:postId/rsvp   — {going: boolean}. Any
//     member may RSVP to any event post; idempotent by construction (see
//     setRsvp's doc comment).
// -----------------------------------------------------------------------------

import { Router } from "express";
import type { NextFunction, Request, Response } from "express";
import { config } from "./config.js";
import { requireJwtAuth } from "./middleware/requireJwtAuth.js";
import { TokenBucketRateLimiter } from "./ratelimit/tokenBucket.js";
import { logInfo, logWarn, logAudit } from "./logger.js";
import { sendValidationError } from "./utils/httpResponse.js";
import { worldIdParamSchema, postIdParamSchema, createPostSchema, castVoteSchema, setRsvpSchema } from "./validators/worldPostsSchemas.js";
import { createPost, listPosts, getPost, deletePost, castVote, setRsvp, type CreatePostInput } from "./services/worldPostsService.js";
import { worldPostsRequestsTotal } from "./metrics/definitions.js";

const createLimiter = new TokenBucketRateLimiter("http-world-posts-create");
const interactLimiter = new TokenBucketRateLimiter("http-world-posts-interact");
const CREATE_RATE_LIMIT = config.worldPostsRateLimits.create;
const INTERACT_RATE_LIMIT = config.worldPostsRateLimits.interact;

const worldPostsRouter = Router();

function rateLimited(res: Response, action: string): void {
  worldPostsRequestsTotal.inc({ action, outcome: "rate_limited" });
  res.status(429).json({ success: false, error: "Too many requests. Try again later." });
}

function membershipErrorStatus(res: Response, action: string, outcome: "world_not_found" | "not_a_member" | "post_not_found"): void {
  if (outcome === "world_not_found") {
    worldPostsRequestsTotal.inc({ action, outcome: "not_found" });
    res.status(404).json({ success: false, error: "World not found." });
    return;
  }
  if (outcome === "post_not_found") {
    worldPostsRequestsTotal.inc({ action, outcome: "not_found" });
    res.status(404).json({ success: false, error: "Post not found." });
    return;
  }
  worldPostsRequestsTotal.inc({ action, outcome: "forbidden" });
  res.status(403).json({ success: false, error: "You must be a member of this world." });
}

worldPostsRouter.post("/worlds/:worldId/posts", requireJwtAuth, (req: Request, res: Response, next: NextFunction) => {
  const paramsParsed = worldIdParamSchema.safeParse(req.params);
  if (!paramsParsed.success) {
    sendValidationError(res, "Invalid worldId");
    return;
  }
  const bodyParsed = createPostSchema.safeParse(req.body);
  if (!bodyParsed.success) {
    sendValidationError(res, bodyParsed.error.issues[0]?.message ?? "Invalid request body");
    return;
  }
  const { worldId } = paramsParsed.data;
  const authorUserId = req.authUser!.userId;
  const { scheduledFor, ...input } = bodyParsed.data;

  (async () => {
    const allowed = await createLimiter.consume(authorUserId, CREATE_RATE_LIMIT);
    if (!allowed) {
      logWarn("World post creation rate limited", { worldId, authorUserId });
      rateLimited(res, "create");
      return;
    }

    const result = await createPost(worldId, authorUserId, input as CreatePostInput, scheduledFor);
    switch (result.outcome) {
      case "world_not_found":
      case "not_a_member":
        membershipErrorStatus(res, "create", result.outcome);
        return;
      case "channel_locked":
        logWarn("Rejected world post creation: announcement-mode world, requester is not owner/admin/moderator", { worldId, authorUserId });
        worldPostsRequestsTotal.inc({ action: "create", outcome: "channel_locked" });
        res.status(403).json({ success: false, error: "This is an announcement-only channel. Only owners, admins, and moderators can post here." });
        return;
      case "created":
        logInfo("World post created", { worldId, postId: result.post.id, authorUserId, type: result.post.type });
        logAudit("world_post_created", { worldId, postId: result.post.id, actorUserId: authorUserId, type: result.post.type }, true);
        worldPostsRequestsTotal.inc({ action: "create", outcome: "success" });
        res.status(201).json({ success: true, post: result.post });
        return;
    }
  })().catch(next);
});

worldPostsRouter.get("/worlds/:worldId/posts", requireJwtAuth, (req: Request, res: Response, next: NextFunction) => {
  const paramsParsed = worldIdParamSchema.safeParse(req.params);
  if (!paramsParsed.success) {
    sendValidationError(res, "Invalid worldId");
    return;
  }
  const { worldId } = paramsParsed.data;
  const callerUserId = req.authUser!.userId;

  (async () => {
    const allowed = await interactLimiter.consume(callerUserId, INTERACT_RATE_LIMIT);
    if (!allowed) {
      logWarn("World posts list rate limited", { worldId, callerUserId });
      rateLimited(res, "list");
      return;
    }

    const result = await listPosts(worldId, callerUserId);
    if (result.outcome !== "listed") {
      membershipErrorStatus(res, "list", result.outcome);
      return;
    }
    worldPostsRequestsTotal.inc({ action: "list", outcome: "success" });
    res.status(200).json({ success: true, posts: result.posts });
  })().catch(next);
});

worldPostsRouter.get("/worlds/:worldId/posts/:postId", requireJwtAuth, (req: Request, res: Response, next: NextFunction) => {
  const paramsParsed = postIdParamSchema.safeParse(req.params);
  if (!paramsParsed.success) {
    sendValidationError(res, "Invalid worldId or postId");
    return;
  }
  const { worldId, postId } = paramsParsed.data;
  const callerUserId = req.authUser!.userId;

  (async () => {
    const allowed = await interactLimiter.consume(callerUserId, INTERACT_RATE_LIMIT);
    if (!allowed) {
      logWarn("World post get rate limited", { worldId, postId, callerUserId });
      rateLimited(res, "get");
      return;
    }

    const result = await getPost(worldId, postId, callerUserId);
    if (result.outcome !== "found") {
      membershipErrorStatus(res, "get", result.outcome);
      return;
    }
    worldPostsRequestsTotal.inc({ action: "get", outcome: "success" });
    res.status(200).json({ success: true, post: result.post });
  })().catch(next);
});

worldPostsRouter.delete("/worlds/:worldId/posts/:postId", requireJwtAuth, (req: Request, res: Response, next: NextFunction) => {
  const paramsParsed = postIdParamSchema.safeParse(req.params);
  if (!paramsParsed.success) {
    sendValidationError(res, "Invalid worldId or postId");
    return;
  }
  const { worldId, postId } = paramsParsed.data;
  const requesterId = req.authUser!.userId;

  (async () => {
    const allowed = await interactLimiter.consume(requesterId, INTERACT_RATE_LIMIT);
    if (!allowed) {
      logWarn("World post delete rate limited", { worldId, postId, requesterId });
      rateLimited(res, "delete");
      return;
    }

    const result = await deletePost(worldId, postId, requesterId);
    switch (result.outcome) {
      case "world_not_found":
      case "not_a_member":
      case "post_not_found":
        membershipErrorStatus(res, "delete", result.outcome);
        return;
      case "forbidden":
        logWarn("Rejected world post delete: requester is neither the author nor a moderator", { worldId, postId, requesterId });
        worldPostsRequestsTotal.inc({ action: "delete", outcome: "forbidden" });
        res.status(403).json({ success: false, error: "Only the post's author or a world owner/admin/moderator can delete this post." });
        return;
      case "deleted":
        logInfo("World post deleted", { worldId, postId, requesterId });
        logAudit("world_post_deleted", { worldId, postId, actorUserId: requesterId }, true);
        worldPostsRequestsTotal.inc({ action: "delete", outcome: "success" });
        res.status(200).json({ success: true });
        return;
    }
  })().catch(next);
});

worldPostsRouter.post("/worlds/:worldId/posts/:postId/vote", requireJwtAuth, (req: Request, res: Response, next: NextFunction) => {
  const paramsParsed = postIdParamSchema.safeParse(req.params);
  if (!paramsParsed.success) {
    sendValidationError(res, "Invalid worldId or postId");
    return;
  }
  const bodyParsed = castVoteSchema.safeParse(req.body);
  if (!bodyParsed.success) {
    sendValidationError(res, bodyParsed.error.issues[0]?.message ?? "Invalid request body");
    return;
  }
  const { worldId, postId } = paramsParsed.data;
  const { optionId } = bodyParsed.data;
  const userId = req.authUser!.userId;

  (async () => {
    const allowed = await interactLimiter.consume(userId, INTERACT_RATE_LIMIT);
    if (!allowed) {
      logWarn("World post vote rate limited", { worldId, postId, userId });
      rateLimited(res, "vote");
      return;
    }

    const result = await castVote(worldId, postId, userId, optionId);
    switch (result.outcome) {
      case "world_not_found":
      case "not_a_member":
      case "post_not_found":
        membershipErrorStatus(res, "vote", result.outcome);
        return;
      case "not_a_poll":
        worldPostsRequestsTotal.inc({ action: "vote", outcome: "invalid" });
        res.status(400).json({ success: false, error: "This post is not a poll." });
        return;
      case "invalid_option":
        worldPostsRequestsTotal.inc({ action: "vote", outcome: "invalid" });
        res.status(400).json({ success: false, error: `Option '${optionId}' does not exist on this poll.` });
        return;
      case "voted":
        logInfo("World post poll vote cast", { worldId, postId, userId, optionId });
        worldPostsRequestsTotal.inc({ action: "vote", outcome: "success" });
        res.status(200).json({ success: true, options: result.options, totalVotes: result.totalVotes, votedId: result.votedId });
        return;
    }
  })().catch(next);
});

worldPostsRouter.post("/worlds/:worldId/posts/:postId/rsvp", requireJwtAuth, (req: Request, res: Response, next: NextFunction) => {
  const paramsParsed = postIdParamSchema.safeParse(req.params);
  if (!paramsParsed.success) {
    sendValidationError(res, "Invalid worldId or postId");
    return;
  }
  const bodyParsed = setRsvpSchema.safeParse(req.body);
  if (!bodyParsed.success) {
    sendValidationError(res, bodyParsed.error.issues[0]?.message ?? "Invalid request body");
    return;
  }
  const { worldId, postId } = paramsParsed.data;
  const { going } = bodyParsed.data;
  const userId = req.authUser!.userId;

  (async () => {
    const allowed = await interactLimiter.consume(userId, INTERACT_RATE_LIMIT);
    if (!allowed) {
      logWarn("World post RSVP rate limited", { worldId, postId, userId });
      rateLimited(res, "rsvp");
      return;
    }

    const result = await setRsvp(worldId, postId, userId, going);
    switch (result.outcome) {
      case "world_not_found":
      case "not_a_member":
      case "post_not_found":
        membershipErrorStatus(res, "rsvp", result.outcome);
        return;
      case "not_an_event":
        worldPostsRequestsTotal.inc({ action: "rsvp", outcome: "invalid" });
        res.status(400).json({ success: false, error: "This post is not an event." });
        return;
      case "updated":
        logInfo("World post RSVP updated", { worldId, postId, userId, going });
        logAudit("world_post_rsvp", { worldId, postId, actorUserId: userId, going }, true);
        worldPostsRequestsTotal.inc({ action: "rsvp", outcome: "success" });
        res.status(200).json({ success: true, attendeeCount: result.attendeeCount, rsvpd: result.rsvpd });
        return;
    }
  })().catch(next);
});

export { worldPostsRouter };
