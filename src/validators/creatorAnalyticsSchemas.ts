// -----------------------------------------------------------------------------
// Input validation for the Creator Dashboard's REST routes
// (src/creatorAnalyticsRegistry.ts). Same conventions as
// src/validators/contentSchemas.ts: plain zod object schemas, safeParse.
// -----------------------------------------------------------------------------

import { z } from "zod";

/** GET /creator/overview, GET /creator/earnings — this task's own literal `range=7d|30d` signature. Defaults to "7d" (the tighter, more commonly-viewed window) when omitted. */
export const analyticsRangeQuerySchema = z.object({
  range: z.enum(["7d", "30d"]).optional().default("7d"),
});

export type AnalyticsRangeQuery = z.infer<typeof analyticsRangeQuerySchema>;

/**
 * GET /creator/content?type=reels|posts|stories&sort=views — `type`
 * literals match ContentTab.tsx's own SubTab naming (main-app's Creator
 * Dashboard Content tab is 100% local mock, confirmed by reading it before
 * this task — there is no real, live wire contract to match here, unlike
 * GET /creator/earnings below). Mapped internally (see
 * creatorAnalyticsService.ts's CONTENT_TYPE_BY_SUB_TAB) to this repo's
 * real content types: reels -> vibe (short video), posts -> pulse_post,
 * stories -> spark (Sparks share Stories' defining 24h-ephemeral
 * characteristic) — a judgment call, documented there, not a confirmed
 * client mapping. `type` is optional; omitted means "all of the caller's
 * content, any type."
 *
 * `sort` supports this task's literal "views" example plus the other
 * real, honestly-computable dimensions this endpoint returns (reactions,
 * comments, reshares) and "recent" — deliberately NOT "engagement" or
 * "completion" the way main-app's own (mock-only) SORT_LABELS offers,
 * since neither has honest backing here (no watch-duration tracking
 * exists — see creatorAnalyticsService.ts's own doc comment).
 */
export const listCreatorContentQuerySchema = z.object({
  type: z.enum(["reels", "posts", "stories"]).optional(),
  sort: z.enum(["views", "recent", "reactions", "comments", "reshares"]).optional().default("views"),
  limit: z.coerce.number().int().nonnegative().optional(),
  offset: z.coerce.number().int().nonnegative().optional(),
});

export type ListCreatorContentQuery = z.infer<typeof listCreatorContentQuerySchema>;
