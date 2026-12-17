// -----------------------------------------------------------------------------
// src/discoverRegistry.ts
//
// Real discover (search + suggested creators) backend. Today, main-app's
// Discover screen (separate repo) fakes people-search, content-search, and
// suggested-creators entirely with a bundled mockUsers.ts array — nothing
// server-side backs any of it. This is the real backend for that screen;
// see src/services/discoverService.ts's module doc comment for the
// ILIKE-search scope decision and query design.
//
// Routes (both requireJwtAuth — accessToken-only, same single checkpoint
// every other authenticated route in this repo uses):
//   GET /discover/search?q=...             — combined {users, posts}
//     search result. `users` matches Phase 1's users table
//     (username/display_name); `posts` matches pulse_posts/sparks/vibes
//     (caption/text_content), merged newest-first across all three. Each
//     side independently paginated (limit/offset).
//   GET /discover/suggested-creators        — "popular accounts you don't
//     follow yet", capped at ~20. See discoverService.ts's
//     getSuggestedCreators doc comment — an intentionally simple
//     heuristic, not a real recommendation engine.
// -----------------------------------------------------------------------------

import { Router } from "express";
import type { NextFunction, Request, Response } from "express";
import { config } from "./config.js";
import { requireJwtAuth } from "./middleware/requireJwtAuth.js";
import { TokenBucketRateLimiter } from "./ratelimit/tokenBucket.js";
import { logWarn } from "./logger.js";
import { sendValidationError } from "./utils/httpResponse.js";
import { discoverSearchQuerySchema, suggestedCreatorsQuerySchema, discoverHomeQuerySchema, trendingHashtagsQuerySchema } from "./validators/discoverSchemas.js";
import { listVibes } from "./services/vibesService.js";
import { listPulsePosts } from "./services/pulsePostsService.js";
import { searchUsers, searchContent, getSuggestedCreators, getTrendingHashtags } from "./services/discoverService.js";
import { discoverRequestsTotal } from "./metrics/definitions.js";

const searchLimiter = new TokenBucketRateLimiter("http-discover-search");
const suggestedCreatorsLimiter = new TokenBucketRateLimiter("http-discover-suggested-creators");
const SEARCH_RATE_LIMIT = config.discoverRateLimits.search;
const SUGGESTED_CREATORS_RATE_LIMIT = config.discoverRateLimits.suggestedCreators;
const homeLimiter = new TokenBucketRateLimiter("http-discover-home");
const HOME_RATE_LIMIT = config.discoverRateLimits.home;
const hashtagsLimiter = new TokenBucketRateLimiter("http-discover-hashtags");
const HASHTAGS_RATE_LIMIT = config.discoverRateLimits.hashtags;

const discoverRouter = Router();

function rateLimited(res: Response, action: "search" | "suggested_creators" | "home" | "hashtags"): void {
  discoverRequestsTotal.inc({ action, outcome: "rate_limited" });
  res.status(429).json({ success: false, error: "Too many requests. Try again later." });
}

discoverRouter.get("/discover/search", requireJwtAuth, (req: Request, res: Response, next: NextFunction) => {
  const queryParsed = discoverSearchQuerySchema.safeParse(req.query);
  if (!queryParsed.success) {
    sendValidationError(res, queryParsed.error.issues[0]?.message ?? "Invalid query");
    return;
  }
  const callerUserId = req.authUser!.userId;
  const { q, limit, offset } = queryParsed.data;

  (async () => {
    const allowed = await searchLimiter.consume(callerUserId, SEARCH_RATE_LIMIT);
    if (!allowed) {
      logWarn("Discover search rate limited", { callerUserId });
      rateLimited(res, "search");
      return;
    }

    const [users, posts] = await Promise.all([
      searchUsers(callerUserId, q, { limit, offset }),
      searchContent(callerUserId, q, { limit, offset }),
    ]);

    discoverRequestsTotal.inc({ action: "search", outcome: "success" });
    res.status(200).json({ success: true, users, posts });
  })().catch(next);
});

discoverRouter.get(
  "/discover/suggested-creators",
  requireJwtAuth,
  (req: Request, res: Response, next: NextFunction) => {
    const queryParsed = suggestedCreatorsQuerySchema.safeParse(req.query);
    if (!queryParsed.success) {
      sendValidationError(res, queryParsed.error.issues[0]?.message ?? "Invalid query");
      return;
    }
    const callerUserId = req.authUser!.userId;

    (async () => {
      const allowed = await suggestedCreatorsLimiter.consume(callerUserId, SUGGESTED_CREATORS_RATE_LIMIT);
      if (!allowed) {
        logWarn("Suggested creators rate limited", { callerUserId });
        rateLimited(res, "suggested_creators");
        return;
      }

      const creators = await getSuggestedCreators(callerUserId, {
        limit: queryParsed.data.limit,
        filter: queryParsed.data.filter,
        lang: queryParsed.data.lang,
      });
      discoverRequestsTotal.inc({ action: "suggested_creators", outcome: "success" });
      res.status(200).json({ success: true, creators });
    })().catch(next);
  },
);

// Improvements round 3 (DIS-I01): Discover's home page used to open with
// ~25 separate requests. This one request returns what its sections need
// (suggested creators, trending Vibes, newest Vibes, newest Pulses), with
// the same privacy, block and Hidden Words rules as each list's own route.
// The app keeps it for 60 seconds and refreshes it in the background.
discoverRouter.get("/discover/home", requireJwtAuth, (req: Request, res: Response, next: NextFunction) => {
  const queryParsed = discoverHomeQuerySchema.safeParse(req.query);
  if (!queryParsed.success) {
    sendValidationError(res, "This request takes no parameters");
    return;
  }
  const callerUserId = req.authUser!.userId;

  (async () => {
    const allowed = await homeLimiter.consume(callerUserId, HOME_RATE_LIMIT);
    if (!allowed) {
      logWarn("Discover home rate limited", { callerUserId });
      rateLimited(res, "home");
      return;
    }

    const [creators, trending, latest, posts] = await Promise.all([
      getSuggestedCreators(callerUserId, { limit: 20 }),
      listVibes({ sort: "trending", limit: 20 }, callerUserId),
      listVibes({ limit: 50 }, callerUserId),
      listPulsePosts({ limit: 50 }, callerUserId),
    ]);

    discoverRequestsTotal.inc({ action: "home", outcome: "success" });
    res.setHeader("Cache-Control", "private, max-age=60, stale-while-revalidate=300");
    res.status(200).json({ success: true, creators, trending, latest, posts, generatedAt: new Date().toISOString() });
  })().catch(next);
});

// Improvements round 7 (DIS-I09): trending hashtags counted on the server
// from the last 24 hours of Pulses and Vibes, refreshed every 5 minutes
// (the app used to count tags in the newest 100 posts itself).
discoverRouter.get("/discover/hashtags", requireJwtAuth, (req: Request, res: Response, next: NextFunction) => {
  const queryParsed = trendingHashtagsQuerySchema.safeParse(req.query);
  if (!queryParsed.success) {
    sendValidationError(res, "Invalid limit");
    return;
  }
  const callerUserId = req.authUser!.userId;

  (async () => {
    const allowed = await hashtagsLimiter.consume(callerUserId, HASHTAGS_RATE_LIMIT);
    if (!allowed) {
      logWarn("Discover hashtags rate limited", { callerUserId });
      rateLimited(res, "hashtags");
      return;
    }
    const { hashtags, generatedAt } = await getTrendingHashtags({ limit: queryParsed.data.limit });
    discoverRequestsTotal.inc({ action: "hashtags", outcome: "success" });
    res.setHeader("Cache-Control", "private, max-age=300");
    res.status(200).json({ success: true, hashtags, generatedAt });
  })().catch(next);
});

export { discoverRouter };
