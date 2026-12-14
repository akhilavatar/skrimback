// -----------------------------------------------------------------------------
// Input validation for Phase 17a's worlds-wiki REST routes
// (src/worldWikiRegistry.ts). Same conventions as
// src/validators/worldsSchemas.ts / worldPostsSchemas.ts: plain zod
// object schemas, `safeParse`, bounded string lengths.
// -----------------------------------------------------------------------------

import { z } from "zod";

const WORLD_ID_RE = /^[A-Za-z0-9_.:-]{1,128}$/;

export const worldIdParamSchema = z.object({
  worldId: z.string().regex(WORLD_ID_RE, "worldId contains invalid characters or is too long"),
});

/**
 * A whole wiki page, not a chat-message-sized payload — bounded well
 * above this repo's message-content caps (e.g. MAX_ENVELOPE_BYTES'
 * 16,000 bytes), but still capped to stop an unbounded blob rather than
 * left open-ended. `content` may be an empty string (clearing the page
 * back to blank is a valid edit, not an error).
 */
export const updateWikiSchema = z.object({
  content: z.string().max(50_000, "content must be 50,000 characters or fewer"),
});

export type WorldIdParam = z.infer<typeof worldIdParamSchema>;
export type UpdateWikiInput = z.infer<typeof updateWikiSchema>;
