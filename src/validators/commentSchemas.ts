// -----------------------------------------------------------------------------
// Input validation for Phase 2 (Comments)'s REST routes
// (src/commentsRegistry.ts: POST/GET /comments/:contentType/:contentId,
// GET /comments/:contentType/:contentId/count, DELETE
// /comments/:contentType/:contentId/:commentId). Same conventions as
// src/validators/reactionSchemas.ts/contentSchemas.ts: plain zod object
// schemas, safeParse.
//
// `text` is capped at 4000 chars — the same "user-authored free text body"
// limit this repo's `pulse_posts.caption` and world posts' `text` post-body
// field already use (see the migration's doc comment for the full
// reasoning) — not world-wiki's much larger 50,000-char page cap.
// -----------------------------------------------------------------------------

import { z } from "zod";
import { COMMENT_CONTENT_TYPES } from "../types/comment.types.js";

const UUID_RE = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;

export const commentContentParamsSchema = z.object({
  contentType: z.enum(COMMENT_CONTENT_TYPES),
  contentId: z.string().regex(UUID_RE, "contentId must be a valid uuid"),
});

export const commentIdParamsSchema = commentContentParamsSchema.extend({
  commentId: z.string().regex(UUID_RE, "commentId must be a valid uuid"),
});

export const createCommentSchema = z.object({
  text: z.string().min(1).max(4000),
  replyToId: z.string().regex(UUID_RE, "replyToId must be a valid uuid").optional(),
});

/**
 * `limit`/`offset` are lenient-clamped by commentsService.ts's own list
 * function, not strictly rejected here — same posture as
 * contentSchemas.ts's listContentQuerySchema.
 */
export const listCommentsQuerySchema = z.object({
  limit: z.coerce.number().int().nonnegative().optional(),
  offset: z.coerce.number().int().nonnegative().optional(),
});

export type CommentContentParams = z.infer<typeof commentContentParamsSchema>;
export type CommentIdParams = z.infer<typeof commentIdParamsSchema>;
export type CreateCommentBody = z.infer<typeof createCommentSchema>;
export type ListCommentsQuery = z.infer<typeof listCommentsQuerySchema>;
