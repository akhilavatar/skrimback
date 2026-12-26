// -----------------------------------------------------------------------------
// Input validation for Phase 14's worlds/world-membership REST routes
// (src/worldsRegistry.ts). Same conventions as src/validators/
// groupChatSchemas.ts / streamSchemas.ts: plain zod object schemas,
// `safeParse`, bounded string lengths, regex-constrained ids.
// -----------------------------------------------------------------------------

import { z } from "zod";
import { WORLD_ROLES } from "../services/worldsService.js";

const WORLD_ID_RE = /^[A-Za-z0-9_.:-]{1,128}$/;
const USER_ID_RE = /^[A-Za-z0-9_.:-]{1,128}$/;
const RULE_RE = /^.{1,200}$/;
const MAX_RULES = 32;

export const worldIdParamSchema = z.object({
  worldId: z.string().regex(WORLD_ID_RE, "worldId contains invalid characters or is too long"),
});

/**
 * The server always makes the World's id (a random `world-<uuid>`). A
 * client-chosen id used to be accepted, which let anyone take a name first,
 * and the default id had the owner's account id inside it. Any `worldId` a
 * client still sends is ignored (zod drops unknown keys).
 */
export const createWorldSchema = z.object({
  name: z.string().min(1).max(120),
  description: z.string().max(2000).optional(),
  category: z.string().max(64).optional(),
  atmosphereId: z.string().max(64).optional(),
  coverUrl: z.string().max(2048).optional(),
  isPrivate: z.boolean().optional(),
  isPaid: z.boolean().optional(),
  pricePaise: z.number().int().nonnegative().optional(),
  memberRules: z.array(z.string().regex(RULE_RE)).max(MAX_RULES).optional(),
  adminRules: z.array(z.string().regex(RULE_RE)).max(MAX_RULES).optional(),
  channelMode: z.enum(["open", "announcement"]).optional(),
})
  // Medium round 7 (WLD-B17): a paid World needs a price, or nobody could join it.
  .refine((w) => !w.isPaid || (w.pricePaise ?? 0) > 0, {
    message: "Set a price for a paid World.",
    path: ["pricePaise"],
  });

export const joinWorldSchema = z.object({
  worldId: z.string().regex(WORLD_ID_RE, "worldId contains invalid characters or is too long"),
});

export const leaveWorldSchema = z.object({
  worldId: z.string().regex(WORLD_ID_RE, "worldId contains invalid characters or is too long"),
});

/** POST .../request-join body — matches main-app's real requestJoinPrivateWorld({worldId}) call shape. */
export const requestJoinSchema = z.object({
  worldId: z.string().regex(WORLD_ID_RE, "worldId contains invalid characters or is too long"),
});

/** POST .../cancel-request body — matches main-app's real cancelJoinRequest({worldId}) call shape. */
export const cancelRequestSchema = z.object({
  worldId: z.string().regex(WORLD_ID_RE, "worldId contains invalid characters or is too long"),
});

/** approve/deny bodies — matches main-app's real wire contract (useWorldMembership.ts's approveJoinRequest/denyJoinRequest), which passes `requesterId` in the body against a `:worldId` route param, not a separate request id. */
export const requesterIdBodySchema = z.object({
  requesterId: z.string().regex(USER_ID_RE, "requesterId contains invalid characters or is too long"),
});

/** At least one of atmosphere/cover must be present — matches main-app's updateWorldAtmosphere call shape (`{ atmosphere: atmosphereId }`); `cover` is this task's own addition (worlds schema also has cover_url) using the same field-naming convention CommunityCreateFlow.tsx's formData.cover already uses. */
/** 3D round W3: looks for a World's 3D lobby. */
export const WORLD_LOBBY_THEMES = ["plaza", "garden", "night"] as const;

export const updateBrandingSchema = z
  .object({
    atmosphere: z.string().max(64).optional(),
    cover: z.string().max(2048).optional(),
    /** 3D round W3: the 3D lobby's look. */
    lobbyTheme: z.enum(WORLD_LOBBY_THEMES).optional(),
  })
  .refine((val) => val.atmosphere !== undefined || val.cover !== undefined || val.lobbyTheme !== undefined, {
    message: "At least one of atmosphere, cover or lobbyTheme is required",
  });

export const changeRoleSchema = z.object({
  userId: z.string().regex(USER_ID_RE, "userId contains invalid characters or is too long"),
  role: z.enum(WORLD_ROLES),
});

export type CreateWorldInput = z.infer<typeof createWorldSchema>;
export type JoinWorldInput = z.infer<typeof joinWorldSchema>;
export type LeaveWorldInput = z.infer<typeof leaveWorldSchema>;
export type RequesterIdBodyInput = z.infer<typeof requesterIdBodySchema>;
export type UpdateBrandingInput = z.infer<typeof updateBrandingSchema>;
export type ChangeRoleInput = z.infer<typeof changeRoleSchema>;
export type WorldIdParam = z.infer<typeof worldIdParamSchema>;
