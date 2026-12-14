// -----------------------------------------------------------------------------
// Input validation for Phase 1 (Reactions)'s REST routes
// (src/reactionsRegistry.ts: PUT/DELETE /reactions/:contentType/:contentId).
// Same conventions as src/validators/contentSchemas.ts: plain zod object
// schemas, safeParse.
//
// `contentType` is validated against the 3 known literal values (400 on
// anything else, via zod's z.enum) — this is a URL param a client could
// put anything in, unlike Phase 0a's internal-only createNotification
// calls.
// -----------------------------------------------------------------------------

import { z } from "zod";
import { REACTION_TYPES, REACTION_CONTENT_TYPES } from "../types/reaction.types.js";

const UUID_RE = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;

export const reactionParamsSchema = z.object({
  contentType: z.enum(REACTION_CONTENT_TYPES),
  contentId: z.string().regex(UUID_RE, "contentId must be a valid uuid"),
});

export const setReactionSchema = z.object({
  reactionType: z.enum(REACTION_TYPES),
});

export type ReactionParams = z.infer<typeof reactionParamsSchema>;
export type SetReactionBody = z.infer<typeof setReactionSchema>;
