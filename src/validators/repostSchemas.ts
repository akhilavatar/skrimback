// -----------------------------------------------------------------------------
// Input validation for Phase 3 (Reshare)'s repost-pointer REST routes
// (src/repostsRegistry.ts: POST/GET /reposts, DELETE /reposts/:id). Same
// conventions as src/validators/commentSchemas.ts/contentSchemas.ts: plain
// zod object schemas, safeParse.
//
// `quoteText` is capped at 4000 chars — matched from
// content_comments.text's own cap (src/validators/commentSchemas.ts), the
// closest existing precedent for a short, user-authored free-text field
// in this repo, per this phase's own instruction to check and match an
// existing cap rather than invent a new one.
// -----------------------------------------------------------------------------

import { z } from "zod";
import { RESHARE_CONTENT_TYPES } from "../types/repost.types.js";

const UUID_RE = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;

export const repostIdParamSchema = z.object({
  id: z.string().regex(UUID_RE, "id must be a valid uuid"),
});

export const createRepostSchema = z.object({
  originalContentType: z.enum(RESHARE_CONTENT_TYPES),
  originalContentId: z.string().regex(UUID_RE, "originalContentId must be a valid uuid"),
  quoteText: z.string().max(4000).optional(),
});

/**
 * `limit`/`offset` are lenient-clamped by repostsService.ts's own
 * listReposts, not strictly rejected here — same posture as
 * contentSchemas.ts's listContentQuerySchema.
 */
export const listRepostsQuerySchema = z.object({
  limit: z.coerce.number().int().nonnegative().optional(),
  offset: z.coerce.number().int().nonnegative().optional(),
});

export type RepostIdParam = z.infer<typeof repostIdParamSchema>;
export type CreateRepostBody = z.infer<typeof createRepostSchema>;
export type ListRepostsQuery = z.infer<typeof listRepostsQuerySchema>;
