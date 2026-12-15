// -----------------------------------------------------------------------------
// src/coinsRegistry.ts
//
// Coin Wallet REST routes — real backend behind main-app's
// src/lib/coinsWallet.ts, which already calls these exact paths and only
// falls back to localStorage on failure (same "already tries the real
// endpoint first" posture as Phase 0b's getPostsFromApi/getSparksFromApi).
// See src/services/coinsService.ts's module doc comment for the root cause
// (a real Razorpay coin_pack charge with no server-persisted balance) and
// the crediting fix wired into src/paymentsRegistry.ts's POST
// /payments/verify handler.
//
// Routes (all requireJwtAuth — accessToken-only, same single checkpoint
// every other authenticated route in this repo uses):
//   GET /skrimchat-coins/balance — {success, balance, totalEarned, totalSpent}.
//     A zeroed default for a first-time user with no coin_balances row yet
//     (see coinsService.ts's getBalance), not a 404.
//   GET /skrimchat-coins/transactions — paginated history, most recent
//     first. Response is the raw ARRAY itself, NOT wrapped in
//     {success, transactions} — a deliberate deviation from this repo's
//     usual response envelope, confirmed necessary by reading main-app's
//     real client (src/lib/coinsWallet.ts's getCoinsLog: `return await
//     apiClient.get<CoinsLogEntry[]>(...)`, no unwrapping) — same
//     "match the real, already-written client" correction
//     src/savedItemsRegistry.ts's module doc comment already documents for
//     its own response shape.
//   POST /skrimchat-coins/earn — {amount, reason}. A direct, real
//     creditCoins call — this repo has no server-side proof of a game
//     score/mission completion to check `amount` against (main-app's
//     coinsForScore computes the award entirely client-side); trusted the
//     same way this whole feature's local-storage predecessor was, just
//     now persisted and rate-limited server-side instead of an unbounded
//     client-only value. Response: {success, balance, totalEarned,
//     totalSpent} — real client (addCoins) only reads `res.balance`.
//   POST /skrimchat-coins/spend — {amount, reason}. A real debitCoins
//     call. An insufficient balance is reported as a normal `200
//     {success: false}` response, NOT a 4xx — confirmed necessary by
//     reading main-app's real client (coinsWallet.ts's spendCoins): its
//     apiClient throws on any non-2xx response and falls back to a LOCAL
//     balance check/spend on any caught error, which would silently
//     reintroduce exactly the server/client balance-divergence bug this
//     whole feature exists to close. A malformed request (bad
//     amount/reason shape) still gets a normal 400 — only the "genuinely
//     insufficient funds" business outcome gets the 200-with-false
//     treatment.
// -----------------------------------------------------------------------------

import { Router } from "express";
import type { NextFunction, Request, Response } from "express";
import { config } from "./config.js";
import { requireJwtAuth } from "./middleware/requireJwtAuth.js";
import { TokenBucketRateLimiter } from "./ratelimit/tokenBucket.js";
import { logWarn, logAudit } from "./logger.js";
import { sendValidationError } from "./utils/httpResponse.js";
import { listCoinTransactionsQuerySchema, coinAmountReasonSchema } from "./validators/coinsSchemas.js";
import { getBalance, listTransactions, creditCoins, debitCoins, InsufficientCoinsError } from "./services/coinsService.js";
import { coinsRequestsTotal } from "./metrics/definitions.js";
import { pool } from "./db/pool.js";
import { MISSION_DEFINITIONS } from "./services/userStatsService.js";

const readLimiter = new TokenBucketRateLimiter("http-coins-read");
const writeLimiter = new TokenBucketRateLimiter("http-coins-write");
const READ_RATE_LIMIT = config.coinsRateLimits.read;
const WRITE_RATE_LIMIT = config.coinsRateLimits.write;

const coinsRouter = Router();

function rateLimited(res: Response, action: string): void {
  coinsRequestsTotal.inc({ action, outcome: "rate_limited" });
  res.status(429).json({ success: false, error: "Too many requests. Try again later." });
}

coinsRouter.get("/skrimchat-coins/balance", requireJwtAuth, (req: Request, res: Response, next: NextFunction) => {
  const callerUserId = req.authUser!.userId;

  (async () => {
    const allowed = await readLimiter.consume(callerUserId, READ_RATE_LIMIT);
    if (!allowed) {
      logWarn("Coin balance read rate limited", { callerUserId });
      rateLimited(res, "balance");
      return;
    }

    const { balance, totalEarned, totalSpent } = await getBalance(callerUserId);
    coinsRequestsTotal.inc({ action: "balance", outcome: "success" });
    res.status(200).json({ success: true, balance, totalEarned, totalSpent });
  })().catch(next);
});

coinsRouter.get(
  "/skrimchat-coins/transactions",
  requireJwtAuth,
  (req: Request, res: Response, next: NextFunction) => {
    const queryParsed = listCoinTransactionsQuerySchema.safeParse(req.query);
    if (!queryParsed.success) {
      sendValidationError(res, "Invalid limit/offset");
      return;
    }
    const callerUserId = req.authUser!.userId;

    (async () => {
      const allowed = await readLimiter.consume(callerUserId, READ_RATE_LIMIT);
      if (!allowed) {
        logWarn("Coin transactions read rate limited", { callerUserId });
        rateLimited(res, "transactions");
        return;
      }

      const transactions = await listTransactions(callerUserId, queryParsed.data);
      coinsRequestsTotal.inc({ action: "transactions", outcome: "success" });
      // Deliberately NOT {success, transactions} — see this file's module
      // doc comment: main-app's real client reads the response body
      // directly as an array.
      res.status(200).json(transactions);
    })().catch(next);
  },
);

// GET /skrimchat-coins/earn-rates — the REAL ways to earn coins, straight
// from this server's own settings, so the Coin Wallet never over-promises.
coinsRouter.get("/skrimchat-coins/earn-rates", requireJwtAuth, (_req: Request, res: Response) => {
  const missions = Object.entries(MISSION_DEFINITIONS).map(([key, d]) => ({ key, rewardCoins: d.rewardCoins }));
  res.status(200).json({
    success: true,
    rates: {
      dailyMissionsTotal: missions.reduce((n, m) => n + m.rewardCoins, 0),
      missions,
      soloGame: { coinsPerPoint: config.gamesReward.coinsPerPoint, maxCoinsPerGame: config.gamesReward.maxCoinsPerSession },
      twoPlayerGame: { coinsForWin: config.multiplayerReward.coinsForWin, coinsForDraw: config.multiplayerReward.coinsForDraw },
      gilliDanda: { maxPerHit: config.coinsClientEarn.maxPerCall, dailyCap: config.coinsClientEarn.dailyCap },
    },
  });
});

coinsRouter.post("/skrimchat-coins/earn", requireJwtAuth, (req: Request, res: Response, next: NextFunction) => {
  const bodyParsed = coinAmountReasonSchema.safeParse(req.body);
  if (!bodyParsed.success) {
    coinsRequestsTotal.inc({ action: "earn", outcome: "invalid" });
    sendValidationError(res, bodyParsed.error.issues[0]?.message ?? "Invalid request body");
    return;
  }
  const callerUserId = req.authUser!.userId;
  const { amount, reason } = bodyParsed.data;

  (async () => {
    const allowed = await writeLimiter.consume(callerUserId, WRITE_RATE_LIMIT);
    if (!allowed) {
      logWarn("Coin earn rate limited", { callerUserId });
      rateLimited(res, "earn");
      return;
    }

    // Security fix: this route used to credit ANY amount the phone asked
    // for (10,000,000 coins in one call). Coins the phone reports itself
    // (today only Gilli Danda: 2 or 5 per hit) are now capped per call and
    // per India day. Real rewards (missions, solo/2-player games, coin
    // packs) are credited by the server itself and never come through here.
    const perCall = config.coinsClientEarn.maxPerCall;
    const dailyCap = config.coinsClientEarn.dailyCap;
    if (amount > perCall) {
      coinsRequestsTotal.inc({ action: "earn", outcome: "invalid" });
      res.status(400).json({ success: false, error: `At most ${perCall} coins can be earned at a time.` });
      return;
    }
    const earnedToday = await pool.query<{ total: string | null }>(
      `SELECT COALESCE(SUM(amount), 0) AS total FROM coin_transactions
       WHERE user_id = $1 AND amount > 0 AND reason LIKE 'client_earn:%'
         AND created_at >= (date_trunc('day', now() AT TIME ZONE 'Asia/Kolkata') AT TIME ZONE 'Asia/Kolkata')`,
      [callerUserId],
    );
    const room = Math.max(dailyCap - Number(earnedToday.rows[0]?.total ?? 0), 0);
    const credit = Math.min(amount, room);
    if (credit <= 0) {
      const current = await getBalance(callerUserId);
      coinsRequestsTotal.inc({ action: "earn", outcome: "success" });
      res.status(200).json({ success: true, credited: 0, dailyLimitReached: true, ...current });
      return;
    }
    const { balance, totalEarned, totalSpent } = await creditCoins(callerUserId, credit, `client_earn:${reason}`.slice(0, 200));
    coinsRequestsTotal.inc({ action: "earn", outcome: "success" });
    logAudit("coins_earned", { actorUserId: callerUserId, amount: credit, reason }, true);
    res.status(200).json({ success: true, credited: credit, dailyLimitReached: credit < amount, balance, totalEarned, totalSpent });
  })().catch(next);
});

coinsRouter.post("/skrimchat-coins/spend", requireJwtAuth, (req: Request, res: Response, next: NextFunction) => {
  const bodyParsed = coinAmountReasonSchema.safeParse(req.body);
  if (!bodyParsed.success) {
    coinsRequestsTotal.inc({ action: "spend", outcome: "invalid" });
    sendValidationError(res, bodyParsed.error.issues[0]?.message ?? "Invalid request body");
    return;
  }
  const callerUserId = req.authUser!.userId;
  const { amount, reason } = bodyParsed.data;

  (async () => {
    const allowed = await writeLimiter.consume(callerUserId, WRITE_RATE_LIMIT);
    if (!allowed) {
      logWarn("Coin spend rate limited", { callerUserId });
      rateLimited(res, "spend");
      return;
    }

    try {
      const { balance, totalEarned, totalSpent } = await debitCoins(callerUserId, amount, reason);
      coinsRequestsTotal.inc({ action: "spend", outcome: "success" });
      logAudit("coins_spent", { actorUserId: callerUserId, amount, reason }, true);
      res.status(200).json({ success: true, balance, totalEarned, totalSpent });
    } catch (err) {
      if (err instanceof InsufficientCoinsError) {
        // Deliberately 200, not 4xx — see this file's module doc comment:
        // main-app's real client falls back to a LOCAL spend on any
        // non-2xx response, which would reintroduce the exact
        // balance-divergence bug this feature exists to close.
        coinsRequestsTotal.inc({ action: "spend", outcome: "insufficient_balance" });
        res.status(200).json({ success: false });
        return;
      }
      throw err;
    }
  })().catch(next);
});

export { coinsRouter };
