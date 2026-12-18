// -----------------------------------------------------------------------------
// Input validation for the discover REST routes (src/discoverRegistry.ts).
// Same conventions as src/validators/userProfileSchemas.ts /
// contentSchemas.ts: plain zod object schemas, safeParse, lenient
// limit/offset.
// -----------------------------------------------------------------------------

import { z } from "zod";

/**
 * `q` is required and non-empty — an empty search is meaningless (and
 * would otherwise turn into an unbounded `ILIKE '%%'` matching every row).
 * Capped at 200 chars — a search query, not a free-text field.
 */
export const discoverSearchQuerySchema = z.object({
  q: z.string().trim().min(1, "q is required").max(200),
  limit: z.coerce.number().int().nonnegative().optional(),
  offset: z.coerce.number().int().nonnegative().optional(),
});

/**
 * No `q` — this is a fixed, capped-at-~20 popularity list, not a paginated
 * feed (see discoverService.ts's getSuggestedCreators doc comment).
 * `limit` is still accepted (lenient-clamped, same convention as every
 * other list endpoint) in case a client wants fewer than the default.
 */
export const suggestedCreatorsQuerySchema = z.object({
  limit: z.coerce.number().int().nonnegative().optional(),
});

/**
 * Improvements round 3 (DIS-I01): GET /discover/home takes no query.
 * Strict, so a stray parameter is a clear 400 rather than silently ignored.
 */
export const discoverHomeQuerySchema = z.object({}).strict();

export type DiscoverSearchQuery = z.infer<typeof discoverSearchQuerySchema>;
export type SuggestedCreatorsQuery = z.infer<typeof suggestedCreatorsQuerySchema>;
