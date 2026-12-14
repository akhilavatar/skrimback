// -----------------------------------------------------------------------------
// Input validation for src/streamRegistry.ts's REST routes (Signaling
// Phase 4). Same conventions as src/validators/keySchemas.ts /
// groupKeySchemas.ts: plain zod object schemas, `safeParse`, bounded
// string lengths, regex-constrained ids.
// -----------------------------------------------------------------------------

import { z } from "zod";
import { STREAM_ROOM_TYPES } from "../types/room.types.js";

const ROOM_ID_RE = /^[A-Za-z0-9_.:-]{1,128}$/;
const USER_ID_RE = /^[A-Za-z0-9_.:-]{1,128}$/;

export { STREAM_ROOM_TYPES };
export const STREAM_VISIBILITIES = ["public", "followers_only", "subscribers", "private_invite", "community"] as const;
export const STREAM_STATUSES = ["scheduled", "live", "paused", "ended"] as const;

export const streamIdParamSchema = z.object({
  id: z.string().regex(ROOM_ID_RE, "id contains invalid characters or is too long"),
});

/**
 * `scheduledAt` present -> created as `status: 'scheduled'`; absent ->
 * created immediately `status: 'live'` (`started_at` set to now) — see
 * streamRegistry.ts's `POST /streams` handler.
 */
export const createStreamSchema = z.object({
  roomId: z.string().regex(ROOM_ID_RE).optional(),
  title: z.string().min(1).max(200).optional(),
  category: z.string().max(64).optional(),
  visibility: z.enum(STREAM_VISIBILITIES).default("public"),
  roomType: z.enum(STREAM_ROOM_TYPES).default("public_stream"),
  scheduledAt: z.string().datetime().optional(),
  minAge: z.number().int().min(0).max(120).optional(),
});

/**
 * Visibility enforcement: this service has no independent view of
 * follower/subscriber/community-membership relationships (that data
 * lives elsewhere in the app) — per this phase's own instructions, rather
 * than inventing a social-graph system here, the caller supplies a
 * pre-resolved list of creator userIds whose non-public streams the
 * CALLER is authorized to see (e.g. everyone they follow, are subscribed
 * to, or share a community with — the app resolves which one applies per
 * stream's actual `visibility` value; this service just enforces
 * "included in this list, or it's public, or you created it yourself").
 * `private_invite` streams are NEVER returned by this discovery endpoint
 * regardless of this list — they're accessed via direct invite/room
 * membership, not general discovery.
 */
export const listStreamsQuerySchema = z.object({
  category: z.string().max(64).optional(),
  status: z.enum(STREAM_STATUSES).optional(),
  sort: z.enum(["trending", "recent"]).optional().default("recent"),
  page: z.coerce.number().int().min(1).optional().default(1),
  pageSize: z.coerce.number().int().min(1).max(100).optional().default(20),
  authorizedCreatorIds: z.string().max(20_000).optional(),
});

export const inviteCoHostSchema = z.object({
  userId: z.string().regex(USER_ID_RE),
});

export const hostTransferSchema = z.object({
  newPrimaryHostUserId: z.string().regex(USER_ID_RE),
});

export const hostUserIdParamSchema = z.object({
  id: z.string().regex(ROOM_ID_RE),
  userId: z.string().regex(USER_ID_RE),
});

export type CreateStreamInput = z.infer<typeof createStreamSchema>;
export type ListStreamsQuery = z.infer<typeof listStreamsQuerySchema>;
