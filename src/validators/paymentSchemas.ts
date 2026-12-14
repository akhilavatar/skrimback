// -----------------------------------------------------------------------------
// Input validation for the payments routes (src/paymentsRegistry.ts). Same
// conventions as validators/backupCodeSchemas.ts: plain zod object schemas,
// safeParse, bounded string lengths.
// -----------------------------------------------------------------------------

import { z } from "zod";

/**
 * `amount` is in the smallest currency unit (paise for INR) — Razorpay's
 * own API contract, not something this service converts. Minimum 100
 * (Razorpay's own documented minimum order amount, i.e. ₹1) and a generous
 * upper-bound sanity ceiling (₹10,00,000) — not a business rule, just an
 * anti-abuse guard against an absurd order amount; revisit if a real
 * purchase type legitimately needs more.
 *
 * `purchaseType` is deliberately an open, format-constrained string rather
 * than a fixed enum (main-app may add new purchase types — subscriptions,
 * ad campaigns, coin packs, etc. — without needing a signaling-repo change
 * for each one), matching this repo's existing `category` convention
 * (streamSchemas.ts). See metrics/definitions.ts's paymentOrdersCreatedTotal
 * doc comment for how this openness is kept from blowing up Prometheus
 * label cardinality.
 *
 * `referenceId` (fix: Phase 14 payment-enforcement gap, found during Phase
 * 16 scoping) — a generic, purchase-type-scoped target identifier (see
 * migration 1732700000000's doc comment). Required when
 * `purchaseType === 'world_subscription'`: worldsService.ts's
 * hasValidWorldPayment can only find this order later (from
 * joinWorld/requestJoinWorld/approveJoinRequest) by matching
 * (userId, 'world_subscription', worldId) — an order created without a
 * referenceId would verify successfully but then be permanently
 * unmatchable to any world, silently stranding the payer.
 *
 * Also required when `purchaseType === 'ad_campaign'` (Phase 17A) — same
 * exact reasoning, for a real ad campaign instead of a world:
 * promoteService.ts's maybeActivateAdCampaignPurchase matches a verified
 * order back to a specific `ad_campaigns` row via (orderId, userId),
 * reading its persisted `reference_id` (the campaignId) to know which
 * campaign to activate. In practice this route is never called directly
 * with a client-supplied campaignId for `ad_campaign` purchases —
 * src/promoteRegistry.ts's own `POST /ad-campaigns/:id/pay` calls
 * paymentsService.ts's createOrder internally, passing the campaign's own
 * id as referenceId — but the `.refine` below still enforces it here, at
 * the one shared choke point, rather than trusting every future caller to
 * remember. Optional for every other purchaseType, unchanged.
 */
export const createOrderSchema = z
  .object({
    amount: z.number().int().min(100).max(100_000_000),
    currency: z
      .string()
      .regex(/^[A-Z]{3}$/, "currency must be a 3-letter ISO 4217 code")
      .default("INR"),
    purchaseType: z
      .string()
      .min(1)
      .max(64)
      .regex(
        /^[a-z][a-z0-9_]*$/,
        "purchaseType must be lowercase snake_case (e.g. world_subscription, ad_campaign, coin_pack)",
      ),
    referenceId: z.string().min(1).max(128).optional(),
  })
  .refine((val) => val.purchaseType !== "world_subscription" || !!val.referenceId, {
    message: "referenceId (the target worldId) is required when purchaseType is 'world_subscription'",
    path: ["referenceId"],
  })
  .refine((val) => val.purchaseType !== "ad_campaign" || !!val.referenceId, {
    message: "referenceId (the target campaignId) is required when purchaseType is 'ad_campaign'",
    path: ["referenceId"],
  });

export type CreateOrderInput = z.infer<typeof createOrderSchema>;

export const verifyPaymentSchema = z.object({
  razorpay_order_id: z.string().min(1).max(128),
  razorpay_payment_id: z.string().min(1).max(128),
  razorpay_signature: z.string().min(1).max(256),
});

export type VerifyPaymentInput = z.infer<typeof verifyPaymentSchema>;
