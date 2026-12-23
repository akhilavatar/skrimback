// -----------------------------------------------------------------------------
// src/promoteRegistry.ts
//
// Phase 17A — real Promote/Ads backend. See
// src/services/promoteService.ts's module doc comment for the full root
// cause and the confirmed main-app wire-contract mismatches this task
// found (and deliberately did not silently work around).
//
// Reuses this repo's EXISTING real Razorpay infrastructure end to end —
// src/paymentsRegistry.ts's POST /payments/create-order/verify, unchanged
// in shape — rather than building a second payment system.
// `purchaseType: "ad_campaign"` was already reserved there.
//
// Routes (all requireJwtAuth — accessToken-only, same single checkpoint
// every other authenticated route in this repo uses):
//   GET  /promote/eligibility        — real Creator-eligibility check
//     (see promoteService.ts's checkEligibility doc comment for the
//     definition used — no isCreator/role flag exists anywhere in this
//     repo's schema).
//   POST /promote/estimate-reach     — a REAL count against Phase 1's
//     users table, presented as a ±15% range.
//   POST /promote/calculate-cost     — real flat-rate pricing (this
//     app's confirmed SCOPE_PRICE_PER_DAY/DURATION_MULTIPLIER table) +
//     server-computed GST — never trusts a client-supplied price.
//   POST /ad-campaigns               — creates a campaign
//     (status: 'pending_payment'), eligibility- and content-ownership-
//     checked, cost server-recomputed and persisted.
//   POST /ad-campaigns/:id/pay       — {paymentMethod: 'razorpay'|
//     'skrim_coins'}. razorpay creates a real order (activation happens
//     later, via POST /payments/verify — see paymentsRegistry.ts's
//     updated verify handler); skrim_coins debits real coins and
//     activates immediately.
//   GET  /ad-campaigns               — the caller's own campaigns.
//   POST /ad-campaigns/:id/{pause,resume} — owner-only lifecycle actions.
//
// Phase 17B — real ad delivery (see src/services/promoteService.ts's own
// Phase 17B section doc comments for the full design):
//   POST /ad-campaigns/:id/click     — any authenticated viewer. Records a
//     real click (deduped within config.adClickDedupWindowMs), 404 for a
//     nonexistent campaign.
//   GET  /ad-campaigns/:id/dashboard — owner-only (404, not 403, for a
//     campaign that exists but isn't the caller's own — same
//     don't-leak-existence posture fetchOwnCampaign already established
//     for pay/pause/resume above). Real impressions/clicks/CTR/per-day
//     breakdown/persisted cost — never fabricated.
// Ad SELECTION itself (`selectAdForUser`) is not a route here — it's
// called directly from src/contentRegistry.ts's GET /posts/GET /sparks
// feed-listing handlers, which is where a real ad actually gets spliced
// into a viewer's feed and its impression recorded.
//
// Rate limiting: config.promoteRateLimits, same TokenBucketRateLimiter
// machinery as every other HTTP route in this repo, keyed by the
// authenticated requester's userId.
// -----------------------------------------------------------------------------

import { Router } from "express";
import type { NextFunction, Request, Response } from "express";
import { config } from "./config.js";
import { requireJwtAuth } from "./middleware/requireJwtAuth.js";
import { TokenBucketRateLimiter } from "./ratelimit/tokenBucket.js";
import { requireMoneyAge } from "./services/moneyAgeGate.js";
import { logWarn, logAudit } from "./logger.js";
import { sendValidationError } from "./utils/httpResponse.js";
import {
  estimateReachSchema,
  calculateCostSchema,
  createCampaignSchema,
  campaignIdParamSchema,
  payCampaignSchema,
} from "./validators/promoteSchemas.js";
import {
  checkEligibility,
  estimateReach,
  calculateCost,
  createCampaign,
  listCampaigns,
  payCampaign,
  pauseCampaign,
  resumeCampaign,
  recordAdClick,
  markAdImpression,
  getCampaignDashboard,
} from "./services/promoteService.js";
import { z } from "zod";
import { promoteRequestsTotal, adClicksRecordedTotal } from "./metrics/definitions.js";

const eligibilityLimiter = new TokenBucketRateLimiter("http-promote-eligibility");
const estimateLimiter = new TokenBucketRateLimiter("http-promote-estimate");
// Medium round 10 (PRO-B11): cost quotes get their own bucket so moving the
// budget slider can't use up the reach estimate's allowance.
const costLimiter = new TokenBucketRateLimiter("http-promote-cost");
const campaignCreateLimiter = new TokenBucketRateLimiter("http-promote-campaign-create");
const campaignManageLimiter = new TokenBucketRateLimiter("http-promote-campaign-manage");
const campaignClickLimiter = new TokenBucketRateLimiter("http-promote-campaign-click");

const ELIGIBILITY_RATE_LIMIT = config.promoteRateLimits.eligibility;
const ESTIMATE_RATE_LIMIT = config.promoteRateLimits.estimate;
const CAMPAIGN_CREATE_RATE_LIMIT = config.promoteRateLimits.campaignCreate;
const CAMPAIGN_MANAGE_RATE_LIMIT = config.promoteRateLimits.campaignManage;
const CAMPAIGN_CLICK_RATE_LIMIT = config.promoteRateLimits.click;

const promoteRouter = Router();

function rateLimited(res: Response, action: string): void {
  promoteRequestsTotal.inc({ action, outcome: "rate_limited" });
  res.status(429).json({ success: false, error: "Too many requests. Try again later." });
}

promoteRouter.get("/promote/eligibility", requireJwtAuth, (req: Request, res: Response, next: NextFunction) => {
  const userId = req.authUser!.userId;
  (async () => {
    const allowed = await eligibilityLimiter.consume(userId, ELIGIBILITY_RATE_LIMIT);
    if (!allowed) {
      logWarn("Promote eligibility rate limited", { userId });
      rateLimited(res, "eligibility");
      return;
    }

    const result = await checkEligibility(userId);
    promoteRequestsTotal.inc({ action: "eligibility", outcome: "success" });
    res.json({ success: true, ...result });
  })().catch(next);
});

promoteRouter.post("/promote/estimate-reach", requireJwtAuth, (req: Request, res: Response, next: NextFunction) => {
  const parsed = estimateReachSchema.safeParse(req.body);
  if (!parsed.success) {
    promoteRequestsTotal.inc({ action: "estimate_reach", outcome: "invalid" });
    sendValidationError(res, parsed.error.issues[0]?.message ?? "Invalid request body");
    return;
  }
  const userId = req.authUser!.userId;

  (async () => {
    const allowed = await estimateLimiter.consume(userId, ESTIMATE_RATE_LIMIT);
    if (!allowed) {
      logWarn("Promote estimate-reach rate limited", { userId });
      rateLimited(res, "estimate_reach");
      return;
    }

    const reach = await estimateReach(parsed.data);
    promoteRequestsTotal.inc({ action: "estimate_reach", outcome: "success" });
    res.json({ success: true, estimatedReach: reach });
  })().catch(next);
});

promoteRouter.post("/promote/calculate-cost", requireJwtAuth, (req: Request, res: Response, next: NextFunction) => {
  const parsed = calculateCostSchema.safeParse(req.body);
  if (!parsed.success) {
    promoteRequestsTotal.inc({ action: "calculate_cost", outcome: "invalid" });
    sendValidationError(res, parsed.error.issues[0]?.message ?? "Invalid request body");
    return;
  }
  const userId = req.authUser!.userId;

  (async () => {
    const allowed = await costLimiter.consume(userId, ESTIMATE_RATE_LIMIT);
    if (!allowed) {
      logWarn("Promote calculate-cost rate limited", { userId });
      rateLimited(res, "calculate_cost");
      return;
    }

    const cost = calculateCost(parsed.data.reachScope, parsed.data.durationDays);
    promoteRequestsTotal.inc({ action: "calculate_cost", outcome: "success" });
    res.json({ success: true, cost });
  })().catch(next);
});

promoteRouter.post("/ad-campaigns", requireJwtAuth, (req: Request, res: Response, next: NextFunction) => {
  const parsed = createCampaignSchema.safeParse(req.body);
  if (!parsed.success) {
    promoteRequestsTotal.inc({ action: "campaign_create", outcome: "invalid" });
    sendValidationError(res, parsed.error.issues[0]?.message ?? "Invalid request body");
    return;
  }
  const userId = req.authUser!.userId;

  (async () => {
    const allowed = await campaignCreateLimiter.consume(userId, CAMPAIGN_CREATE_RATE_LIMIT);
    if (!allowed) {
      logWarn("Ad campaign create rate limited", { userId });
      rateLimited(res, "campaign_create");
      return;
    }

    const result = await createCampaign(userId, parsed.data);

    if (result.outcome === "not_eligible") {
      promoteRequestsTotal.inc({ action: "campaign_create", outcome: "not_eligible" });
      // Creator round 3: `reason` says which step is missing (NEEDS_POST / AGE_CHECK_NEEDED).
      res.status(403).json({ success: false, code: "NOT_ELIGIBLE", reason: result.code ?? null, error: result.reason });
      return;
    }
    if (result.outcome === "content_not_found") {
      promoteRequestsTotal.inc({ action: "campaign_create", outcome: "not_found" });
      res.status(404).json({ success: false, error: "The referenced content was not found." });
      return;
    }
    if (result.outcome === "content_not_owned") {
      promoteRequestsTotal.inc({ action: "campaign_create", outcome: "forbidden" });
      res.status(403).json({ success: false, error: "You can only promote your own content." });
      return;
    }

    logAudit("ad_campaign_created", { actorUserId: userId, campaignId: result.campaign.id }, true);
    promoteRequestsTotal.inc({ action: "campaign_create", outcome: "success" });
    res.status(201).json({
      success: true,
      campaignId: result.campaign.id,
      amountDuePaise: result.campaign.totalPaise,
      breakdown: { baseCostPaise: result.campaign.basCostPaise, gstPaise: result.campaign.gstPaise, totalPaise: result.campaign.totalPaise },
      campaign: result.campaign,
    });
  })().catch(next);
});

promoteRouter.get("/ad-campaigns", requireJwtAuth, (req: Request, res: Response, next: NextFunction) => {
  const userId = req.authUser!.userId;
  (async () => {
    const allowed = await campaignManageLimiter.consume(userId, CAMPAIGN_MANAGE_RATE_LIMIT);
    if (!allowed) {
      logWarn("Ad campaign list rate limited", { userId });
      rateLimited(res, "campaign_list");
      return;
    }

    const campaigns = await listCampaigns(userId);
    promoteRequestsTotal.inc({ action: "campaign_list", outcome: "success" });
    res.json({ success: true, campaigns });
  })().catch(next);
});

promoteRouter.post("/ad-campaigns/:id/pay", requireJwtAuth, (req: Request, res: Response, next: NextFunction) => {
  const paramsParsed = campaignIdParamSchema.safeParse(req.params);
  if (!paramsParsed.success) {
    promoteRequestsTotal.inc({ action: "campaign_pay", outcome: "invalid" });
    sendValidationError(res, "Invalid campaign id");
    return;
  }
  const bodyParsed = payCampaignSchema.safeParse(req.body);
  if (!bodyParsed.success) {
    promoteRequestsTotal.inc({ action: "campaign_pay", outcome: "invalid" });
    sendValidationError(res, bodyParsed.error.issues[0]?.message ?? "Invalid request body");
    return;
  }
  const { id: campaignId } = paramsParsed.data;
  const { paymentMethod } = bodyParsed.data;
  const userId = req.authUser!.userId;

  (async () => {
    const allowed = await campaignManageLimiter.consume(userId, CAMPAIGN_MANAGE_RATE_LIMIT);
    if (!allowed) {
      logWarn("Ad campaign pay rate limited", { userId, campaignId });
      rateLimited(res, "campaign_pay");
      return;
    }

    // Creator round 3: paying for an ad needs an 18+ date of birth on file.
    if (!(await requireMoneyAge(userId, res))) {
      promoteRequestsTotal.inc({ action: "campaign_pay", outcome: "age_check" });
      return;
    }

    const result = await payCampaign(userId, campaignId, paymentMethod);

    if (result.outcome === "not_found") {
      promoteRequestsTotal.inc({ action: "campaign_pay", outcome: "not_found" });
      res.status(404).json({ success: false, error: "Campaign not found." });
      return;
    }
    if (result.outcome === "already_processed") {
      promoteRequestsTotal.inc({ action: "campaign_pay", outcome: "conflict" });
      res.status(409).json({ success: false, error: "This campaign has already been paid for or is no longer awaiting payment." });
      return;
    }
    if (result.outcome === "insufficient_coins") {
      promoteRequestsTotal.inc({ action: "campaign_pay", outcome: "insufficient_coins" });
      res.status(402).json({ success: false, code: "INSUFFICIENT_COINS", error: "Not enough Skrim Coins to cover this campaign.", coinsNeeded: result.coinsNeeded, balance: result.balance });
      return;
    }
    if (result.outcome === "razorpay_order") {
      promoteRequestsTotal.inc({ action: "campaign_pay", outcome: "success" });
      res.json({
        success: true,
        paymentMethod: "razorpay",
        orderId: result.order.orderId,
        amount: result.order.amount,
        currency: result.order.currency,
        keyId: config.razorpay.keyId,
      });
      return;
    }

    // coins_paid — already activated real-time, no further client action needed.
    promoteRequestsTotal.inc({ action: "campaign_pay", outcome: "success" });
    res.json({
      success: true,
      paymentMethod: "skrim_coins",
      coinsDebited: result.coinsDebited,
      balance: result.balance,
      campaign: result.campaign,
    });
  })().catch(next);
});

promoteRouter.post("/ad-campaigns/:id/pause", requireJwtAuth, (req: Request, res: Response, next: NextFunction) => {
  const paramsParsed = campaignIdParamSchema.safeParse(req.params);
  if (!paramsParsed.success) {
    promoteRequestsTotal.inc({ action: "campaign_pause", outcome: "invalid" });
    sendValidationError(res, "Invalid campaign id");
    return;
  }
  const { id: campaignId } = paramsParsed.data;
  const userId = req.authUser!.userId;

  (async () => {
    const allowed = await campaignManageLimiter.consume(userId, CAMPAIGN_MANAGE_RATE_LIMIT);
    if (!allowed) {
      logWarn("Ad campaign pause rate limited", { userId, campaignId });
      rateLimited(res, "campaign_pause");
      return;
    }

    const result = await pauseCampaign(userId, campaignId);
    if (result.outcome === "not_found") {
      promoteRequestsTotal.inc({ action: "campaign_pause", outcome: "not_found" });
      res.status(404).json({ success: false, error: "Campaign not found." });
      return;
    }
    if (result.outcome === "conflict") {
      promoteRequestsTotal.inc({ action: "campaign_pause", outcome: "conflict" });
      res.status(409).json({ success: false, error: "Only an active campaign can be paused." });
      return;
    }

    promoteRequestsTotal.inc({ action: "campaign_pause", outcome: "success" });
    res.json({ success: true, campaign: result.campaign });
  })().catch(next);
});

promoteRouter.post("/ad-campaigns/:id/resume", requireJwtAuth, (req: Request, res: Response, next: NextFunction) => {
  const paramsParsed = campaignIdParamSchema.safeParse(req.params);
  if (!paramsParsed.success) {
    promoteRequestsTotal.inc({ action: "campaign_resume", outcome: "invalid" });
    sendValidationError(res, "Invalid campaign id");
    return;
  }
  const { id: campaignId } = paramsParsed.data;
  const userId = req.authUser!.userId;

  (async () => {
    const allowed = await campaignManageLimiter.consume(userId, CAMPAIGN_MANAGE_RATE_LIMIT);
    if (!allowed) {
      logWarn("Ad campaign resume rate limited", { userId, campaignId });
      rateLimited(res, "campaign_resume");
      return;
    }

    const result = await resumeCampaign(userId, campaignId);
    if (result.outcome === "not_found") {
      promoteRequestsTotal.inc({ action: "campaign_resume", outcome: "not_found" });
      res.status(404).json({ success: false, error: "Campaign not found." });
      return;
    }
    if (result.outcome === "conflict") {
      promoteRequestsTotal.inc({ action: "campaign_resume", outcome: "conflict" });
      res.status(409).json({ success: false, error: "Only a paused campaign can be resumed." });
      return;
    }

    promoteRequestsTotal.inc({ action: "campaign_resume", outcome: "success" });
    res.json({ success: true, campaign: result.campaign });
  })().catch(next);
});

// -----------------------------------------------------------------------------
// Phase 17B — real ad delivery: click tracking + owner dashboard.
// -----------------------------------------------------------------------------

promoteRouter.post("/ad-campaigns/:id/click", requireJwtAuth, (req: Request, res: Response, next: NextFunction) => {
  const paramsParsed = campaignIdParamSchema.safeParse(req.params);
  if (!paramsParsed.success) {
    promoteRequestsTotal.inc({ action: "campaign_click", outcome: "invalid" });
    sendValidationError(res, "Invalid campaign id");
    return;
  }
  const { id: campaignId } = paramsParsed.data;
  const viewerUserId = req.authUser!.userId;

  (async () => {
    const allowed = await campaignClickLimiter.consume(viewerUserId, CAMPAIGN_CLICK_RATE_LIMIT);
    if (!allowed) {
      logWarn("Ad campaign click rate limited", { viewerUserId, campaignId });
      promoteRequestsTotal.inc({ action: "campaign_click", outcome: "rate_limited" });
      res.status(429).json({ success: false, error: "Too many requests. Try again later." });
      return;
    }

    const result = await recordAdClick(viewerUserId, campaignId);
    if (result.outcome === "not_found") {
      promoteRequestsTotal.inc({ action: "campaign_click", outcome: "not_found" });
      res.status(404).json({ success: false, error: "Campaign not found." });
      return;
    }

    adClicksRecordedTotal.inc({ outcome: result.outcome });
    if (result.outcome === "recorded") {
      logAudit("ad_campaign_clicked", { actorUserId: viewerUserId, campaignId }, true);
    }
    promoteRequestsTotal.inc({ action: "campaign_click", outcome: "success" });
    res.json({ success: true, counted: result.outcome === "recorded" });
  })().catch(next);
});

// PRO-B10: the app reports when an ad was actually seen, or dismissed.
const adImpressionLimiter = new TokenBucketRateLimiter("http-promote-ad-impression");
const adImpressionParamSchema = z.object({ id: z.string().uuid() });

for (const [path, kind] of [
  ["/ad-impressions/:id/viewed", "viewed"],
  ["/ad-impressions/:id/dismiss", "dismissed"],
] as const) {
  promoteRouter.post(path, requireJwtAuth, (req: Request, res: Response, next: NextFunction) => {
    const parsed = adImpressionParamSchema.safeParse(req.params);
    if (!parsed.success) {
      sendValidationError(res, "Invalid impression id");
      return;
    }
    const viewerUserId = req.authUser!.userId;
    (async () => {
      const allowed = await adImpressionLimiter.consume(viewerUserId, CAMPAIGN_CLICK_RATE_LIMIT);
      if (!allowed) {
        res.status(429).json({ success: false, error: "Too many requests. Try again later." });
        return;
      }
      const result = await markAdImpression(viewerUserId, parsed.data.id, kind);
      if (result.outcome === "not_found") {
        res.status(404).json({ success: false, error: "Ad not found." });
        return;
      }
      if (kind === "dismissed") logAudit("ad_dismissed", { actorUserId: viewerUserId, impressionId: parsed.data.id }, false);
      res.json({ success: true });
    })().catch(next);
  });
}

promoteRouter.get("/ad-campaigns/:id/dashboard", requireJwtAuth, (req: Request, res: Response, next: NextFunction) => {
  const paramsParsed = campaignIdParamSchema.safeParse(req.params);
  if (!paramsParsed.success) {
    promoteRequestsTotal.inc({ action: "campaign_dashboard", outcome: "invalid" });
    sendValidationError(res, "Invalid campaign id");
    return;
  }
  const { id: campaignId } = paramsParsed.data;
  const userId = req.authUser!.userId;

  (async () => {
    const allowed = await campaignManageLimiter.consume(userId, CAMPAIGN_MANAGE_RATE_LIMIT);
    if (!allowed) {
      logWarn("Ad campaign dashboard rate limited", { userId, campaignId });
      rateLimited(res, "campaign_dashboard");
      return;
    }

    const result = await getCampaignDashboard(userId, campaignId);
    if (result.outcome === "not_found") {
      promoteRequestsTotal.inc({ action: "campaign_dashboard", outcome: "not_found" });
      res.status(404).json({ success: false, error: "Campaign not found." });
      return;
    }

    promoteRequestsTotal.inc({ action: "campaign_dashboard", outcome: "success" });
    res.json({ success: true, dashboard: result.dashboard });
  })().catch(next);
});

export { promoteRouter };
