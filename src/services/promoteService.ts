// -----------------------------------------------------------------------------
// src/services/promoteService.ts
//
// Phase 17A — real Promote/Ads backend. Root cause, confirmed by reading
// main-app's real src/screens/PromoteScreen.tsx/src/components/promote/*
// before writing any code: Promote is 100% mock today. The ONE real
// backend call it already attempts, `GET /promote/eligibility`, 404s
// (falls into `isPromoteUnavailable`); campaign creation is entirely
// local draft state; "Proceed to Pay" runs a real Razorpay
// create-order/verify round trip via SharedPaymentModal.tsx (this repo's
// existing src/paymentsRegistry.ts, `purchaseType: "ad_campaign"` was
// already reserved for it) but with NO campaignId tie-in anywhere — the
// success handler hardcodes `setLaunchedCampaignId('cmp1')`. This file
// makes campaign creation, targeting, and payment genuinely real, reusing
// this repo's EXISTING Razorpay infrastructure end to end (no second
// payment system) and matching this app's already-designed flat-rate
// pricing model (see src/config.ts's AdPricingConfig doc comment — no
// auction/CPM/CPC).
//
// CONFIRMED WIRE-CONTRACT MISMATCH, found by reading main-app source
// before writing any code (not assumed) — flagged, not silently resolved,
// same posture this repo already established for Creator Dashboard's
// /skrimchat-monetization mismatch: `PromoteHome.tsx`/`CampaignDashboard.tsx`
// actually call `GET /skrimchat-monetization/campaigns` for the campaign
// list, NOT `/ad-campaigns`. `StepBudget.tsx`'s "Pay with Skrim Coins"
// toggle also calls a separate, generic `POST /skrimchat-coins/spend`
// (Phase 8A's existing route) to "redeem" coins BEFORE the payment step,
// entirely independent of `SharedPaymentModal`'s own `coins` payment
// method (which calls a THIRD, different, nonexistent route,
// `POST /payments/pay-with-coins` — that component's own code comment
// says so: "skrimchat-signaling has no equivalent route yet"). None of
// main-app's three real coins/campaign-list call sites match what this
// task asked for. Built exactly what this task specified
// (`GET /ad-campaigns`, `POST /ad-campaigns/:id/pay` with
// `{paymentMethod}`) — main-app is not modified by this task (same
// "signaling side only" posture as every other phase in this file's
// project), so nothing is wired to break; a future wiring pass would need
// to either repoint main-app at these new routes or separately decide
// what to do about `/skrimchat-monetization/campaigns` and the two
// existing-but-uncoordinated coin-spend call sites.
// -----------------------------------------------------------------------------

import { pool } from "../db/pool.js";
import { config } from "../config.js";
import type { AdReachScope, AdFormat, AdPlacement } from "../config.js";
import { logAudit } from "../logger.js";
import { getPulsePost } from "./pulsePostsService.js";
import { getSpark } from "./sparksService.js";
import { getVibe } from "./vibesService.js";
import { createOrder } from "./paymentsService.js";
import type { CreatedOrder } from "./paymentsService.js";
import { debitCoinsTx, noteCoinsDebited, getBalance, InsufficientCoinsError } from "./coinsService.js";
import type { CoinBalance } from "./coinsService.js";
import type { EstimateReachInput, CreateCampaignInput } from "../validators/promoteSchemas.js";
import { adImpressionsRecordedTotal } from "../metrics/definitions.js";
import { checkMoneyAge } from "./moneyAgeGate.js";

// -----------------------------------------------------------------------------
// GET /promote/eligibility
// -----------------------------------------------------------------------------

/**
 * No `isCreator`/`account_type`/role flag exists ANYWHERE in this repo's
 * schema (confirmed by grep before writing this — `users` has no such
 * column), and main-app itself gates `/promote` by nothing client-side
 * either (confirmed by grep: it's reachable from
 * `CreatorDashboardScreen.tsx` AND `GamesLeaderboardScreen.tsx`'s "redeem
 * coins" prompt, with no role check in either). This is a real, deliberate
 * judgment call, not a rediscovery of an existing flag: eligibility is
 * defined as "has published at least one real piece of content ever"
 * (a pulse_post, spark, or vibe — Phase 0b's three content tables) — the
 * most literal, defensible reading of "is this account a creator" that
 * this repo's actual schema can answer honestly, reusing existing tables
 * rather than inventing a new one. A spark's 24h TTL is deliberately
 * ignored here (an EXPIRED spark still proves the account has published
 * before) — this checks raw row existence, not `listSparks`'s own
 * `expires_at > now()` read filter.
 */
export interface EligibilityResult {
  eligible: boolean;
  reason?: string;
  /**
   * Creator round 3: why not, so the app can show the right next step.
   * NEEDS_POST = publish one Pulse post/Spark/Vibe first (owner kept this
   * rule); AGE_CHECK_NEEDED = ads are a money tool and need an 18+ date of
   * birth on file (see moneyAgeGate.ts).
   */
  code?: "NEEDS_POST" | "AGE_CHECK_NEEDED";
}

export async function checkEligibility(userId: string): Promise<EligibilityResult> {
  const result = await pool.query<{ has_content: boolean }>(
    `SELECT EXISTS (
       SELECT 1 FROM pulse_posts WHERE author_user_id = $1
       UNION ALL
       SELECT 1 FROM sparks WHERE author_user_id = $1
       UNION ALL
       SELECT 1 FROM vibes WHERE author_user_id = $1
     ) AS has_content`,
    [userId],
  );
  const hasContent = result.rows[0]?.has_content === true;
  if (!hasContent) {
    return { eligible: false, code: "NEEDS_POST", reason: "Everyone can promote. Publish one Pulse post, Spark or Vibe first, so your ad has something to show." };
  }
  const age = await checkMoneyAge(userId);
  if (!age.ok) return { eligible: false, code: "AGE_CHECK_NEEDED", reason: age.error };
  return { eligible: true };
}

// -----------------------------------------------------------------------------
// POST /promote/estimate-reach
// -----------------------------------------------------------------------------

/**
 * A REAL count against Phase 1's `users` table — not a fabricated random
 * range like the mock's "15,447 – 22,067". Honest about what this
 * repo's schema can and can't answer, per this task's own instruction not
 * to fabricate:
 *
 *  - `ageMin`/`ageMax` — real, via `users.date_of_birth` (the same
 *    write-only, safety-motivated column the Orbit Discovery Radius/Age
 *    Filter fix introduced). A user with NO date_of_birth on file is
 *    INCLUDED, not excluded — the opposite of Orbit's own safer-default
 *    posture, deliberately: Orbit's exclusion is a safety gate (can't
 *    verify this candidate is in a legal age range for a match), while
 *    this is a marketing reach ESTIMATE, where excluding every user who
 *    never set a birthdate would severely undercount for no safety
 *    benefit.
 *  - `country`/`state`/`city` — real, but only as an ILIKE substring match
 *    against `users.location` (Phase 1's single free-text field — this
 *    repo has NO separate country/state/city columns anywhere, confirmed
 *    by reading that migration before writing this). Same "simple ILIKE
 *    scan, not a full text-search engine" honesty already established by
 *    discoverService.ts. The most specific of city/state/country supplied
 *    is used (whichever narrows most).
 *  - `gender`/`interests`/`languages` — accepted (so the request shape
 *    matches the real targeting UI) but NOT applied to the count: this
 *    repo's `users` table has no gender/interests/languages column at
 *    all (confirmed by grep) — same "never fabricate a field this
 *    schema doesn't have" posture Creator Analytics' audience breakdown
 *    already established. Silently ignoring them (not rejecting the
 *    request) keeps this endpoint usable by the real targeting step
 *    without requiring main-app to strip fields it already sends.
 *
 * Presented as a `{min, max}` range around the one real count (±15%) —
 * per this task's own instruction: "exact targeting match isn't
 * guaranteed at serve time."
 */
export interface ReachEstimate {
  min: number;
  max: number;
}

function escapeLikePattern(raw: string): string {
  return raw.replace(/[\\%_]/g, (ch) => `\\${ch}`);
}

export async function estimateReach(input: EstimateReachInput): Promise<ReachEstimate> {
  const conditions: string[] = ["(date_of_birth IS NULL OR EXTRACT(YEAR FROM age(date_of_birth)) BETWEEN $1 AND $2)"];
  const params: unknown[] = [input.ageMin, input.ageMax];

  if (input.reachScope !== "worldwide") {
    const locationTerm = input.city ?? input.state ?? input.country;
    if (locationTerm) {
      params.push(`%${escapeLikePattern(locationTerm)}%`);
      conditions.push(`location ILIKE $${params.length} ESCAPE '\\'`);
    }
  }

  const result = await pool.query<{ count: string }>(
    `SELECT COUNT(*) AS count FROM users WHERE ${conditions.join(" AND ")}`,
    params,
  );
  const base = Number(result.rows[0]?.count ?? 0);
  return { min: Math.round(base * 0.85), max: Math.round(base * 1.15) };
}

// -----------------------------------------------------------------------------
// POST /promote/calculate-cost — also the single source of truth
// createCampaign (below) uses to compute a persisted, never-recomputed-
// differently-later price.
// -----------------------------------------------------------------------------

export interface AdCost {
  reachScope: AdReachScope;
  durationDays: number;
  pricePerDayPaise: number;
  basCostPaise: number;
  gstPercent: number;
  gstPaise: number;
  totalPaise: number;
}

/**
 * Mirrors main-app's real `computeAdCost` exactly: a known duration
 * (config.adPricing.durationMultipliers, default 1/3/7/14 days) uses its
 * configured bulk-day multiplier; any other duration falls back to
 * linear (`durationDays * pricePerDay`) — never rejected. GST (18% by
 * default, config.adPricing.gstPercent) is computed server-side here too
 * — the client-shown breakdown must never be trusted as the charged
 * amount.
 */
export function calculateCost(reachScope: AdReachScope, durationDays: number): AdCost {
  const pricePerDayPaise = config.adPricing.scopePricePerDayPaise[reachScope];
  const multiplier = config.adPricing.durationMultipliers[durationDays] ?? durationDays;
  const basCostPaise = Math.round(pricePerDayPaise * multiplier);
  const gstPercent = config.adPricing.gstPercent;
  const gstPaise = Math.round((basCostPaise * gstPercent) / 100);
  return { reachScope, durationDays, pricePerDayPaise, basCostPaise, gstPercent, gstPaise, totalPaise: basCostPaise + gstPaise };
}

// -----------------------------------------------------------------------------
// POST /ad-campaigns
// -----------------------------------------------------------------------------

export interface AdCampaign {
  id: string;
  creatorUserId: string;
  format: string;
  contentType: string | null;
  contentId: string | null;
  creativeUrl: string | null;
  headline: string | null;
  ctaText: string | null;
  goal: string;
  destinationValue: string | null;
  reachScope: string;
  targetCountry: string | null;
  targetState: string | null;
  targetCity: string | null;
  ageMin: number;
  ageMax: number;
  gender: string;
  interests: string[];
  languages: string[];
  deviceTarget: string;
  frequencyCapPerDay: number;
  durationDays: number;
  basCostPaise: number;
  gstPaise: number;
  totalPaise: number;
  startDate: string;
  endDate: string;
  status: string;
  createdAt: string;
}

interface AdCampaignDbRow {
  id: string;
  creator_user_id: string;
  format: string;
  content_type: string | null;
  content_id: string | null;
  creative_url: string | null;
  headline: string | null;
  cta_text: string | null;
  goal: string;
  destination_value: string | null;
  reach_scope: string;
  target_country: string | null;
  target_state: string | null;
  target_city: string | null;
  age_min: number;
  age_max: number;
  gender: string;
  interests: unknown;
  languages: unknown;
  device_target: string;
  frequency_cap_per_day: number;
  duration_days: number;
  base_cost_paise: number;
  gst_paise: number;
  total_paise: number;
  // node-postgres returns a `date`-typed column as a JS `Date` object by
  // default (not a string) — the type here reflects that real runtime
  // shape; toDateOnlyString below is what normalizes it back to the
  // "YYYY-MM-DD" this service works with everywhere else (request input,
  // activeOrPendingStart's comparison, the API response shape).
  start_date: string | Date;
  end_date: string | Date;
  status: string;
  created_at: string;
}

/** See AdCampaignDbRow's start_date/end_date doc comment — a `date` column comes back as a `Date` object (UTC midnight for that calendar date), never a plain string, from every raw query in this file (SELECT *, RETURNING *). Comparing a `Date` directly against an ISO string with `<=` (as activeOrPendingStart used to) silently miscompares (`Date` prefers `toString()`, not `valueOf()`, under the `<=` operator's default ToPrimitive hint) — this is the one place that conversion happens, applied everywhere a raw DB row's date column is read. */
function toDateOnlyString(value: string | Date): string {
  return value instanceof Date ? value.toISOString().slice(0, 10) : value;
}

function mapCampaignRow(row: AdCampaignDbRow): AdCampaign {
  return {
    id: row.id,
    creatorUserId: row.creator_user_id,
    format: row.format,
    contentType: row.content_type,
    contentId: row.content_id,
    creativeUrl: row.creative_url,
    headline: row.headline,
    ctaText: row.cta_text,
    goal: row.goal,
    destinationValue: row.destination_value,
    reachScope: row.reach_scope,
    targetCountry: row.target_country,
    targetState: row.target_state,
    targetCity: row.target_city,
    ageMin: row.age_min,
    ageMax: row.age_max,
    gender: row.gender,
    interests: Array.isArray(row.interests) ? (row.interests as string[]) : [],
    languages: Array.isArray(row.languages) ? (row.languages as string[]) : [],
    deviceTarget: row.device_target,
    frequencyCapPerDay: row.frequency_cap_per_day,
    durationDays: row.duration_days,
    basCostPaise: row.base_cost_paise,
    gstPaise: row.gst_paise,
    totalPaise: row.total_paise,
    startDate: toDateOnlyString(row.start_date),
    endDate: toDateOnlyString(row.end_date),
    status: row.status,
    createdAt: row.created_at,
  };
}

/** Real diff in whole days between two ISO yyyy-mm-dd dates, floored at 1 — mirrors main-app's real `diffDaysIso` (`StepBudget.tsx`) exactly, including its own `Math.max(1, ...)` floor. */
function diffDaysIso(startIso: string, endIso: string): number {
  const start = new Date(`${startIso}T00:00:00Z`).getTime();
  const end = new Date(`${endIso}T00:00:00Z`).getTime();
  return Math.max(1, Math.round((end - start) / (24 * 60 * 60 * 1000)));
}

export type CreateCampaignOutcome =
  | { outcome: "success"; campaign: AdCampaign }
  | { outcome: "not_eligible"; reason: string; code?: EligibilityResult["code"] }
  | { outcome: "content_not_found" }
  | { outcome: "content_not_owned" };

/**
 * Verifies the caller's own real eligibility AND (when the creative comes
 * "from your content") the caller's own real ownership of the referenced
 * content — never trusted from the client — before ever computing a cost
 * or persisting a row. `durationDays`/cost are computed here, once, and
 * persisted — `POST /ad-campaigns/:id/pay` charges exactly this stored
 * amount, never a value recomputed a second, possibly-different way at
 * pay time (see the migration's own doc comment).
 */
export async function createCampaign(userId: string, input: CreateCampaignInput): Promise<CreateCampaignOutcome> {
  const eligibility = await checkEligibility(userId);
  if (!eligibility.eligible) {
    return { outcome: "not_eligible", reason: eligibility.reason ?? "Not eligible to create ad campaigns.", code: eligibility.code };
  }

  if (input.contentType && input.contentId) {
    const authorUserId = await resolveOwnContentAuthor(input.contentType, input.contentId);
    if (authorUserId === null) return { outcome: "content_not_found" };
    if (authorUserId !== userId) return { outcome: "content_not_owned" };
  }

  const durationDays = diffDaysIso(input.startDate, input.endDate);
  const cost = calculateCost(input.reachScope, durationDays);

  const result = await pool.query<AdCampaignDbRow>(
    `INSERT INTO ad_campaigns (
       creator_user_id, format, content_type, content_id, creative_url,
       headline, cta_text, goal, destination_value,
       reach_scope, target_country, target_state, target_city,
       age_min, age_max, gender, interests, languages, device_target, frequency_cap_per_day,
       duration_days, base_cost_paise, gst_paise, total_paise,
       start_date, end_date, status
     ) VALUES (
       $1, $2, $3, $4, $5,
       $6, $7, $8, $9,
       $10, $11, $12, $13,
       $14, $15, $16, $17::jsonb, $18::jsonb, $19, $20,
       $21, $22, $23, $24,
       $25, $26, 'pending_payment'
     ) RETURNING *`,
    [
      userId,
      input.format,
      input.contentType ?? null,
      input.contentId ?? null,
      input.creativeUrl ?? null,
      input.headline ?? null,
      input.ctaText ?? null,
      input.goal,
      input.destinationValue ?? null,
      input.reachScope,
      input.country ?? null,
      input.state ?? null,
      input.city ?? null,
      input.ageMin,
      input.ageMax,
      input.gender,
      JSON.stringify(input.interests ?? []),
      JSON.stringify(input.languages ?? []),
      input.deviceTarget,
      input.frequencyCapPerDay,
      durationDays,
      cost.basCostPaise,
      cost.gstPaise,
      cost.totalPaise,
      input.startDate,
      input.endDate,
    ],
  );

  const campaign = mapCampaignRow(result.rows[0]);
  logAudit("ad_campaign_created", { actorUserId: userId, campaignId: campaign.id, totalPaise: campaign.totalPaise }, true);
  return { outcome: "success", campaign };
}

async function resolveOwnContentAuthor(contentType: "pulse_post" | "spark" | "vibe", contentId: string): Promise<string | null> {
  switch (contentType) {
    case "pulse_post": {
      const result = await getPulsePost(contentId, null);
      return result.outcome === "found" ? result.post.authorUserId : null;
    }
    case "spark": {
      const result = await getSpark(contentId, null);
      return result.outcome === "found" ? result.spark.authorUserId : null;
    }
    case "vibe": {
      const result = await getVibe(contentId, null);
      return result.outcome === "found" ? result.vibe.authorUserId : null;
    }
  }
}

// -----------------------------------------------------------------------------
// GET /ad-campaigns
// -----------------------------------------------------------------------------

export async function listCampaigns(userId: string): Promise<AdCampaign[]> {
  const result = await pool.query<AdCampaignDbRow>(`SELECT * FROM ad_campaigns WHERE creator_user_id = $1 ORDER BY created_at DESC`, [userId]);
  return result.rows.map(mapCampaignRow);
}

async function fetchOwnCampaign(userId: string, campaignId: string): Promise<AdCampaignDbRow | null> {
  const result = await pool.query<AdCampaignDbRow>(`SELECT * FROM ad_campaigns WHERE id = $1 AND creator_user_id = $2`, [campaignId, userId]);
  return result.rows[0] ?? null;
}

// -----------------------------------------------------------------------------
// POST /ad-campaigns/:id/pay
// -----------------------------------------------------------------------------

export type PayCampaignOutcome =
  | { outcome: "razorpay_order"; order: CreatedOrder }
  | { outcome: "coins_paid"; campaign: AdCampaign; coinsDebited: number; balance: CoinBalance }
  | { outcome: "not_found" }
  | { outcome: "already_processed" }
  | { outcome: "insufficient_coins"; coinsNeeded: number; balance: number };

/**
 * `activeOrPendingStart` — the "check and handle both" logic this task's
 * own instructions call for: a campaign whose `start_date` has already
 * arrived goes straight to `active`; a future-dated one goes to
 * `pending_start` (same statuses this route and the payments-verify hook
 * below both use, so a campaign can never be activated two different
 * ways).
 */
function activeOrPendingStart(startDate: string | Date): "active" | "pending_start" {
  const today = new Date().toISOString().slice(0, 10);
  return toDateOnlyString(startDate) <= today ? "active" : "pending_start";
}

const AD_COINS_PER_RUPEE_ROUNDING_BASE = 100;

/** Real conversion, confirmed against main-app's real coinsWallet.ts `rupeesToCoins` (100,000 coins = ₹1) — `totalPaise` is converted to whole rupees first (÷100) before applying the rate, matching that function's own `Math.round(rupees * COINS_PER_RUPEE)` exactly rather than working in fractional-paise-of-a-coin. */
function coinsNeededForPaise(totalPaise: number): number {
  return Math.round((totalPaise / AD_COINS_PER_RUPEE_ROUNDING_BASE) * config.adCoinsPerRupee);
}

/**
 * `razorpay`: creates a real order via the EXISTING paymentsService.ts
 * createOrder (the same function Worlds/Coins already use), passing this
 * campaign's own persisted `total_paise` (never a client-supplied amount)
 * and `campaignId` as `referenceId` — the campaign itself is NOT marked
 * paid here; only `POST /payments/verify` (via
 * maybeActivateAdCampaignPurchase below) does that, matching this repo's
 * existing "order creation never grants anything, only a verified payment
 * does" convention (Worlds' own `hasValidWorldPayment` gate).
 *
 * `skrim_coins`: debits real coins (Phase 8A's debitCoins) THEN
 * atomically flips the campaign to active/pending_start
 * (`WHERE status = 'pending_payment'`, never a read-then-write). If that
 * guarded UPDATE loses a race (rowCount 0 — e.g. a concurrent request
 * already paid this campaign a different way), the just-debited coins are
 * refunded immediately (`creditCoins`, reason
 * `ad_campaign_refund_race_<id>`) — a user must never be charged coins
 * for a campaign that a race left unpaid-by-this-attempt.
 */
export async function payCampaign(userId: string, campaignId: string, paymentMethod: "razorpay" | "skrim_coins"): Promise<PayCampaignOutcome> {
  const campaign = await fetchOwnCampaign(userId, campaignId);
  if (!campaign) return { outcome: "not_found" };
  if (campaign.status !== "pending_payment") return { outcome: "already_processed" };

  if (paymentMethod === "razorpay") {
    const order = await createOrder(userId, campaign.total_paise, "INR", "ad_campaign", campaignId);
    return { outcome: "razorpay_order", order };
  }

  const coinsNeeded = coinsNeededForPaise(campaign.total_paise);
  // Medium round 10 (PRO-B12): the coin debit, the campaign going live and
  // its payment record now commit together. If any step fails, nothing is
  // charged and the campaign stays waiting for payment.
  const reason = `ad_campaign_${campaignId}`;
  const client = await pool.connect();
  let balance: CoinBalance;
  let activatedRow: AdCampaignDbRow;
  try {
    await client.query("BEGIN");
    try {
      balance = await debitCoinsTx(client, userId, coinsNeeded, reason);
    } catch (err) {
      await client.query("ROLLBACK");
      if (err instanceof InsufficientCoinsError) {
        const current = await getBalance(userId);
        return { outcome: "insufficient_coins", coinsNeeded, balance: current.balance };
      }
      throw err;
    }
    const newStatus = activeOrPendingStart(campaign.start_date);
    const activated = await client.query<AdCampaignDbRow>(
      `UPDATE ad_campaigns SET status = $1 WHERE id = $2 AND creator_user_id = $3 AND status = 'pending_payment' RETURNING *`,
      [newStatus, campaignId, userId],
    );
    if (activated.rowCount === 0) {
      // Paid another way at the same moment: undo the debit, charge nothing.
      await client.query("ROLLBACK");
      logAudit("ad_campaign_coins_payment_raced", { actorUserId: userId, campaignId, coinsNeeded }, false);
      return { outcome: "already_processed" };
    }
    activatedRow = activated.rows[0];
    await client.query(
      `INSERT INTO ad_campaign_payments (campaign_id, payment_id, amount_paise, paid_with) VALUES ($1, NULL, $2, 'skrim_coins')`,
      [campaignId, campaign.total_paise],
    );
    await client.query("COMMIT");
  } catch (err) {
    await client.query("ROLLBACK").catch(() => {});
    throw err;
  } finally {
    client.release();
  }
  noteCoinsDebited(userId, coinsNeeded, reason);

  logAudit("ad_campaign_paid", { actorUserId: userId, campaignId, paidWith: "skrim_coins", coinsDebited: coinsNeeded }, true);
  return { outcome: "coins_paid", campaign: mapCampaignRow(activatedRow), coinsDebited: coinsNeeded, balance };
}

// -----------------------------------------------------------------------------
// Called from src/paymentsRegistry.ts's POST /payments/verify handler, only
// on a successful verification whose purchaseType is "ad_campaign" — same
// "fire-and-verified" posture as coinsService.ts's
// maybeCreditCoinPackPurchase (only ever reached after
// paymentsService.ts's verifyAndMarkPaid has ALREADY marked the order
// paid, so this function does not need its own idempotency check against
// Razorpay replay — that's already handled upstream).
// -----------------------------------------------------------------------------

export type ActivateAdCampaignResult = { activated: true; campaign: AdCampaign } | { activated: false };

/**
 * Looks up the verified order's own persisted `reference_id` (the
 * campaignId — see paymentSchemas.ts's `.refine`, which requires it at
 * create-order time for `purchaseType === 'ad_campaign'`) rather than
 * relying on verifyAndMarkPaid's return value to carry it — same
 * "re-query payment_orders for what's needed, don't widen the shared
 * verify function's return type for one purchase type" posture
 * worldsService.ts's hasValidWorldPayment already established.
 */
export async function maybeActivateAdCampaignPurchase(userId: string, orderId: string, purchaseType: string): Promise<ActivateAdCampaignResult> {
  if (purchaseType !== "ad_campaign") return { activated: false };

  const orderResult = await pool.query<{ reference_id: string | null; amount: number }>(
    `SELECT reference_id, amount FROM payment_orders WHERE order_id = $1 AND user_id = $2`,
    [orderId, userId],
  );
  const orderRow = orderResult.rows[0];
  const campaignId = orderRow?.reference_id;
  if (!campaignId) {
    logAudit("ad_campaign_activation_unmatched_order", { actorUserId: userId, orderId }, false);
    return { activated: false };
  }

  const campaign = await fetchOwnCampaign(userId, campaignId);
  if (!campaign) {
    logAudit("ad_campaign_activation_unmatched_order", { actorUserId: userId, orderId, campaignId }, false);
    return { activated: false };
  }

  // PRO-B02: only a payment of the campaign's full price activates it.
  if (!orderRow || orderRow.amount !== campaign.total_paise) {
    logAudit(
      "ad_campaign_activation_amount_mismatch",
      { actorUserId: userId, orderId, campaignId, paidPaise: orderRow?.amount ?? null, pricePaise: campaign.total_paise },
      true,
    );
    return { activated: false };
  }

  const newStatus = activeOrPendingStart(campaign.start_date);
  const activated = await pool.query<AdCampaignDbRow>(
    `UPDATE ad_campaigns SET status = $1 WHERE id = $2 AND creator_user_id = $3 AND status = 'pending_payment' RETURNING *`,
    [newStatus, campaignId, userId],
  );

  if (activated.rowCount === 0) {
    // Already activated by a prior call (should be unreachable —
    // verifyAndMarkPaid's own status='created' guard makes this branch
    // fire at most once per order — kept as a defensive no-op, not an
    // error, since the underlying payment DID succeed either way).
    return { activated: false };
  }

  await pool.query(
    `INSERT INTO ad_campaign_payments (campaign_id, payment_id, amount_paise, paid_with) VALUES ($1, $2, $3, 'razorpay')`,
    [campaignId, orderId, orderRow.amount],
  );

  logAudit("ad_campaign_paid", { actorUserId: userId, campaignId, paidWith: "razorpay", orderId }, true);
  return { activated: true, campaign: mapCampaignRow(activated.rows[0]) };
}

// -----------------------------------------------------------------------------
// POST /ad-campaigns/:id/{pause,resume}
// -----------------------------------------------------------------------------

export type CampaignActionOutcome = { outcome: "success"; campaign: AdCampaign } | { outcome: "not_found" } | { outcome: "conflict" };

export async function pauseCampaign(userId: string, campaignId: string): Promise<CampaignActionOutcome> {
  const existing = await fetchOwnCampaign(userId, campaignId);
  if (!existing) return { outcome: "not_found" };
  if (existing.status !== "active") return { outcome: "conflict" };

  const result = await pool.query<AdCampaignDbRow>(
    `UPDATE ad_campaigns SET status = 'paused' WHERE id = $1 AND creator_user_id = $2 AND status = 'active' RETURNING *`,
    [campaignId, userId],
  );
  if (result.rowCount === 0) return { outcome: "conflict" };
  logAudit("ad_campaign_paused", { actorUserId: userId, campaignId }, true);
  return { outcome: "success", campaign: mapCampaignRow(result.rows[0]) };
}

export async function resumeCampaign(userId: string, campaignId: string): Promise<CampaignActionOutcome> {
  const existing = await fetchOwnCampaign(userId, campaignId);
  if (!existing) return { outcome: "not_found" };
  if (existing.status !== "paused") return { outcome: "conflict" };

  const newStatus = activeOrPendingStart(existing.start_date);
  const result = await pool.query<AdCampaignDbRow>(
    `UPDATE ad_campaigns SET status = $1 WHERE id = $2 AND creator_user_id = $3 AND status = 'paused' RETURNING *`,
    [newStatus, campaignId, userId],
  );
  if (result.rowCount === 0) return { outcome: "conflict" };
  logAudit("ad_campaign_resumed", { actorUserId: userId, campaignId, newStatus }, true);
  return { outcome: "success", campaign: mapCampaignRow(result.rows[0]) };
}

// -----------------------------------------------------------------------------
// Phase 17B — real ad delivery: selection (called from src/contentRegistry.ts's
// feed-listing routes), impression recording, click recording, and owner
// dashboard aggregation. See migration 1736500000000's doc comment for the
// ad_impressions/ad_clicks schema this all reads/writes.
// -----------------------------------------------------------------------------

/**
 * Confirmed by reading main-app source before choosing this mapping, not
 * guessed: neither the Pulse feed nor Discover/Spark stories render any
 * ad-in-feed UI anywhere today (grep-confirmed — the only "Sponsored" text
 * anywhere in main-app is `StepCreative.tsx`'s own ad-creation PREVIEW
 * card, shown only to the campaign's creator while building it, never in a
 * real viewer's feed) — so there is no existing wire contract dictating
 * which `format`s belong in which placement. This mapping is this task's
 * own reasonable, documented design: `'post'`/`'story'` are the literal,
 * confirmed formats main-app informally brands "Pulse Ad"/"Spark Ad"
 * respectively (see AD_FORMATS' doc comment, config.ts); `'video'`/
 * `'carousel'` are generic, non-story-specific formats grouped into the
 * main Pulse feed rather than Spark's ephemeral story rail.
 */
const PLACEMENT_TO_FORMATS: Record<AdPlacement, AdFormat[]> = {
  pulse_feed: ["post", "video", "carousel"],
  spark_stories: ["story"],
};

/**
 * The shape a client actually receives for an injected ad — deliberately
 * NOT the full `AdCampaign` shape: targeting criteria (age/gender/
 * location/interests/languages/device/frequency cap), cost, and lifecycle
 * dates are the advertiser's own private campaign data, not something to
 * leak to every viewer the ad happens to reach. Only what's needed to
 * actually RENDER and act on the ad is exposed.
 */
export interface PublicAdView {
  isAd: true;
  campaignId: string;
  /** PRO-B10: send this back to POST /ad-impressions/:id/viewed (or /dismiss). */
  impressionId: string;
  format: AdFormat;
  headline: string | null;
  ctaText: string | null;
  goal: string;
  destinationValue: string | null;
  creativeUrl: string | null;
  contentType: string | null;
  contentId: string | null;
}

function toPublicAdView(campaign: AdCampaignDbRow, impressionId: string): PublicAdView {
  return {
    isAd: true,
    campaignId: campaign.id,
    impressionId,
    format: campaign.format as AdFormat,
    headline: campaign.headline,
    ctaText: campaign.cta_text,
    goal: campaign.goal,
    destinationValue: campaign.destination_value,
    creativeUrl: campaign.creative_url,
    contentType: campaign.content_type,
    contentId: campaign.content_id,
  };
}

/**
 * Real, targeting-matched ad selection for one specific viewer/placement,
 * called from src/contentRegistry.ts's GET /posts (`pulse_feed`) and GET
 * /sparks (`spark_stories`) — see those routes for how the result is
 * spliced into a feed response. Returns `null` (never a fabricated/forced
 * match) when no eligible campaign exists for this viewer right now — not
 * every user matches every advertiser's targeting, and an empty ad slot is
 * the correct, honest outcome in that case, not an error.
 *
 * Matching criteria, in the same real, non-fabricated spirit as
 * `estimateReach` above (reused conceptually, not literally — the query
 * direction is reversed: `estimateReach` filters MANY users by ONE
 * campaign's literal targeting values; this filters MANY active campaigns
 * by ONE specific viewer's real profile, so the SQL text can't be shared
 * verbatim, but the underlying matching RULES are identical):
 *  - `age_min`/`age_max` — via `users.date_of_birth`, same
 *    include-when-unknown posture as `estimateReach` (a viewer with no DOB
 *    on file is never excluded from an age-targeted campaign here either —
 *    consistent, not a new inconsistency).
 *  - Location — `reach_scope = 'worldwide'` always passes; otherwise the
 *    viewer's own `users.location` must contain the campaign's most
 *    specific target term (city, else state, else country) as a
 *    case-insensitive substring, via `strpos`/`position` (NOT `ILIKE`,
 *    deliberately — `ILIKE` would require escaping `%`/`_` inside the
 *    campaign's own free-text location fields to avoid them being
 *    misinterpreted as wildcards; `position()` treats both sides as plain
 *    literal text, so no escaping is needed at all for the identical
 *    substring-containment check). A viewer with no `location` set is
 *    excluded from any non-worldwide campaign — same behavior
 *    `estimateReach`'s own `location ILIKE pattern` already has for a
 *    NULL-location row.
 *  - Device — genuinely NEW real data `estimateReach` doesn't have access
 *    to (that function only estimates a count, never a specific viewer):
 *    `device_target = 'all'` always passes; otherwise the viewer must have
 *    at least one real `devices` row with `status = 'active'` and a
 *    matching `platform` (case-insensitive). Deliberately EXCLUDE-on-unknown
 *    here (the opposite of the age field's include-when-unknown default) —
 *    this is real ad SERVING, not a marketing estimate: showing a
 *    device-targeted ad (e.g. "Download on Play Store") to a viewer we
 *    cannot confirm is on that platform would waste the impression/
 *    frequency-cap slot and mislead the advertiser's own targeting intent.
 *  - Gender/interests/languages — same as `estimateReach`: NOT applied.
 *    `users` has no such columns anywhere in this repo's schema (confirmed
 *    by grep) — never fabricated.
 *  - The campaign's own creator never sees their own ad in their own feed
 *    — a judgment call (not explicitly requested), same "self-actions
 *    excluded" precedent as Creator Dashboard's self-view exclusion.
 *  - Real, per-viewer, per-campaign, ROLLING 24h frequency cap: a campaign
 *    already at or beyond its own `frequency_cap_per_day` real impressions
 *    for THIS viewer in the last 24 hours is excluded — a correlated
 *    subquery against `ad_impressions`, not a decorative column.
 *
 * If more than one campaign is eligible, one is picked uniformly at random
 * (`ORDER BY random() LIMIT 1`) — the simplest fair approach; this app has
 * no bidding/auction system to rank eligible campaigns by (see
 * AD_FORMATS' doc comment, config.ts — flat-rate pricing only), so a
 * random pick among equally-eligible campaigns needs no further
 * justification.
 *
 * IMPRESSION RECORDING HAPPENS HERE, AT SELECTION TIME — not behind a
 * separate client confirmation call. The server already knows, at the
 * moment it hands this ad to the client, that it is about to be shown;
 * requiring a second round trip just to confirm what the server already
 * did would be needless complexity for a feature with no real fraud
 * surface beyond what the frequency cap already bounds. This is also
 * exactly why a client must never re-request the same feed page twice
 * expecting the same ad without an intervening real page of organic
 * content — every call to this function that finds a match writes a real,
 * counted impression.
 */
export async function selectAdForUser(viewerUserId: string, placement: AdPlacement): Promise<PublicAdView | null> {
  const formats = PLACEMENT_TO_FORMATS[placement];

  const userResult = await pool.query<{ date_of_birth: string | Date | null; location: string | null }>(
    `SELECT date_of_birth, location FROM users WHERE user_id = $1`,
    [viewerUserId],
  );
  const userRow = userResult.rows[0] ?? { date_of_birth: null, location: null };

  const result = await pool.query<AdCampaignDbRow>(
    `SELECT c.* FROM ad_campaigns c
     WHERE c.status = 'active'
       AND c.start_date <= CURRENT_DATE
       AND c.end_date >= CURRENT_DATE
       AND c.creator_user_id <> $1
       AND c.format = ANY($2::text[])
       AND ($3::date IS NULL OR EXTRACT(YEAR FROM age($3::date)) BETWEEN c.age_min AND c.age_max)
       AND (
         c.reach_scope = 'worldwide'
         OR (
           $4::text IS NOT NULL
           AND position(lower(COALESCE(c.target_city, c.target_state, c.target_country)) in lower($4::text)) > 0
         )
       )
       AND (
         c.device_target = 'all'
         OR EXISTS (
           SELECT 1 FROM devices d
           WHERE d.user_id = $1 AND d.status = 'active' AND lower(d.platform) = lower(c.device_target)
         )
       )
       AND (
         SELECT COUNT(*) FROM ad_impressions ai
         WHERE ai.campaign_id = c.id AND ai.viewer_user_id = $1 AND ai.shown_at > now() - interval '24 hours'
       ) < c.frequency_cap_per_day
       AND NOT EXISTS (
         SELECT 1 FROM ad_impressions dis
         WHERE dis.campaign_id = c.id AND dis.viewer_user_id = $1
           AND dis.dismissed_at IS NOT NULL AND dis.dismissed_at > now() - interval '7 days'
       )
     ORDER BY random()
     LIMIT 1`,
    [viewerUserId, formats, userRow.date_of_birth, userRow.location],
  );

  const campaign = result.rows[0];
  if (!campaign) return null;

  // Served, not yet seen: this row holds the frequency-cap slot, and
  // counts as an impression only once the app reports it was seen
  // (markAdImpression below, PRO-B10).
  const inserted = await pool.query<{ id: string }>(
    `INSERT INTO ad_impressions (campaign_id, viewer_user_id, placement) VALUES ($1, $2, $3) RETURNING id`,
    [campaign.id, viewerUserId, placement],
  );
  adImpressionsRecordedTotal.inc({ placement });

  return toPublicAdView(campaign, inserted.rows[0].id);
}

// -----------------------------------------------------------------------------
// POST /ad-impressions/:id/{viewed,dismiss} (PRO-B10)
// -----------------------------------------------------------------------------

export type MarkAdImpressionOutcome = { outcome: "recorded" } | { outcome: "not_found" };

/**
 * Marks an ad this viewer was served as seen, or as dismissed. Only the
 * viewer it was served to can mark it; anyone else gets not_found.
 * Marking twice changes nothing (the first time stands).
 */
export async function markAdImpression(
  viewerUserId: string,
  impressionId: string,
  kind: "viewed" | "dismissed",
): Promise<MarkAdImpressionOutcome> {
  const column = kind === "viewed" ? "viewed_at" : "dismissed_at";
  const result = await pool.query(
    `UPDATE ad_impressions SET ${column} = COALESCE(${column}, now())
     WHERE id::text = $1 AND viewer_user_id = $2`,
    [impressionId, viewerUserId],
  );
  return (result.rowCount ?? 0) > 0 ? { outcome: "recorded" } : { outcome: "not_found" };
}

// -----------------------------------------------------------------------------
// POST /ad-campaigns/:id/click
// -----------------------------------------------------------------------------

export type RecordAdClickOutcome = { outcome: "recorded" } | { outcome: "deduped" } | { outcome: "not_found" } | { outcome: "not_counted" };

/**
 * A real `ad_clicks` row is written UNLESS this same viewer already
 * clicked this SAME campaign within `config.adClickDedupWindowMs` (default
 * 1h) — see that config field's doc comment (config.ts) for the reasoning
 * behind the window length. Deliberately a plain check-then-insert, not a
 * single atomic statement: unlike this repo's financial primitives
 * (`creditCoins`/`debitCoins`), a click counter has no correctness
 * invariant that a rare race could violate — the worst case under a
 * genuine simultaneous double-click is one extra click recorded, a
 * negligible, low-stakes inflation for a CTR metric, not a security or
 * financial one.
 */
export async function recordAdClick(viewerUserId: string, campaignId: string): Promise<RecordAdClickOutcome> {
  const campaignRow = await pool.query<{ status: string; creator_user_id: string }>(
    `SELECT status, creator_user_id FROM ad_campaigns WHERE id = $1`,
    [campaignId],
  );
  if (campaignRow.rowCount === 0) return { outcome: "not_found" };
  const campaign = campaignRow.rows[0];

  // Medium round 10 (PRO-B11): a click only counts on a live campaign, from
  // someone other than its owner, who was actually shown the ad in the last
  // day. The check and the insert run under one lock so a double tap can't
  // count twice.
  if (campaign.status !== "active" || campaign.creator_user_id === viewerUserId) return { outcome: "not_counted" };

  const dedupWindowSeconds = config.adClickDedupWindowMs / 1000;
  const client = await pool.connect();
  try {
    await client.query("BEGIN");
    await client.query(`SELECT pg_advisory_xact_lock(hashtext($1))`, [`ad-click:${campaignId}:${viewerUserId}`]);
    const shown = await client.query(
      `SELECT 1 FROM ad_impressions WHERE campaign_id = $1 AND viewer_user_id = $2 AND shown_at > now() - interval '1 day' LIMIT 1`,
      [campaignId, viewerUserId],
    );
    if ((shown.rowCount ?? 0) === 0) {
      await client.query("ROLLBACK");
      return { outcome: "not_counted" };
    }
    const recent = await client.query(
      `SELECT 1 FROM ad_clicks
       WHERE campaign_id = $1 AND viewer_user_id = $2 AND clicked_at > now() - make_interval(secs => $3)
       LIMIT 1`,
      [campaignId, viewerUserId, dedupWindowSeconds],
    );
    if ((recent.rowCount ?? 0) > 0) {
      await client.query("ROLLBACK");
      return { outcome: "deduped" };
    }
    await client.query(`INSERT INTO ad_clicks (campaign_id, viewer_user_id) VALUES ($1, $2)`, [campaignId, viewerUserId]);
    await client.query("COMMIT");
    return { outcome: "recorded" };
  } catch (err) {
    await client.query("ROLLBACK").catch(() => {});
    throw err;
  } finally {
    client.release();
  }
}

// -----------------------------------------------------------------------------
// GET /ad-campaigns/:id/dashboard
// -----------------------------------------------------------------------------

export interface CampaignDashboardDayBreakdown {
  date: string;
  impressions: number;
  clicks: number;
}

export interface CampaignDashboard {
  campaignId: string;
  status: string;
  format: string;
  goal: string;
  startDate: string;
  endDate: string;
  totalImpressions: number;
  totalClicks: number;
  ctrPercent: number;
  totalPaise: number;
  basCostPaise: number;
  gstPaise: number;
  perDay: CampaignDashboardDayBreakdown[];
}

export type CampaignDashboardOutcome = { outcome: "success"; dashboard: CampaignDashboard } | { outcome: "not_found" };

/**
 * Real, owner-only aggregation — never fabricated. `ctrPercent` is
 * `(clicks / impressions) * 100`, rounded to 2 decimals, `0` when there
 * are no impressions yet (never a divide-by-zero NaN/Infinity).
 *
 * COST FIGURE — decision made and documented, per this task's own
 * explicit request to pick and state an approach: `totalPaise`/
 * `basCostPaise`/`gstPaise` are the campaign's own PERSISTED, already-quoted
 * figures from `ad_campaigns` (the real amount Phase 17A's
 * `createCampaign`/`payCampaign` computed and charged) — NOT a "spent so
 * far / total budget" pair prorated across elapsed days. This app's ad
 * pricing is flat-rate, paid upfront for a fixed reach + duration (see
 * config.ts's AdFeedInjectionConfig block doc comment) — there is no
 * per-impression spend depleting a budget, so a "cost so far" figure would
 * have no real depleting quantity behind it to honestly compute; showing
 * one would imply a spend-depletion model this app doesn't have. The one,
 * real, honest total is what this task's own instructions offered as the
 * simpler alternative: "the real total paid amount."
 *
 * `perDay` only includes days with real recorded activity (no zero-filled
 * gap days) — a day absent from the array means zero impressions AND zero
 * clicks that day, not missing data. Built from two separate GROUP BY
 * queries unioned together (impressions and clicks can land on different
 * days from each other) rather than a single joined query, avoiding a
 * fan-out join between two independently-sized daily counts.
 */
export async function getCampaignDashboard(userId: string, campaignId: string): Promise<CampaignDashboardOutcome> {
  const campaign = await fetchOwnCampaign(userId, campaignId);
  if (!campaign) return { outcome: "not_found" };

  const totals = await pool.query<{ total_impressions: string; total_clicks: string }>(
    `SELECT
       (SELECT COUNT(*) FROM ad_impressions WHERE campaign_id = $1 AND viewed_at IS NOT NULL) AS total_impressions,
       (SELECT COUNT(*) FROM ad_clicks WHERE campaign_id = $1) AS total_clicks`,
    [campaignId],
  );
  const totalImpressions = Number(totals.rows[0]?.total_impressions ?? 0);
  const totalClicks = Number(totals.rows[0]?.total_clicks ?? 0);
  const ctrPercent = totalImpressions > 0 ? Math.round((totalClicks / totalImpressions) * 10000) / 100 : 0;

  const perDayResult = await pool.query<{ day: string; impressions: string; clicks: string }>(
    `SELECT day::text AS day, SUM(impressions)::int AS impressions, SUM(clicks)::int AS clicks FROM (
       SELECT (viewed_at AT TIME ZONE 'UTC')::date AS day, COUNT(*) AS impressions, 0 AS clicks
       FROM ad_impressions WHERE campaign_id = $1 AND viewed_at IS NOT NULL GROUP BY 1
       UNION ALL
       SELECT (clicked_at AT TIME ZONE 'UTC')::date AS day, 0 AS impressions, COUNT(*) AS clicks
       FROM ad_clicks WHERE campaign_id = $1 GROUP BY 1
     ) combined
     GROUP BY day
     ORDER BY day ASC`,
    [campaignId],
  );

  return {
    outcome: "success",
    dashboard: {
      campaignId: campaign.id,
      status: campaign.status,
      format: campaign.format,
      goal: campaign.goal,
      startDate: toDateOnlyString(campaign.start_date),
      endDate: toDateOnlyString(campaign.end_date),
      totalImpressions,
      totalClicks,
      ctrPercent,
      totalPaise: campaign.total_paise,
      basCostPaise: campaign.base_cost_paise,
      gstPaise: campaign.gst_paise,
      perDay: perDayResult.rows.map((row) => ({
        date: row.day,
        impressions: Number(row.impressions),
        clicks: Number(row.clicks),
      })),
    },
  };
}
