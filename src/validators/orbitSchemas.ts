// -----------------------------------------------------------------------------
// Input validation for Orbit v1's REST routes (src/orbitRegistry.ts). Same
// conventions as src/validators/worldsSchemas.ts / groupChatSchemas.ts:
// plain zod object schemas, safeParse, bounded string lengths,
// regex-constrained ids.
// -----------------------------------------------------------------------------

import { z } from "zod";
import {
  ORBIT_GENDERS,
  ORBIT_MOODS,
  ORBIT_PRESENCE_DURATIONS,
  ORBIT_SAFETY_MODES,
  ORBIT_ICEBREAKER_TYPES,
} from "../services/orbitService.js";

const INTEREST_RE = /^.{1,64}$/;
const MAX_INTERESTS = 32;

/**
 * Opaque per-profile identifier (orbit_profiles.public_id, migration
 * 1733100000000_orbit-public-id.cjs) — app-generated via node:crypto
 * randomUUID(). Used everywhere a client names ANOTHER Orbit user as a
 * request/block/report target — replacing the raw user_id fields those
 * routes accepted before the identity-exposure gap fix. A client can only
 * ever name a target it already holds a public_id for (e.g. from a GET
 * /presence/orbit/users candidate); resolution to a real user_id happens
 * server-side (src/services/orbitService.ts's resolvePublicId) and a
 * public_id that doesn't resolve to any real profile is rejected outright
 * — see resolvePublicId's doc comment for why that's a hard requirement,
 * not a fallback-to-raw-userId convenience.
 */
const PUBLIC_ID_RE = z.string().uuid("must be a valid public_id");

export const publicIdParamSchema = z.object({
  publicId: PUBLIC_ID_RE,
});

/**
 * `verified` is deliberately NOT a field here at all — see
 * orbitService.ts's upsertProfile doc comment: it's a manually-set/
 * admin-set flag, never client-writable in this pass. Even a malicious
 * client that includes `verified: true` in the request body has it
 * silently stripped by zod's default "unknown keys are dropped" object
 * behavior, the same mechanism this repo already relies on elsewhere
 * (see CLAUDE.md's multi-device envelope-routing gap fix for the same
 * "Zod's default object behavior silently strips undeclared keys" note).
 *
 * `age` has a hard floor of 18 — see the migration's doc comment for why
 * this is a deliberate safety default for an anonymous-stranger-contact
 * feature, not something requested verbatim by the task.
 */
export const upsertProfileSchema = z.object({
  nickname: z.string().min(1).max(64),
  // A photo link (https) — never inline image data. Empty string clears it.
  avatar: z
    .string()
    .max(2048)
    .refine((a) => a === "" || /^https:\/\//.test(a), "avatar must be an https link")
    .optional(),
  interests: z.array(z.string().regex(INTEREST_RE)).max(MAX_INTERESTS).optional(),
  age: z.number().int().min(18).max(120),
  gender: z.enum(ORBIT_GENDERS),
  bio: z.string().max(1000).optional(),
});

/**
 * Feature: real Discovery Radius + Age Filter. `radiusKm` matches
 * main-app's real `RADIUS_OPTIONS` range (1-50, `OrbitSettingsSheet.tsx`)
 * with headroom up to 100 — see `geohashCellsWithinRadius`'s doc comment
 * (src/utils/geohash.ts) for the honest coverage cap beyond ~18.6km.
 * `ageMin`/`ageMax` are `.nullable()` (not just `.optional()`) — `null`
 * explicitly clears a previously-set filter, distinct from omitting the
 * field entirely (leaves the existing filter untouched); see
 * orbitService.ts's `updatePresence`/`updatePreferencesOnly` doc comments
 * for why that distinction matters. The 18-120 bounds match
 * `orbit_profiles.age`'s own existing range.
 */
const radiusKmSchema = z.number().int().min(1).max(100);
const ageBoundSchema = z.number().int().min(18).max(120);

function refineAgeOrder<T extends { ageMin?: number | null; ageMax?: number | null }>(val: T, ctx: z.RefinementCtx): void {
  if (val.ageMin != null && val.ageMax != null && val.ageMin > val.ageMax) {
    ctx.addIssue({ code: z.ZodIssueCode.custom, message: "ageMin must not be greater than ageMax" });
  }
}

/**
 * `lat`/`lon` are the ONLY place raw coordinates ever enter this service —
 * see orbitService.ts's updatePresence doc comment for the full data-flow
 * guarantee (snapped to a geohash cell immediately, never persisted,
 * logged, or returned in raw form). Standard WGS84 bounds.
 */
export const updatePresenceSchema = z
  .object({
    lat: z.number().min(-90).max(90),
    lon: z.number().min(-180).max(180),
    mood: z.enum(ORBIT_MOODS),
    duration: z.enum(ORBIT_PRESENCE_DURATIONS),
    radiusKm: radiusKmSchema.optional(),
    ageMin: ageBoundSchema.nullable().optional(),
    ageMax: ageBoundSchema.nullable().optional(),
  })
  .superRefine(refineAgeOrder);

/**
 * Feature: real Discovery Radius + Age Filter — the dedicated,
 * lightweight preferences-only update (POST /presence/orbit/preferences),
 * independent of a fresh location fix. At least one field required (same
 * "an empty PATCH/POST isn't meaningful" convention as
 * userProfileSchemas.ts's updateProfileSchema).
 */
export const updatePreferencesSchema = z
  .object({
    radiusKm: radiusKmSchema.optional(),
    ageMin: ageBoundSchema.nullable().optional(),
    ageMax: ageBoundSchema.nullable().optional(),
  })
  .superRefine((val, ctx) => {
    if (val.radiusKm === undefined && val.ageMin === undefined && val.ageMax === undefined) {
      ctx.addIssue({ code: z.ZodIssueCode.custom, message: "At least one of radiusKm, ageMin, ageMax is required" });
      return;
    }
    refineAgeOrder(val, ctx);
  });

export const setSafetyModeSchema = z.object({
  safetyMode: z.enum(ORBIT_SAFETY_MODES),
});

/**
 * `blockedPublicId` (not `blockedUserId`, as of the identity-exposure gap
 * fix) — same resolve-server-side-or-reject treatment as
 * createRequestSchema's `toPublicId` below. A client never needs to know a
 * stranger's real user_id to block them.
 */
export const blockUserSchema = z.object({
  blockedPublicId: PUBLIC_ID_RE,
});

/**
 * `reason` is deliberately an open, format-constrained string rather than
 * a fixed enum — same convention as paymentSchemas.ts's `purchaseType`
 * (main-app may introduce new report reason codes without needing a
 * signaling-repo change for each one). Kept from becoming a Prometheus
 * cardinality problem the same way: see src/orbitRegistry.ts's
 * `boundedReportReason` mapping before incrementing the metric.
 *
 * `reportedPublicId` (not `reportedUserId`, as of the identity-exposure
 * gap fix) — same resolve-server-side-or-reject treatment as
 * `blockedPublicId` above.
 */
export const createReportSchema = z.object({
  reportedPublicId: PUBLIC_ID_RE,
  reason: z
    .string()
    .min(1)
    .max(64)
    .regex(/^[a-z][a-z0-9_]*$/, "reason must be lowercase snake_case (e.g. harassment, fake_profile, spam)"),
  details: z.string().max(2000).optional(),
});

/**
 * Orbit v1, Phase 2 — icebreaker request creation. `type` is exactly
 * main-app's confirmed IcebreakerType preset set (coffee/gaming/movie/
 * sayhi) — see orbitService.ts's ORBIT_ICEBREAKER_TYPES doc comment.
 *
 * `toPublicId` (not `toUserId`, as of the identity-exposure gap fix): the
 * target's opaque public_id, resolved server-side
 * (orbitService.ts's createRequest) — a client can only ever name a
 * target it already holds a public_id for (e.g. from a GET
 * /presence/orbit/users candidate), never a guessed/known real user_id.
 */
export const createRequestSchema = z.object({
  toPublicId: PUBLIC_ID_RE,
  type: z.enum(ORBIT_ICEBREAKER_TYPES),
});

/** app-generated via node:crypto randomUUID() — see the migration's doc comment. */
export const requestIdParamSchema = z.object({
  id: z.string().uuid("Invalid request id"),
});

export type UpsertProfileInput = z.infer<typeof upsertProfileSchema>;
export type UpdatePresenceInput = z.infer<typeof updatePresenceSchema>;
export type UpdatePreferencesInput = z.infer<typeof updatePreferencesSchema>;
export type SetSafetyModeInput = z.infer<typeof setSafetyModeSchema>;
export type BlockUserInput = z.infer<typeof blockUserSchema>;
export type CreateReportInput = z.infer<typeof createReportSchema>;
export type PublicIdParam = z.infer<typeof publicIdParamSchema>;
export type CreateRequestInput = z.infer<typeof createRequestSchema>;
export type RequestIdParam = z.infer<typeof requestIdParamSchema>;
