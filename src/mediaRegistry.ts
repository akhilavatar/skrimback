// -----------------------------------------------------------------------------
// src/mediaRegistry.ts
//
// Feature: real media upload backend. `POST /media/presigned-url` —
// requireJwtAuth (accessToken-only, same single checkpoint every other
// authenticated route in this repo uses). See
// src/services/s3PresignedUrlService.ts's module doc comment for the full
// wire-contract confirmation (main-app's real `uploadToS3` sends
// `{path, contentType}`, not `{category, filename}`) and the
// config.s3-stays-optional design deviation from this task's own literal
// "required, throw at startup" instruction.
//
// Response shape: `{success, uploadUrl, publicUrl, key}`. Only `uploadUrl`
// is actually read by main-app's real client today — `publicUrl`/`key` are
// additive, safe for a client not yet aware of them to ignore (same
// convention as every other additive-field response in this repo).
//
// Connect real-features pass added two more routes to this same file
// (same media domain, not a new router):
//   GET /media/gif-search?q=...   — real Giphy search proxy. The Giphy API
//     key never reaches the client; see src/services/giphyClient.ts's
//     module doc comment. 503s (not a crash) when config.giphy is unset in
//     this environment.
//   GET /media/trending-songs     — the small curated Trending Songs
//     catalog (config.trendingSongs) — see TrendingSong's doc comment
//     (src/config.ts) for why `previewUrl` is `null` by default.
// -----------------------------------------------------------------------------

import { Router } from "express";
import type { NextFunction, Request, Response } from "express";
import { config } from "./config.js";
import { requireJwtAuth } from "./middleware/requireJwtAuth.js";
import { TokenBucketRateLimiter } from "./ratelimit/tokenBucket.js";
import { logWarn, logAudit } from "./logger.js";
import { sendValidationError } from "./utils/httpResponse.js";
import { presignedUrlRequestSchema, gifSearchQuerySchema } from "./validators/mediaSchemas.js";
import { generatePresignedUploadUrl, S3NotConfiguredError, InvalidMediaPathError } from "./services/s3PresignedUrlService.js";
import { searchGifs, GiphyNotConfiguredError } from "./services/giphyClient.js";
import { mediaPresignedUrlRequestsTotal, mediaCatalogRequestsTotal } from "./metrics/definitions.js";

const presignLimiter = new TokenBucketRateLimiter("http-media-presign");
const PRESIGN_RATE_LIMIT = config.mediaRateLimits.presign;

const gifSearchLimiter = new TokenBucketRateLimiter("http-media-gif-search");
const GIF_SEARCH_RATE_LIMIT = config.mediaRateLimits.gifSearch;

const trendingSongsLimiter = new TokenBucketRateLimiter("http-media-trending-songs");
const TRENDING_SONGS_RATE_LIMIT = config.mediaRateLimits.trendingSongs;

const mediaRouter = Router();

mediaRouter.post("/media/presigned-url", requireJwtAuth, (req: Request, res: Response, next: NextFunction) => {
  const bodyParsed = presignedUrlRequestSchema.safeParse(req.body);
  if (!bodyParsed.success) {
    mediaPresignedUrlRequestsTotal.inc({ outcome: "invalid" });
    sendValidationError(res, bodyParsed.error.issues[0]?.message ?? "Invalid request body");
    return;
  }
  const callerUserId = req.authUser!.userId;
  const { path, contentType, contentLength } = bodyParsed.data;

  (async () => {
    const allowed = await presignLimiter.consume(callerUserId, PRESIGN_RATE_LIMIT);
    if (!allowed) {
      logWarn("Media presigned-url request rate limited", { callerUserId });
      mediaPresignedUrlRequestsTotal.inc({ outcome: "rate_limited" });
      res.status(429).json({ success: false, error: "Too many requests. Try again later." });
      return;
    }

    try {
      const result = await generatePresignedUploadUrl(path, contentType, callerUserId, contentLength);
      logAudit("media_presigned_url_issued", { actorUserId: callerUserId, key: result.key }, false);
      mediaPresignedUrlRequestsTotal.inc({ outcome: "success" });
      res.status(200).json({ success: true, uploadUrl: result.uploadUrl, publicUrl: result.publicUrl, key: result.key });
    } catch (err) {
      if (err instanceof S3NotConfiguredError) {
        logWarn("Media presigned-url request rejected — S3 not configured in this environment", { callerUserId });
        mediaPresignedUrlRequestsTotal.inc({ outcome: "not_configured" });
        res.status(503).json({ success: false, error: err.message });
        return;
      }
      if (err instanceof InvalidMediaPathError) {
        mediaPresignedUrlRequestsTotal.inc({ outcome: "invalid" });
        sendValidationError(res, err.message);
        return;
      }
      throw err;
    }
  })().catch(next);
});

mediaRouter.get("/media/gif-search", requireJwtAuth, (req: Request, res: Response, next: NextFunction) => {
  const queryParsed = gifSearchQuerySchema.safeParse(req.query);
  if (!queryParsed.success) {
    mediaCatalogRequestsTotal.inc({ action: "gif_search", outcome: "invalid" });
    sendValidationError(res, queryParsed.error.issues[0]?.message ?? "Invalid query");
    return;
  }
  const callerUserId = req.authUser!.userId;
  const { q, limit } = queryParsed.data;

  (async () => {
    const allowed = await gifSearchLimiter.consume(callerUserId, GIF_SEARCH_RATE_LIMIT);
    if (!allowed) {
      logWarn("GIF search rate limited", { callerUserId });
      mediaCatalogRequestsTotal.inc({ action: "gif_search", outcome: "rate_limited" });
      res.status(429).json({ success: false, error: "Too many requests. Try again later." });
      return;
    }

    try {
      const results = await searchGifs(q, limit);
      mediaCatalogRequestsTotal.inc({ action: "gif_search", outcome: "success" });
      res.status(200).json({ success: true, results });
    } catch (err) {
      if (err instanceof GiphyNotConfiguredError) {
        logWarn("GIF search rejected — Giphy not configured in this environment", { callerUserId });
        mediaCatalogRequestsTotal.inc({ action: "gif_search", outcome: "not_configured" });
        res.status(503).json({ success: false, error: err.message });
        return;
      }
      throw err;
    }
  })().catch(next);
});

mediaRouter.get("/media/trending-songs", requireJwtAuth, (req: Request, res: Response, next: NextFunction) => {
  const callerUserId = req.authUser!.userId;

  (async () => {
    const allowed = await trendingSongsLimiter.consume(callerUserId, TRENDING_SONGS_RATE_LIMIT);
    if (!allowed) {
      logWarn("Trending songs read rate limited", { callerUserId });
      mediaCatalogRequestsTotal.inc({ action: "trending_songs", outcome: "rate_limited" });
      res.status(429).json({ success: false, error: "Too many requests. Try again later." });
      return;
    }

    mediaCatalogRequestsTotal.inc({ action: "trending_songs", outcome: "success" });
    res.status(200).json({ success: true, songs: config.trendingSongs });
  })().catch(next);
});

export { mediaRouter };
