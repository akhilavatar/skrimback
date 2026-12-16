// -----------------------------------------------------------------------------
// Input validation for the real Promote/Ads REST routes
// (src/promoteRegistry.ts). Same conventions as every other validator in
// this repo: plain zod object schemas, safeParse'd at the registry layer.
//
// Every enum here is imported from src/config.ts (AD_FORMATS/
// AD_REACH_SCOPES/AD_GOALS/AD_GENDERS/AD_DEVICE_TARGETS) rather than
// redeclared — config.ts is the one place that also needs these literal
// sets (its AdPricingConfig is keyed by AdReachScope), so it owns the
// canonical list; see that file's own doc comment for why each value was
// confirmed against main-app's real monetizationMockData.ts rather than
// this task's own illustrative field list.
// -----------------------------------------------------------------------------

import { z } from "zod";
import { isAppMediaUrl } from "../services/mediaUrl.js";
import { AD_FORMATS, AD_REACH_SCOPES, AD_GOALS, AD_GENDERS, AD_DEVICE_TARGETS } from "../config.js";
import { REACTION_CONTENT_TYPES } from "../types/reaction.types.js";

const MAX_INTERESTS = 20;
const MAX_LANGUAGES = 20;

/**
 * Shared targeting fields — the same shape used by both a real campaign
 * creation and a reach estimate, so the two can never silently drift
 * apart on what "targeting" means. `ageMin`/`ageMax` default to
 * main-app's real AD_DRAFT_DEFAULTS (18-45) is NOT reused here
 * deliberately — a targeting call with no explicit age range should mean
 * "no age narrowing at all," not main-app's own UI default, so this
 * repo's defaults are the widest plausible range (13-100) instead.
 */
const targetingFieldsSchema = z.object({
  reachScope: z.enum(AD_REACH_SCOPES),
  country: z.string().trim().min(1).max(100).optional(),
  state: z.string().trim().min(1).max(100).optional(),
  city: z.string().trim().min(1).max(100).optional(),
  ageMin: z.number().int().min(13).max(100).default(13),
  ageMax: z.number().int().min(13).max(100).default(100),
  gender: z.enum(AD_GENDERS).default("all"),
  interests: z.array(z.string().trim().min(1).max(40)).max(MAX_INTERESTS).optional(),
  languages: z.array(z.string().trim().min(1).max(40)).max(MAX_LANGUAGES).optional(),
});

/**
 * Confirmed against main-app's real `canProceed()` (PromoteScreen.tsx,
 * step 2): worldwide needs no location at all; radius/city scopes need
 * BOTH state and city; state scope needs state alone; country scope needs
 * only country (already required for every non-worldwide scope).
 */
function refineTargetingLocation<T extends z.infer<typeof targetingFieldsSchema>>(val: T, ctx: z.RefinementCtx): void {
  if (val.reachScope === "worldwide") return;
  if (!val.country) {
    ctx.addIssue({ code: "custom", message: "country is required for a non-worldwide reach scope", path: ["country"] });
    return;
  }
  if ((val.reachScope === "radius" || val.reachScope === "city") && (!val.state || !val.city)) {
    ctx.addIssue({ code: "custom", message: "state and city are both required for radius/city reach scope", path: ["city"] });
    return;
  }
  if (val.reachScope === "state" && !val.state) {
    ctx.addIssue({ code: "custom", message: "state is required for state reach scope", path: ["state"] });
  }
}

export const estimateReachSchema = targetingFieldsSchema.superRefine(refineTargetingLocation);
export type EstimateReachInput = z.infer<typeof estimateReachSchema>;

const DURATION_DAYS_MAX = 90;

export const calculateCostSchema = z.object({
  reachScope: z.enum(AD_REACH_SCOPES),
  durationDays: z.number().int().min(1).max(DURATION_DAYS_MAX),
});
export type CalculateCostInput = z.infer<typeof calculateCostSchema>;

const DATE_RE = /^\d{4}-\d{2}-\d{2}$/;

/**
 * Exactly one creative source, matching StepCreative.tsx's real
 * "From your content" / "Upload new" toggle: `contentType`+`contentId`
 * (an existing pulse_post/spark/vibe the caller owns — verified against
 * the real row in promoteService.ts, never trusted from this schema
 * alone) XOR `creativeUrl` (a plain URL string — this repo's real S3
 * presigned-upload pipeline, src/mediaRegistry.ts, is what a client would
 * call first to get one; no upload handling happens in this schema or
 * route).
 */
export const createCampaignSchema = targetingFieldsSchema
  .extend({
    format: z.enum(AD_FORMATS),
    contentType: z.enum(REACTION_CONTENT_TYPES).optional(),
    contentId: z.string().trim().min(1).max(128).optional(),
    // Medium round 10 (PRO-B11): an uploaded creative must be in our own storage.
    creativeUrl: z
      .string()
      .trim()
      .url()
      .max(2048)
      .refine((u) => isAppMediaUrl(u), { message: "The ad image or video must be uploaded through the app." })
      .optional(),
    headline: z.string().trim().max(60).optional(),
    ctaText: z.string().trim().max(40).optional(),
    goal: z.enum(AD_GOALS),
    // Medium round 10 (PRO-B11): a destination written as a link must be http(s).
    destinationValue: z
      .string()
      .trim()
      .max(256)
      .refine((v) => !/^[a-z][a-z0-9+.-]*:/i.test(v) || /^https?:\/\/[^\s]+$/i.test(v), {
        message: "A link must start with http:// or https://",
      })
      .optional(),
    deviceTarget: z.enum(AD_DEVICE_TARGETS).default("all"),
    frequencyCapPerDay: z.number().int().min(1).max(20).default(3),
    startDate: z.string().regex(DATE_RE, "startDate must be an ISO yyyy-mm-dd date"),
    endDate: z.string().regex(DATE_RE, "endDate must be an ISO yyyy-mm-dd date"),
  })
  .superRefine((val, ctx) => {
    refineTargetingLocation(val, ctx);

    const hasExistingContent = !!val.contentType && !!val.contentId;
    const hasUpload = !!val.creativeUrl;
    if (hasExistingContent === hasUpload) {
      ctx.addIssue({
        code: "custom",
        message: "Provide exactly one creative source: either (contentType and contentId) or creativeUrl, not both or neither.",
        path: ["creativeUrl"],
      });
    }

    if (val.endDate < val.startDate) {
      ctx.addIssue({ code: "custom", message: "endDate must not be before startDate", path: ["endDate"] });
    }

    // Low round 10 (PRO-B06): no start date in the past, no run longer than
    // the longest duration the cost check allows. "Past" allows a day of
    // slack so a start date picked late at night anywhere in the world is
    // still today for that person.
    const DAY_MS = 86_400_000;
    const start = Date.parse(`${val.startDate}T00:00:00Z`);
    const end = Date.parse(`${val.endDate}T00:00:00Z`);
    const real = (t: number, d: string) => !Number.isNaN(t) && new Date(t).toISOString().slice(0, 10) === d;
    if (!real(start, val.startDate) || !real(end, val.endDate)) {
      ctx.addIssue({ code: "custom", message: "That date doesn't exist.", path: ["startDate"] });
      return;
    }
    const todayUtc = Date.parse(`${new Date().toISOString().slice(0, 10)}T00:00:00Z`);
    if (start < todayUtc - DAY_MS) {
      ctx.addIssue({ code: "custom", message: "The start date can't be in the past.", path: ["startDate"] });
    }
    if ((end - start) / DAY_MS > DURATION_DAYS_MAX) {
      ctx.addIssue({ code: "custom", message: `A campaign can run for at most ${DURATION_DAYS_MAX} days.`, path: ["endDate"] });
    }
  });
export type CreateCampaignInput = z.infer<typeof createCampaignSchema>;

export const campaignIdParamSchema = z.object({
  id: z.string().uuid("id must be a valid campaign id"),
});
export type CampaignIdParam = z.infer<typeof campaignIdParamSchema>;

export const payCampaignSchema = z.object({
  paymentMethod: z.enum(["razorpay", "skrim_coins"]),
});
export type PayCampaignInput = z.infer<typeof payCampaignSchema>;
