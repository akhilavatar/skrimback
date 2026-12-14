// -----------------------------------------------------------------------------
// Input validation for the Coin Wallet REST routes (src/coinsRegistry.ts).
// Same conventions as src/validators/discoverSchemas.ts: plain zod object
// schemas, safeParse, lenient coerced limit/offset.
// -----------------------------------------------------------------------------

import { z } from "zod";

/**
 * GET /skrimchat-coins/transactions?limit=&offset= — both optional,
 * clamped (not rejected) server-side in coinsService.ts's listTransactions,
 * same "lenient, don't strictly reject an out-of-range value" posture as
 * discoverService.ts's clampPagination.
 */
export const listCoinTransactionsQuerySchema = z.object({
  limit: z.coerce.number().int().nonnegative().optional(),
  offset: z.coerce.number().int().nonnegative().optional(),
});

export type ListCoinTransactionsQuery = z.infer<typeof listCoinTransactionsQuerySchema>;

/**
 * POST /skrimchat-coins/{earn,spend} body — same shape for both (confirmed
 * against main-app's real client, src/lib/coinsWallet.ts's
 * `addCoins`/`spendCoins`: `{amount, reason}` for each). `amount` is a
 * bounded, generous sanity ceiling (10,000,000) — not a business rule tied
 * to any specific game/campaign-size preset list (this repo has no
 * visibility into those), matching the "bounded but generous" convention
 * already used for e.g. createOrderSchema's own amount ceiling.
 * `reason` mirrors coin_transactions.reason's free-text convention,
 * bounded at the validator layer the same way calendarSchemas.ts's `note`
 * is.
 */
export const coinAmountReasonSchema = z.object({
  amount: z.number().int().positive().max(10_000_000),
  reason: z.string().trim().min(1).max(200),
});

export type CoinAmountReasonBody = z.infer<typeof coinAmountReasonSchema>;
