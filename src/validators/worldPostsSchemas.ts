// -----------------------------------------------------------------------------
// Input validation for Phase 15's world-posts/events/RSVP REST routes
// (src/worldPostsRegistry.ts). Same conventions as
// src/validators/worldsSchemas.ts: plain zod object schemas, safeParse,
// bounded string lengths, regex-constrained ids.
// -----------------------------------------------------------------------------

import { z } from "zod";
import { config } from "../config.js";
import { extractS3KeyFromUrl } from "../services/s3Client.js";

// Low round 5 (WLD-B22): when uploads are set up, post media must be a file
// in this app's own storage, so a post can't load a tracking image from
// someone else's server for every viewer.
const ownMediaLink = (field: string) =>
  z.string().max(4096)
    .regex(/^https:\/\//, `${field} must be an https link`)
    .refine((u) => !config.s3 || extractS3KeyFromUrl(u) !== null, "Upload the file from the app.");

const WORLD_ID_RE = /^[A-Za-z0-9_.:-]{1,128}$/;
const POST_ID_RE = /^[A-Za-z0-9_.:-]{1,160}$/;
const OPTION_ID_RE = /^[A-Za-z0-9_.:-]{1,32}$/;
const DATE_RE = /^\d{4}-\d{2}-\d{2}$/;
const TIME_RE = /^\d{2}:\d{2}$/;

const MIN_POLL_OPTIONS = 2;
const MAX_POLL_OPTIONS = 10;

export const worldIdParamSchema = z.object({
  worldId: z.string().regex(WORLD_ID_RE, "worldId contains invalid characters or is too long"),
});

export const postIdParamSchema = z.object({
  worldId: z.string().regex(WORLD_ID_RE, "worldId contains invalid characters or is too long"),
  postId: z.string().regex(POST_ID_RE, "postId contains invalid characters or is too long"),
});

/**
 * `type` drives which of the other fields are required — mirrors
 * CommunityFeed.tsx's own Composer.handleSubmit branching (text/
 * announcement -> content; poll -> question+options; event ->
 * eventTitle/eventDate/eventTime/eventLocation). `pinned` is deliberately
 * NOT accepted here at all — see worldPostsService.ts's createPost doc
 * comment for why it's server-derived only.
 */
export const createPostSchema = z.discriminatedUnion("type", [
  z.object({
    type: z.enum(["text", "announcement"]),
    text: z.string().min(1).max(4000),
    // Uploaded media only — https links (not device-only data:/blob: links
    // other members can't open).
    imageUrl: ownMediaLink("imageUrl").optional(),
    videoUrl: ownMediaLink("videoUrl").optional(),
    tag: z.string().max(64).optional(),
    scheduledFor: z.string().datetime().optional(),
  }),
  z.object({
    type: z.literal("poll"),
    question: z.string().min(1).max(500),
    options: z.array(z.string().min(1).max(200)).min(MIN_POLL_OPTIONS).max(MAX_POLL_OPTIONS),
    scheduledFor: z.string().datetime().optional(),
  }),
  z.object({
    type: z.literal("achievement"),
    subject: z.string().min(1).max(200),
    achievement: z.string().min(1).max(200),
    scheduledFor: z.string().datetime().optional(),
  }),
  z.object({
    type: z.literal("event"),
    eventTitle: z.string().min(1).max(200),
    eventDate: z.string().regex(DATE_RE, "eventDate must be YYYY-MM-DD"),
    eventTime: z.string().regex(TIME_RE, "eventTime must be HH:MM").optional(),
    // Medium round 7 (WLD-B03): the real moment the event starts, with the
    // creator's time zone, so everyone sees it in their own local time.
    eventStartsAt: z.string().datetime({ offset: true }).optional(),
    eventLocation: z.string().max(500).optional(),
    scheduledFor: z.string().datetime().optional(),
  }),
]);

export const castVoteSchema = z.object({
  optionId: z.string().regex(OPTION_ID_RE, "optionId contains invalid characters or is too long"),
});

export const setRsvpSchema = z.object({
  going: z.boolean(),
});

export type CreatePostBody = z.infer<typeof createPostSchema>;
export type CastVoteBody = z.infer<typeof castVoteSchema>;
export type SetRsvpBody = z.infer<typeof setRsvpSchema>;
export type WorldIdParam = z.infer<typeof worldIdParamSchema>;
export type PostIdParam = z.infer<typeof postIdParamSchema>;
