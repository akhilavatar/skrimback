// -----------------------------------------------------------------------------
// Input validation for the real content Report action
// (src/contentReportsRegistry.ts: POST /content-reports). Same conventions
// as src/validators/contentSchemas.ts/reactionSchemas.ts: plain zod object
// schemas, safeParse, contentType validated against the 3 known literal
// values (REACTION_CONTENT_TYPES — the same canonical set every other
// polymorphic content-keyed route in this repo already uses).
// -----------------------------------------------------------------------------

import { z } from "zod";
import { REACTION_CONTENT_TYPES } from "../types/reaction.types.js";

const UUID_RE = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;

/** Matches content_reports.reason's CHECK constraint (migration 1735700000000_content-reports.cjs) exactly — a small, fixed, actionable set, not free text. */
export const REPORT_REASONS = ["spam", "harassment", "inappropriate", "other"] as const;

export const createContentReportSchema = z.object({
  contentType: z.enum(REACTION_CONTENT_TYPES),
  contentId: z.string().regex(UUID_RE, "contentId must be a valid uuid"),
  reason: z.enum(REPORT_REASONS),
  details: z.string().max(2000).optional(),
});

export type CreateContentReportBody = z.infer<typeof createContentReportSchema>;
