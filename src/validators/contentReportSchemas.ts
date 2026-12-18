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

/** SYS-B08: a plain message when the reason is missing or unknown. */
const reasonField = z.enum(REPORT_REASONS, { errorMap: () => ({ message: "Pick a reason for the report." }) });

const contentItemReportSchema = z.object({
  contentType: z.enum(REACTION_CONTENT_TYPES),
  contentId: z.string().regex(UUID_RE, "contentId must be a valid uuid"),
  reason: reasonField,
  details: z.string().max(2000).optional(),
});

/** IDN-B11: reporting a person (from their profile or a chat). contentId is their user id. */
const userReportSchema = z.object({
  contentType: z.literal("user"),
  contentId: z.string().trim().min(1).max(200),
  reason: reasonField,
  details: z.string().max(2000).optional(),
});

/**
 * CON-B18: reporting one chat message. Messages are end-to-end encrypted,
 * so the server never has their text; the reporter may choose to include
 * it in `details`. `reportedUserId` is who sent it; `conversationId`, when
 * given, must be a chat both people are in.
 */
const chatMessageReportSchema = z.object({
  contentType: z.literal("chat_message"),
  contentId: z.string().trim().min(1).max(200),
  reportedUserId: z.string().trim().min(1).max(200),
  conversationId: z.string().trim().min(1).max(200).optional(),
  reason: reasonField,
  details: z.string().max(2000).optional(),
});

/** Improvements round 9 (WLD-I08): a World post. Its id is text, not a uuid. */
const worldPostReportSchema = z.object({
  contentType: z.literal("world_post"),
  contentId: z.string().trim().min(1).max(200),
  reason: reasonField,
  details: z.string().max(2000).optional(),
});

export const createContentReportSchema = z.discriminatedUnion("contentType", [
  contentItemReportSchema.extend({ contentType: z.literal("pulse_post") }),
  contentItemReportSchema.extend({ contentType: z.literal("spark") }),
  contentItemReportSchema.extend({ contentType: z.literal("vibe") }),
  userReportSchema,
  chatMessageReportSchema,
  worldPostReportSchema,
]);

export type CreateContentReportBody = z.infer<typeof createContentReportSchema>;
