// -----------------------------------------------------------------------------
// src/userStatsRegistry.ts
//
// Engagement stats REST routes — Pulse Score, Blaze Run streak, badges,
// Daily Missions. Real backend replacing main-app's src/lib/mock/
// achievementEngine.ts, which computed/stored all of this in localStorage,
// entirely disconnected from real user activity (confirmed before this
// task by reading that file in full — a `Math.random() > 0.6` progress
// simulator, a 10s-interval fake tick). See
// src/services/userStatsService.ts's module doc comment for the real
// triggers this now ties into (content create, reaction received, comment
// created — wired into contentRegistry.ts/reactionsRegistry.ts/
// commentsRegistry.ts, not new routes on this file) and the exact real
// point values/badge thresholds/mission targets/rewards matched from
// main-app source.
//
// Routes (all requireJwtAuth — accessToken-only, same single checkpoint
// every other authenticated route in this repo uses):
//   GET  /user-stats/me — {pulseScore, rank, blazeRunDays, isAtRisk,
//     badges}. `rank` is a live O(n) count (see
//     userStatsService.ts's getUserStatsSummary doc comment on that
//     scale caveat). `isAtRisk` is computed purely from
//     blaze_run_last_active_date vs. today/yesterday, never a stored flag.
//   GET  /daily-missions — today's 4 mission rows for the caller,
//     auto-seeded with progress=0 the first time they're requested on a
//     new calendar day (the "resets daily" behavior).
//   POST /daily-missions/:missionKey/claim — only succeeds if that
//     mission is completed and not yet claimed for today; credits real
//     coins via coinsService.ts's creditCoins on success (Phase 8A's
//     existing atomic ledger — no second coin mechanism built here).
// -----------------------------------------------------------------------------

import { Router } from "express";
import type { NextFunction, Request, Response } from "express";
import { config } from "./config.js";
import { requireJwtAuth } from "./middleware/requireJwtAuth.js";
import { TokenBucketRateLimiter } from "./ratelimit/tokenBucket.js";
import { logInfo, logWarn } from "./logger.js";
import { sendValidationError } from "./utils/httpResponse.js";
import { missionKeyParamSchema } from "./validators/userStatsSchemas.js";
import { getUserStatsSummary, getTodayMissions, claimMission } from "./services/userStatsService.js";
import { userStatsRequestsTotal } from "./metrics/definitions.js";

const readLimiter = new TokenBucketRateLimiter("http-user-stats-read");
const writeLimiter = new TokenBucketRateLimiter("http-user-stats-write");
const READ_RATE_LIMIT = config.userStatsRateLimits.read;
const WRITE_RATE_LIMIT = config.userStatsRateLimits.write;

const userStatsRouter = Router();

function rateLimited(res: Response, action: "me" | "missions_list" | "missions_claim"): void {
  userStatsRequestsTotal.inc({ action, outcome: "rate_limited" });
  res.status(429).json({ success: false, error: "Too many requests. Try again later." });
}

userStatsRouter.get("/user-stats/me", requireJwtAuth, (req: Request, res: Response, next: NextFunction) => {
  const callerUserId = req.authUser!.userId;

  (async () => {
    const allowed = await readLimiter.consume(callerUserId, READ_RATE_LIMIT);
    if (!allowed) {
      logWarn("User stats read rate limited", { callerUserId });
      rateLimited(res, "me");
      return;
    }

    const summary = await getUserStatsSummary(callerUserId);
    userStatsRequestsTotal.inc({ action: "me", outcome: "success" });
    res.status(200).json({ success: true, ...summary });
  })().catch(next);
});

userStatsRouter.get("/daily-missions", requireJwtAuth, (req: Request, res: Response, next: NextFunction) => {
  const callerUserId = req.authUser!.userId;

  (async () => {
    const allowed = await readLimiter.consume(callerUserId, READ_RATE_LIMIT);
    if (!allowed) {
      logWarn("Daily missions list rate limited", { callerUserId });
      rateLimited(res, "missions_list");
      return;
    }

    const missions = await getTodayMissions(callerUserId);
    userStatsRequestsTotal.inc({ action: "missions_list", outcome: "success" });
    res.status(200).json({ success: true, missions });
  })().catch(next);
});

userStatsRouter.post("/daily-missions/:missionKey/claim", requireJwtAuth, (req: Request, res: Response, next: NextFunction) => {
  const paramsParsed = missionKeyParamSchema.safeParse(req.params);
  if (!paramsParsed.success) {
    sendValidationError(res, "Invalid missionKey");
    return;
  }
  const { missionKey } = paramsParsed.data;
  const callerUserId = req.authUser!.userId;

  (async () => {
    const allowed = await writeLimiter.consume(callerUserId, WRITE_RATE_LIMIT);
    if (!allowed) {
      logWarn("Daily mission claim rate limited", { missionKey, callerUserId });
      rateLimited(res, "missions_claim");
      return;
    }

    const result = await claimMission(callerUserId, missionKey);
    switch (result.outcome) {
      case "not_found":
        userStatsRequestsTotal.inc({ action: "missions_claim", outcome: "not_found" });
        res.status(404).json({ success: false, error: `No '${missionKey}' mission found for today.` });
        return;
      case "not_completed":
        userStatsRequestsTotal.inc({ action: "missions_claim", outcome: "not_completed" });
        res.status(400).json({ success: false, error: "This mission is not completed yet." });
        return;
      case "already_claimed":
        userStatsRequestsTotal.inc({ action: "missions_claim", outcome: "already_claimed" });
        res.status(409).json({ success: false, error: "This mission has already been claimed." });
        return;
      case "claimed":
        logInfo("Daily mission claimed", { missionKey, callerUserId, coinsCredited: result.coinsCredited });
        userStatsRequestsTotal.inc({ action: "missions_claim", outcome: "success" });
        res.status(200).json({ success: true, missionKey, coinsCredited: result.coinsCredited, balance: result.balance });
        return;
    }
  })().catch(next);
});

export { userStatsRouter };
