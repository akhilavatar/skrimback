// -----------------------------------------------------------------------------
// src/nativePushRegistry.ts — Skrim Rail round 16: push tokens from the
// SkrimChat phone apps (Firebase Cloud Messaging).
//
//   POST   /push/native-tokens   {token, platform: "android" | "ios"}  register this phone
//   DELETE /push/native-tokens   {token}                               this phone stops getting pushes
//   GET    /push/native-status   whether phone-app pushes are set up on the server, and how many
//                                phones the caller has registered
// The token itself is never logged.
// -----------------------------------------------------------------------------
import { Router } from "express";
import type { NextFunction, Request, Response } from "express";
import { z } from "zod";
import { config } from "./config.js";
import { requireJwtAuth } from "./middleware/requireJwtAuth.js";
import { TokenBucketRateLimiter } from "./ratelimit/tokenBucket.js";
import { sendValidationError } from "./utils/httpResponse.js";
import { logAudit } from "./logger.js";
import { countNativeTokens, registerNativeToken, removeNativeToken } from "./services/nativePushService.js";

const limiter = new TokenBucketRateLimiter("http-native-push");
const tokenSchema = z.string().trim().min(20).max(4096).regex(/^[A-Za-z0-9_:\-.]+$/, "Invalid token");
const registerSchema = z.object({ token: tokenSchema, platform: z.enum(["android", "ios"]) });
const removeSchema = z.object({ token: tokenSchema });

export const nativePushRouter = Router();

const tooMany = (res: Response) => res.status(429).json({ success: false, error: "Too many requests. Try again in a minute." });

nativePushRouter.post("/push/native-tokens", requireJwtAuth, (req: Request, res: Response, next: NextFunction) => {
  const parsed = registerSchema.safeParse(req.body);
  if (!parsed.success) {
    sendValidationError(res, parsed.error.issues[0]?.message ?? "Invalid token");
    return;
  }
  const userId = req.authUser!.userId;
  (async () => {
    if (!(await limiter.consume(userId, config.pushSubscriptionsRateLimits.subscribe))) return tooMany(res);
    await registerNativeToken(userId, parsed.data.token, parsed.data.platform);
    logAudit("native_push_token_registered", { platform: parsed.data.platform, actorUserId: userId }, true);
    res.status(201).json({ success: true });
  })().catch(next);
});

nativePushRouter.delete("/push/native-tokens", requireJwtAuth, (req: Request, res: Response, next: NextFunction) => {
  const parsed = removeSchema.safeParse(req.body ?? {});
  if (!parsed.success) {
    sendValidationError(res, "Invalid token");
    return;
  }
  const userId = req.authUser!.userId;
  (async () => {
    if (!(await limiter.consume(userId, config.pushSubscriptionsRateLimits.manage))) return tooMany(res);
    const removed = await removeNativeToken(userId, parsed.data.token);
    if (removed) logAudit("native_push_token_removed", { actorUserId: userId }, true);
    res.json({ success: true, removed });
  })().catch(next);
});

nativePushRouter.get("/push/native-status", requireJwtAuth, (req: Request, res: Response, next: NextFunction) => {
  const userId = req.authUser!.userId;
  (async () => {
    if (!(await limiter.consume(userId, config.pushSubscriptionsRateLimits.manage))) return tooMany(res);
    res.set("Cache-Control", "no-store").json({ success: true, configured: !!config.nativePush, phones: await countNativeTokens(userId) });
  })().catch(next);
});
