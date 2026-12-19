// -----------------------------------------------------------------------------
// src/jyotishPassRegistry.ts — Jyotish Mitra round 19: the lifetime pass.
//
//   GET  /jyotish/pass          has the pass? price in ₹ and coins, which
//                                features need it, refund days
//   POST /jyotish/pass/coins    buy it with Skrim coins (one transaction)
//   Razorpay: POST /payments/create-order {purchaseType:"jyotish_pass"},
//   then POST /payments/verify, as for every other Skrim payment. The amount
//   is always the server's price; the app's amount is ignored.
//
// Admins (ADMIN_USER_IDS; everyone else gets 404):
//   GET  /jyotish/admin/passes?limit=&before=   who has the pass
//   POST /jyotish/admin/passes/grant  {userId}            give it for free
//   POST /jyotish/admin/passes/revoke {userId, reason}    take it away
//   Money is never refunded from here: refund in the Razorpay dashboard.
// -----------------------------------------------------------------------------
import { Router } from "express";
import type { NextFunction, Request, Response } from "express";
import { config } from "./config.js";
import { requireJwtAuth } from "./middleware/requireJwtAuth.js";
import { TokenBucketRateLimiter } from "./ratelimit/tokenBucket.js";
import { logAudit } from "./logger.js";
import { pool } from "./db/pool.js";
import { sendValidationError } from "./utils/httpResponse.js";
import { isAdminUser } from "./adminSystemRegistry.js";
import { adminPassGrantSchema, adminPassListQuerySchema, adminPassRevokeSchema } from "./validators/jyotishSchemas.js";
import { adminGrant, adminRevoke, buyPassWithCoins, listPasses, passStatus } from "./services/jyotish/passService.js";

const limiter = new TokenBucketRateLimiter("http-jyotish-pass");

export const jyotishPassRouter = Router();

const tooMany = (res: Response) => res.status(429).json({ success: false, error: "Too many requests. Try again in a minute." });
const notFound = (res: Response) => res.status(404).json({ success: false, error: "Not found." });

jyotishPassRouter.get("/jyotish/pass", requireJwtAuth, (req: Request, res: Response, next: NextFunction) => {
  const userId = req.authUser!.userId;
  (async () => {
    if (!(await limiter.consume(userId, config.jyotish.passRateLimit))) return tooMany(res);
    res.set("Cache-Control", "private, no-store").json({ success: true, pass: await passStatus(userId) });
  })().catch(next);
});

jyotishPassRouter.post("/jyotish/pass/coins", requireJwtAuth, (req: Request, res: Response, next: NextFunction) => {
  const userId = req.authUser!.userId;
  (async () => {
    if (!(await limiter.consume(userId, config.jyotish.passRateLimit))) return tooMany(res);
    const r = await buyPassWithCoins(userId);
    switch (r.outcome) {
      case "paid":
        res.json({ success: true, coinsSpent: r.coinsSpent, balance: r.balance, pass: await passStatus(userId) });
        return;
      case "already_active":
        res.status(409).json({ success: false, code: "ALREADY_PAID", error: "You already have the Jyotish Mitra pass." });
        return;
      case "paid_before":
        res.status(409).json({ success: false, code: "PAID_BEFORE", error: "This pass was paid for before and later removed. Please contact Skrim support." });
        return;
      case "insufficient":
        res.status(402).json({ success: false, code: "NOT_ENOUGH_COINS", needed: r.needed, balance: r.balance, error: `You need ${r.needed.toLocaleString("en-IN")} coins. You have ${r.balance.toLocaleString("en-IN")}.` });
        return;
    }
  })().catch(next);
});

jyotishPassRouter.get("/jyotish/admin/passes", requireJwtAuth, (req: Request, res: Response, next: NextFunction) => {
  const userId = req.authUser!.userId;
  if (!isAdminUser(userId)) return notFound(res);
  const q = adminPassListQuerySchema.safeParse(req.query);
  if (!q.success) return sendValidationError(res, q.error.issues[0]?.message ?? "Invalid request");
  (async () => {
    const r = await listPasses(q.data.limit, q.data.before ?? null);
    res.set("Cache-Control", "private, no-store").json({ success: true, ...r });
  })().catch(next);
});

jyotishPassRouter.post("/jyotish/admin/passes/grant", requireJwtAuth, (req: Request, res: Response, next: NextFunction) => {
  const userId = req.authUser!.userId;
  if (!isAdminUser(userId)) return notFound(res);
  const b = adminPassGrantSchema.safeParse(req.body);
  if (!b.success) return sendValidationError(res, b.error.issues[0]?.message ?? "Invalid request");
  (async () => {
    if (!(await limiter.consume(userId, config.jyotish.passRateLimit))) return tooMany(res);
    const u = await pool.query(`SELECT 1 FROM users WHERE user_id = $1`, [b.data.userId]);
    if ((u.rowCount ?? 0) === 0) {
      res.status(404).json({ success: false, error: "No account with that user id." });
      return;
    }
    await adminGrant(b.data.userId, userId);
    logAudit("jyotish_pass_granted", { actorUserId: userId, targetUserId: b.data.userId }, true);
    res.json({ success: true });
  })().catch(next);
});

jyotishPassRouter.post("/jyotish/admin/passes/revoke", requireJwtAuth, (req: Request, res: Response, next: NextFunction) => {
  const userId = req.authUser!.userId;
  if (!isAdminUser(userId)) return notFound(res);
  const b = adminPassRevokeSchema.safeParse(req.body);
  if (!b.success) return sendValidationError(res, b.error.issues[0]?.message ?? "Invalid request");
  (async () => {
    if (!(await limiter.consume(userId, config.jyotish.passRateLimit))) return tooMany(res);
    const ok = await adminRevoke(b.data.userId, userId, b.data.reason);
    if (!ok) {
      res.status(404).json({ success: false, error: "That account doesn't have an active pass." });
      return;
    }
    logAudit("jyotish_pass_revoked", { actorUserId: userId, targetUserId: b.data.userId }, true);
    res.json({ success: true });
  })().catch(next);
});
