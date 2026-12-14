// -----------------------------------------------------------------------------
// src/creatorAnalyticsRegistry.ts
//
// Creator Dashboard REST routes. Real aggregation over this repo's already-
// real data (content_views, content_reactions, content_comments, reposts,
// follows, payment_orders/worlds) behind main-app's CreatorDashboardScreen.tsx,
// which today renders all five tabs from 100% hardcoded mock data
// (src/lib/mock/monetizationMockData.ts). See
// src/services/creatorAnalyticsService.ts's module doc comment for the full
// design, including a confirmed real wire-contract mismatch for two of the
// five routes (Overview/Audience) — flagged there, not silently resolved.
//
// Routes (all requireJwtAuth — accessToken-only, same single checkpoint
// every other authenticated route in this repo uses; every route operates
// ONLY on the caller's own content/audience — there is no "view another
// creator's dashboard" capability here, nor was one requested):
//   GET /creator/overview?range=7d|30d — totalViews/reach/followerCount/
//     followerGrowthPct/engagementRate, all real (see
//     creatorAnalyticsService.ts's getCreatorOverview).
//   GET /creator/content?type=reels|posts|stories&sort=views — real
//     per-item views/sparks(reactions)/comments/reshares. No
//     avgWatchPct/completionPct fields — this app has no watch-duration
//     tracking (see getCreatorOverview's sibling, listCreatorContent, doc
//     comment).
//   GET /creator/audience — totalFollowers + a real location breakdown
//     (or an explicit "not enough data" empty state) + real topFans by
//     interaction count. NEVER a gender/age breakdown — this app has no
//     such profile fields (see getCreatorAudience's doc comment).
//   GET /creator/live — always {available: false, reason:
//     "live_stats_not_yet_tracked"} — this app has no past-livestream-
//     session data source anywhere (see getCreatorLiveStats's doc comment).
//   GET /creator/earnings?range=7d|30d — real Worlds subscription revenue
//     (Phase 17b's existing payment infra, aggregated across every world
//     the caller owns) plus explicit, honest zeros (not fabricated
//     numbers) for coin tips (no such mechanism exists) and ad revenue
//     (Phase 17/Promote has no payment backend yet).
// -----------------------------------------------------------------------------

import { Router } from "express";
import type { NextFunction, Request, Response } from "express";
import { config } from "./config.js";
import { requireJwtAuth } from "./middleware/requireJwtAuth.js";
import { TokenBucketRateLimiter } from "./ratelimit/tokenBucket.js";
import { logWarn } from "./logger.js";
import { sendValidationError } from "./utils/httpResponse.js";
import { analyticsRangeQuerySchema, listCreatorContentQuerySchema } from "./validators/creatorAnalyticsSchemas.js";
import {
  getCreatorOverview,
  listCreatorContent,
  getCreatorAudience,
  getCreatorLiveStats,
  getCreatorEarnings,
} from "./services/creatorAnalyticsService.js";
import { creatorAnalyticsRequestsTotal } from "./metrics/definitions.js";

const readLimiter = new TokenBucketRateLimiter("http-creator-analytics-read");
const READ_RATE_LIMIT = config.creatorAnalyticsRateLimits.read;

const creatorAnalyticsRouter = Router();

function rateLimited(res: Response, action: "overview" | "content" | "audience" | "live" | "earnings"): void {
  creatorAnalyticsRequestsTotal.inc({ action, outcome: "rate_limited" });
  res.status(429).json({ success: false, error: "Too many requests. Try again later." });
}

creatorAnalyticsRouter.get("/creator/overview", requireJwtAuth, (req: Request, res: Response, next: NextFunction) => {
  const queryParsed = analyticsRangeQuerySchema.safeParse(req.query);
  if (!queryParsed.success) {
    sendValidationError(res, "Invalid range");
    return;
  }
  const callerUserId = req.authUser!.userId;

  (async () => {
    const allowed = await readLimiter.consume(callerUserId, READ_RATE_LIMIT);
    if (!allowed) {
      logWarn("Creator overview read rate limited", { callerUserId });
      rateLimited(res, "overview");
      return;
    }

    const overview = await getCreatorOverview(callerUserId, queryParsed.data.range);
    creatorAnalyticsRequestsTotal.inc({ action: "overview", outcome: "success" });
    res.status(200).json({ success: true, ...overview });
  })().catch(next);
});

creatorAnalyticsRouter.get("/creator/content", requireJwtAuth, (req: Request, res: Response, next: NextFunction) => {
  const queryParsed = listCreatorContentQuerySchema.safeParse(req.query);
  if (!queryParsed.success) {
    sendValidationError(res, "Invalid type/sort/limit/offset");
    return;
  }
  const callerUserId = req.authUser!.userId;

  (async () => {
    const allowed = await readLimiter.consume(callerUserId, READ_RATE_LIMIT);
    if (!allowed) {
      logWarn("Creator content read rate limited", { callerUserId });
      rateLimited(res, "content");
      return;
    }

    const items = await listCreatorContent(callerUserId, queryParsed.data);
    creatorAnalyticsRequestsTotal.inc({ action: "content", outcome: "success" });
    res.status(200).json({ success: true, items });
  })().catch(next);
});

creatorAnalyticsRouter.get("/creator/audience", requireJwtAuth, (req: Request, res: Response, next: NextFunction) => {
  const callerUserId = req.authUser!.userId;

  (async () => {
    const allowed = await readLimiter.consume(callerUserId, READ_RATE_LIMIT);
    if (!allowed) {
      logWarn("Creator audience read rate limited", { callerUserId });
      rateLimited(res, "audience");
      return;
    }

    const audience = await getCreatorAudience(callerUserId);
    creatorAnalyticsRequestsTotal.inc({ action: "audience", outcome: "success" });
    res.status(200).json({ success: true, ...audience });
  })().catch(next);
});

creatorAnalyticsRouter.get("/creator/live", requireJwtAuth, (req: Request, res: Response, next: NextFunction) => {
  const callerUserId = req.authUser!.userId;

  (async () => {
    const allowed = await readLimiter.consume(callerUserId, READ_RATE_LIMIT);
    if (!allowed) {
      logWarn("Creator live-stats read rate limited", { callerUserId });
      rateLimited(res, "live");
      return;
    }

    const live = await getCreatorLiveStats();
    creatorAnalyticsRequestsTotal.inc({ action: "live", outcome: "success" });
    res.status(200).json({ success: true, ...live });
  })().catch(next);
});

creatorAnalyticsRouter.get("/creator/earnings", requireJwtAuth, (req: Request, res: Response, next: NextFunction) => {
  const queryParsed = analyticsRangeQuerySchema.safeParse(req.query);
  if (!queryParsed.success) {
    sendValidationError(res, "Invalid range");
    return;
  }
  const callerUserId = req.authUser!.userId;

  (async () => {
    const allowed = await readLimiter.consume(callerUserId, READ_RATE_LIMIT);
    if (!allowed) {
      logWarn("Creator earnings read rate limited", { callerUserId });
      rateLimited(res, "earnings");
      return;
    }

    const earnings = await getCreatorEarnings(callerUserId, queryParsed.data.range);
    creatorAnalyticsRequestsTotal.inc({ action: "earnings", outcome: "success" });
    res.status(200).json({ success: true, ...earnings });
  })().catch(next);
});

export { creatorAnalyticsRouter };
