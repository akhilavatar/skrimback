// -----------------------------------------------------------------------------
// src/commentsRegistry.ts
//
// Phase 2 (Comments) — real comment backend for Phase 0b's three content
// types (pulse posts, sparks, vibes), replacing the hardcoded
// `commentCount: 0` placeholder src/contentRegistry.ts's list/get responses
// returned before this phase. See src/services/commentsService.ts's module
// doc comment for the data-layer design (including the hard-delete
// decision), and migration 1733700000000_content-comments.cjs's doc
// comment for the schema design — confirmed against main-app's
// pulseComments.ts/PulseSheets.tsx before building: flat, one-level-deep
// reply threading (a reply's `replyToId` always points at the thread's
// ROOT comment), a dead `/skrimchat-comments/posts/:id` endpoint this
// phase finally makes real.
//
// A separate router file from src/contentRegistry.ts, not folded into it —
// same reasoning as src/reactionsRegistry.ts: comments are a cross-
// content-type resource keyed by (contentType, contentId), not a fifth
// route on any one of the three content types. This router has the SAME
// granularity reactionsRegistry.ts established (its own dedicated file),
// not contentRegistry.ts's per-content-type route grouping.
//
// Routes (all requireJwtAuth — accessToken-only, same single checkpoint
// every other authenticated route in this repo uses):
//   POST   /comments/:contentType/:contentId — body: {text, replyToId?}.
//     Creates a comment (or a reply, if replyToId is a valid ROOT comment
//     on the same content item — see commentsService.ts's createComment
//     doc comment for the exact validation). On success, fires a
//     notification (type: "comment") to the CONTENT ITEM's author —
//     content-author-only, NOT also the root comment's author on a reply
//     (see the DECISION note below) — reusing notificationsService.ts's
//     existing recipientUserId===actorUserId self-skip.
//   GET    /comments/:contentType/:contentId — paginated list, newest-first
//     (see commentsService.ts's listComments doc comment for the order
//     convention, matched from main-app).
//   GET    /comments/:contentType/:contentId/count — lightweight count-only
//     check, mirrors pulseComments.ts's own dedicated
//     getPostCommentCount endpoint shape.
//   DELETE /comments/:contentType/:contentId/:commentId — author-only.
//
// DECISION — single vs. dual notification on a reply (this phase's own
// explicit decision point, stated here rather than silently picked):
// content-author-only. A reply to a comment notifies the CONTENT's author
// (same as a top-level comment), not ALSO the root comment's author. This
// is the simpler, smaller-scope choice — main-app has no existing "someone
// replied to YOUR comment" notification concept anywhere (confirmed by
// grep before choosing this), and a dual-notification path would be
// unrequested complexity with no client-side consumer for the second
// notification type it would need. If main-app later wants root-comment-
// author notifications for replies, that's a distinct, separately-scoped
// addition, not something this phase silently built partway.
//
// `contentType` is validated against the 3 known literal values (400 on
// anything else), same as reactionsRegistry.ts/contentRegistry.ts.
// -----------------------------------------------------------------------------

import { Router } from "express";
import { redis } from "./redis/client.js";
import type { NextFunction, Request, Response } from "express";
import { config } from "./config.js";
import { requireJwtAuth } from "./middleware/requireJwtAuth.js";
import { TokenBucketRateLimiter } from "./ratelimit/tokenBucket.js";
import { logInfo, logWarn, logAudit } from "./logger.js";
import { sendValidationError } from "./utils/httpResponse.js";
import { commentContentParamsSchema, commentIdParamsSchema, createCommentSchema, listCommentsQuerySchema } from "./validators/commentSchemas.js";
import { createComment, listComments, getCommentCount, deleteComment } from "./services/commentsService.js";
import { getPulsePost } from "./services/pulsePostsService.js";
import { getSpark } from "./services/sparksService.js";
import { getVibe } from "./services/vibesService.js";
import { createNotification } from "./services/notificationsService.js";
import { extractMentionUsernames } from "./services/pulsePostsService.js";
import { areBlockedEitherDirection } from "./services/privacyService.js";
import { resolveVisibleContentAuthor } from "./services/contentAccessService.js";
import { pool } from "./db/pool.js";
import { awardPulseScore } from "./services/userStatsService.js";
import { commentsRequestsTotal } from "./metrics/definitions.js";
import type { CommentContentType } from "./types/comment.types.js";
import { checkCommentAllowed } from "./postSettingsRegistry.js";

const createLimiter = new TokenBucketRateLimiter("http-comments-create");
const interactLimiter = new TokenBucketRateLimiter("http-comments-interact");
const CREATE_RATE_LIMIT = config.commentRateLimits.create;
const INTERACT_RATE_LIMIT = config.commentRateLimits.interact;

/** How much of a comment's text rides along in the notification's metadata — a short preview, not the full comment. */
const COMMENT_PREVIEW_LENGTH = 100;

const commentsRouter = Router();

async function notifyReplyAndMentions(
  contentType: CommentContentType, contentId: string, contentAuthorUserId: string, authorUserId: string, text: string, replyToId?: string, commentId?: string,
): Promise<void> {
  const notified = new Set<string>([authorUserId, contentAuthorUserId]);
  const preview = text.slice(0, COMMENT_PREVIEW_LENGTH);
  if (replyToId) {
    const parent = await pool.query<{ author_user_id: string }>(`SELECT author_user_id FROM content_comments WHERE id = $1`, [replyToId]);
    const parentAuthor = parent.rows[0]?.author_user_id;
    if (parentAuthor && !notified.has(parentAuthor) && !(await areBlockedEitherDirection(authorUserId, parentAuthor))) {
      notified.add(parentAuthor);
      await createNotification({ recipientUserId: parentAuthor, actorUserId: authorUserId, type: "comment_reply", contentType, contentId, metadata: { commentPreview: preview, ...(commentId ? { commentId } : {}) } });
    }
  }
  const usernames = extractMentionUsernames(text);
  if (!usernames.length) return;
  const r = await pool.query<{ user_id: string }>(`SELECT user_id FROM users WHERE lower(username) = ANY($1)`, [usernames]);
  for (const { user_id } of r.rows) {
    if (notified.has(user_id) || (await areBlockedEitherDirection(authorUserId, user_id))) continue;
    notified.add(user_id);
    await createNotification({ recipientUserId: user_id, actorUserId: authorUserId, type: "mention", contentType, contentId, metadata: { preview, inComment: true, ...(commentId ? { commentId } : {}) } });
  }
}

function rateLimited(res: Response, action: "create" | "list" | "get_count" | "delete"): void {
  commentsRequestsTotal.inc({ action, outcome: "rate_limited" });
  res.status(429).json({ success: false, error: "Too many requests. Try again later." });
}

/**
 * Resolves a content item's real author_user_id for (contentType,
 * contentId), or null if it doesn't exist. Duplicated from
 * reactionsRegistry.ts's own private resolveContentAuthor rather than
 * shared — keeps each router's dependency on the three Phase 0b services
 * local to itself, same "no shared coupling beyond what's needed" posture
 * commentsService.ts's own doc comment states for the data layer.
 */
async function resolveContentAuthor(contentType: CommentContentType, contentId: string): Promise<string | null> {
  switch (contentType) {
    case "pulse_post": {
      const result = await getPulsePost(contentId, null);
      return result.outcome === "found" ? result.post.authorUserId : null;
    }
    case "spark": {
      const result = await getSpark(contentId, null);
      return result.outcome === "found" ? result.spark.authorUserId : null;
    }
    case "vibe": {
      const result = await getVibe(contentId, null);
      return result.outcome === "found" ? result.vibe.authorUserId : null;
    }
  }
}

commentsRouter.post("/comments/:contentType/:contentId", requireJwtAuth, (req: Request, res: Response, next: NextFunction) => {
  const paramsParsed = commentContentParamsSchema.safeParse(req.params);
  if (!paramsParsed.success) {
    sendValidationError(res, paramsParsed.error.issues[0]?.message ?? "Invalid contentType or contentId");
    return;
  }
  const bodyParsed = createCommentSchema.safeParse(req.body);
  if (!bodyParsed.success) {
    sendValidationError(res, bodyParsed.error.issues[0]?.message ?? "Invalid request body");
    return;
  }
  const { contentType, contentId } = paramsParsed.data;
  const { text, replyToId } = bodyParsed.data;
  const authorUserId = req.authUser!.userId;

  (async () => {
    const allowed = await createLimiter.consume(authorUserId, CREATE_RATE_LIMIT);
    if (!allowed) {
      logWarn("Comment creation rate limited", { contentType, contentId, authorUserId });
      rateLimited(res, "create");
      return;
    }

    // A Spark reply must respect the Spark's "who can see" setting (and
    // its 24h expiry) — you can only reply to a Spark you can see.
    // Medium round 4 (PUL-B05/B20): also sealed capsules, scheduled posts,
    // blocks and private accounts — only content this person may see.
    const contentAuthorUserId = await resolveVisibleContentAuthor(contentType, contentId, authorUserId);
    if (contentAuthorUserId === null) {
      commentsRequestsTotal.inc({ action: "create", outcome: "not_found" });
      res.status(404).json({ success: false, error: "Content not found." });
      return;
    }

    // The author's comment settings (comments off / filtered words) apply to everyone else.
    if (contentType === "pulse_post") {
      const allowed = await checkCommentAllowed(contentId, authorUserId, text);
      if (!allowed.ok) {
        commentsRequestsTotal.inc({ action: "create", outcome: "forbidden" });
        res.status(403).json({ success: false, code: allowed.code, error: allowed.error });
        return;
      }
    }
    const result = await createComment(contentType, contentId, authorUserId, text, replyToId);
    if (result.outcome === "invalid_reply_target") {
      commentsRequestsTotal.inc({ action: "create", outcome: "invalid" });
      res.status(400).json({ success: false, error: "replyToId must reference an existing top-level comment on this content item." });
      return;
    }

    // Content-author-only — see this file's own module doc comment
    // (DECISION) for why a reply does not ALSO notify the root comment's
    // author. Reuses notificationsService.ts's existing
    // recipientUserId===actorUserId self-skip (commenting on your own
    // content fires nothing).
    await createNotification({
      recipientUserId: contentAuthorUserId,
      actorUserId: authorUserId,
      type: "comment",
      contentType,
      contentId,
      metadata: { commentPreview: text.slice(0, COMMENT_PREVIEW_LENGTH), commentId: result.comment.id, ...(contentType === "spark" ? { isSparkReply: true } : {}) },
    });

    // A reply also tells the person you replied to ("Replies to your
    // comments" setting), and @mentions in a comment tell those people.
    void notifyReplyAndMentions(contentType, contentId, contentAuthorUserId, authorUserId, text, replyToId, result.comment.id).catch(() => {});

    logInfo("Comment created", { commentId: result.comment.id, contentType, contentId, authorUserId });
    logAudit("comment_created", { commentId: result.comment.id, contentType, contentId, actorUserId: authorUserId }, true);
    commentsRequestsTotal.inc({ action: "create", outcome: "success" });

    // Engagement stats: the COMMENTER, not the content's author, gets
    // credit here — this bumps the 'comment_5_times' daily mission (see
    // userStatsService.ts's MISSION_KEY_BY_REASON doc comment).
    // Medium round 10 (MIS-B03): a comment on your own post doesn't count,
    // and only the first comment per post per day counts toward the mission.
    if (contentAuthorUserId !== authorUserId) {
      const day = new Date().toISOString().slice(0, 10);
      const fresh = await redis.set(`pulse-comment:${authorUserId}:${contentType}:${contentId}:${day}`, "1", "EX", 60 * 60 * 36, "NX");
      if (fresh) await awardPulseScore(authorUserId, "comment_created");
    }

    res.status(201).json({ success: true, comment: result.comment });
  })().catch(next);
});

commentsRouter.get("/comments/:contentType/:contentId", requireJwtAuth, (req: Request, res: Response, next: NextFunction) => {
  const paramsParsed = commentContentParamsSchema.safeParse(req.params);
  if (!paramsParsed.success) {
    sendValidationError(res, paramsParsed.error.issues[0]?.message ?? "Invalid contentType or contentId");
    return;
  }
  const queryParsed = listCommentsQuerySchema.safeParse(req.query);
  if (!queryParsed.success) {
    sendValidationError(res, "Invalid limit/offset");
    return;
  }
  const { contentType, contentId } = paramsParsed.data;
  const callerUserId = req.authUser!.userId;

  (async () => {
    const allowed = await interactLimiter.consume(callerUserId, INTERACT_RATE_LIMIT);
    if (!allowed) {
      logWarn("Comment list rate limited", { contentType, contentId, callerUserId });
      rateLimited(res, "list");
      return;
    }

    // Real Privacy & Safety backend — Restrict enforcement needs the
    // content OWNER's restricted list (see commentsService.ts's
    // listComments doc comment), not the requester's own. A content item
    // that no longer resolves (deleted since these comments were left, or
    // simply never existed) has no owner to restrict on behalf of — same
    // "no owner known, nothing to filter" fallback as an unrestricted
    // list, not a new 404 (this route has never 404'd for a nonexistent
    // contentId, and introducing that now would be an unrelated behavior
    // change beyond this task's scope).
    const contentOwnerUserId = await resolveContentAuthor(contentType, contentId);
    // Medium round 4 (PUL-B20): content that exists but that this person
    // may not see (sealed, scheduled, blocked, private) has no comments for them.
    if (contentOwnerUserId && !(await resolveVisibleContentAuthor(contentType, contentId, callerUserId))) {
      commentsRequestsTotal.inc({ action: "list", outcome: "not_found" });
      res.status(404).json({ success: false, error: "Content not found." });
      return;
    }
    const comments = await listComments(
      contentType,
      contentId,
      queryParsed.data,
      contentOwnerUserId ? { contentOwnerUserId, requesterUserId: callerUserId } : undefined,
    );
    commentsRequestsTotal.inc({ action: "list", outcome: "success" });
    res.status(200).json({ success: true, comments });
  })().catch(next);
});

commentsRouter.get("/comments/:contentType/:contentId/count", requireJwtAuth, (req: Request, res: Response, next: NextFunction) => {
  const paramsParsed = commentContentParamsSchema.safeParse(req.params);
  if (!paramsParsed.success) {
    sendValidationError(res, paramsParsed.error.issues[0]?.message ?? "Invalid contentType or contentId");
    return;
  }
  const { contentType, contentId } = paramsParsed.data;
  const callerUserId = req.authUser!.userId;

  (async () => {
    const allowed = await interactLimiter.consume(callerUserId, INTERACT_RATE_LIMIT);
    if (!allowed) {
      logWarn("Comment count rate limited", { contentType, contentId, callerUserId });
      rateLimited(res, "get_count");
      return;
    }

    const count = await getCommentCount(contentType, contentId);
    commentsRequestsTotal.inc({ action: "get_count", outcome: "success" });
    res.status(200).json({ success: true, count });
  })().catch(next);
});

commentsRouter.delete("/comments/:contentType/:contentId/:commentId", requireJwtAuth, (req: Request, res: Response, next: NextFunction) => {
  const paramsParsed = commentIdParamsSchema.safeParse(req.params);
  if (!paramsParsed.success) {
    sendValidationError(res, paramsParsed.error.issues[0]?.message ?? "Invalid contentType, contentId, or commentId");
    return;
  }
  const { contentType, contentId, commentId } = paramsParsed.data;
  const requesterId = req.authUser!.userId;

  (async () => {
    const allowed = await interactLimiter.consume(requesterId, INTERACT_RATE_LIMIT);
    if (!allowed) {
      logWarn("Comment delete rate limited", { contentType, contentId, commentId, requesterId });
      rateLimited(res, "delete");
      return;
    }

    const result = await deleteComment(contentType, contentId, commentId, requesterId);
    switch (result.outcome) {
      case "not_found":
        commentsRequestsTotal.inc({ action: "delete", outcome: "not_found" });
        res.status(404).json({ success: false, error: "Comment not found." });
        return;
      case "forbidden":
        logWarn("Rejected comment delete: requester is not the author", { contentType, contentId, commentId, requesterId });
        commentsRequestsTotal.inc({ action: "delete", outcome: "forbidden" });
        res.status(403).json({ success: false, error: "Only the comment's author can delete it." });
        return;
      case "deleted":
        logInfo("Comment deleted", { contentType, contentId, commentId, requesterId });
        logAudit("comment_deleted", { commentId, contentType, contentId, actorUserId: requesterId }, true);
        commentsRequestsTotal.inc({ action: "delete", outcome: "success" });
        res.status(200).json({ success: true });
        return;
    }
  })().catch(next);
});

export { commentsRouter };
