// -----------------------------------------------------------------------------
// src/jobs/adCampaignExpiryJob.ts
//
// Phase 17B — real ad delivery: the campaign-lifecycle sweep. Phase 17A's
// ad_campaigns had no background process moving a campaign through its own
// real lifecycle at all — an `active` campaign whose paid-for `end_date`
// had passed stayed `active` forever (still eligible for
// `selectAdForUser` to keep serving it), and a future-dated `pending_start`
// campaign (already paid — see below) never actually started on its own
// once `start_date` arrived without some other action nudging it.
//
// Design: `runCampaignExpiryCheck` is a pure, directly callable, fully
// testable function — deliberately separate from HOW/WHEN it's triggered
// (`startAdCampaignExpiryScheduler`, below), the exact same shape
// src/jobs/calendarReminderJob.ts and src/jobs/dataRetentionJob.ts already
// established for this repo's other daily batch jobs. If this service ever
// moves to a real scheduled Lambda/EventBridge trigger, that trigger only
// needs to call runCampaignExpiryCheck() directly.
//
// CORRECTION to this task's own literal instructions, made and documented
// rather than followed blindly (same "confirm against real code before
// implementing" discipline this repo has applied repeatedly — e.g. the
// Coin Wallet pack catalog, Phase 15's event-timezone fix): the task
// framing asked for "campaigns where status='pending_start'/
// 'pending_payment' and start_date is now today... with confirmed
// payment, transitions them to 'active'." Confirmed against
// src/services/promoteService.ts before writing this: `'pending_payment'`
// is the status a campaign is CREATED with, before any payment has
// happened at all (see createCampaign) — a campaign only ever reaches
// `'pending_start'`/`'active'` AFTER a real, verified payment
// (payCampaign's skrim_coins path, or maybeActivateAdCampaignPurchase's
// Razorpay-verify path). Auto-activating a `'pending_payment'` campaign
// here, purely because its start_date arrived, would activate a real ad
// campaign NO ONE has paid for — a real financial-integrity bug, not a
// faithful implementation of "with confirmed payment." This job therefore
// only ever activates `'pending_start'` rows — status alone already proves
// payment happened (there is no OTHER way to reach that status in this
// codebase, confirmed by grep) — never `'pending_payment'` ones. A
// `'pending_payment'` campaign whose start_date (or even end_date) has
// long since passed is simply left alone by this job; it can still be paid
// at any time via POST /ad-campaigns/:id/pay, at which point
// activeOrPendingStart's own existing logic (promoteService.ts) correctly
// routes it straight to 'active' or 'pending_start' as appropriate.
//
// Scope: `'paused'` campaigns are untouched by this job even if their
// end_date has passed — pausing is a deliberate, owner-controlled action
// (POST /ad-campaigns/:id/pause), and auto-completing a paused campaign
// out from under its owner without them ever resuming it wasn't asked for
// and would be surprising. An owner who resumes a long-paused, now
// past-end-date campaign gets whatever resumeCampaign's own existing
// activeOrPendingStart logic decides (today: 'active', since its
// start_date already passed) — this job doesn't need to special-case
// that; the NEXT time this job runs, that same campaign is a completely
// ordinary 'active'-with-a-past-end_date row and gets completed exactly
// like any other.
// -----------------------------------------------------------------------------

import { pool } from "../db/pool.js";
import { logInfo, logError, logAudit } from "../logger.js";
import { config } from "../config.js";
import { adCampaignExpiryTransitionsTotal } from "../metrics/definitions.js";

export interface CampaignExpiryCheckResult {
  ranAt: number;
  completed: number;
  activated: number;
  cancelledUnpaid: number;
}

/**
 * Medium round 10 (PRO-B05): an ad that was never paid for and whose run
 * dates are over can never go live, so it is closed as 'cancelled' instead
 * of piling up. A campaign with a payment in flight (an order opened in the
 * last day) or a paid order is left alone. Nothing is deleted.
 */
async function cancelStaleUnpaidCampaigns(): Promise<number> {
  const result = await pool.query<{ id: string }>(
    `UPDATE ad_campaigns c
     SET status = 'cancelled'
     WHERE c.status = 'pending_payment' AND c.end_date < CURRENT_DATE
       AND NOT EXISTS (
         SELECT 1 FROM payment_orders po
         WHERE po.reference_id = c.id::text
           AND (po.status = 'paid' OR (po.status = 'created' AND po.created_at > now() - interval '1 day'))
       )
     RETURNING c.id`,
  );
  const count = result.rowCount ?? 0;
  if (count > 0) {
    logAudit("ad_campaign_unpaid_cancelled", { count, campaignIds: result.rows.map((r) => r.id) }, true);
  }
  return count;
}

/**
 * Any campaign still `'active'` OR `'pending_start'` whose `end_date` has
 * already passed is marked `'completed'` — deliberately checking BOTH
 * statuses in one statement (not just `'active'`), so a `'pending_start'`
 * campaign whose entire paid-for window elapsed before it ever got a
 * chance to start goes straight to `'completed'` instead of flickering
 * through `'active'` for one sweep cycle first. Runs BEFORE
 * `activateDuePendingStartCampaigns` below for exactly this reason — see
 * that ordering reflected in `runCampaignExpiryCheck`.
 */
async function completeExpiredCampaigns(): Promise<number> {
  const result = await pool.query<{ id: string }>(
    `UPDATE ad_campaigns
     SET status = 'completed'
     WHERE status IN ('active', 'pending_start') AND end_date < CURRENT_DATE
     RETURNING id`,
  );
  const count = result.rowCount ?? 0;
  if (count > 0) {
    adCampaignExpiryTransitionsTotal.inc({ transition: "completed" }, count);
    logAudit("ad_campaign_expiry_completed", { count, campaignIds: result.rows.map((r) => r.id) }, true);
  }
  return count;
}

/**
 * A `'pending_start'` campaign (already paid — see this file's own module
 * doc comment for why `'pending_payment'` is deliberately NOT included
 * here) whose `start_date` has now arrived (today or earlier) is marked
 * `'active'`. Runs AFTER `completeExpiredCampaigns`, so a `'pending_start'`
 * row whose window already fully elapsed was already moved to
 * `'completed'` by that point and is correctly excluded from this UPDATE's
 * `WHERE status = 'pending_start'` — it can never flicker through
 * `'active'` for even one sweep.
 */
async function activateDuePendingStartCampaigns(): Promise<number> {
  const result = await pool.query<{ id: string }>(
    `UPDATE ad_campaigns
     SET status = 'active'
     WHERE status = 'pending_start' AND start_date <= CURRENT_DATE
     RETURNING id`,
  );
  const count = result.rowCount ?? 0;
  if (count > 0) {
    adCampaignExpiryTransitionsTotal.inc({ transition: "activated" }, count);
    logAudit("ad_campaign_expiry_activated", { count, campaignIds: result.rows.map((r) => r.id) }, true);
  }
  return count;
}

/**
 * Runs the full campaign-lifecycle sweep. Safe to call repeatedly (on
 * startup and on an interval) — both UPDATEs are idempotent, since they
 * only ever transition rows that are genuinely due. A single failed step
 * is caught and logged, never allowed to abort the other — same resilience
 * posture src/jobs/dataRetentionJob.ts's runDailyRetentionCheck already
 * established for its own multi-category sweep.
 */
export async function runCampaignExpiryCheck(): Promise<CampaignExpiryCheckResult> {
  let completed = 0;
  let activated = 0;
  let cancelledUnpaid = 0;

  try {
    cancelledUnpaid = await cancelStaleUnpaidCampaigns();
  } catch (err: unknown) {
    logError("Ad campaign expiry sweep failed (unpaid cleanup step)", {
      message: err instanceof Error ? err.message : String(err),
    });
  }

  try {
    completed = await completeExpiredCampaigns();
  } catch (err: unknown) {
    logError("Ad campaign expiry sweep failed (completion step)", {
      message: err instanceof Error ? err.message : String(err),
    });
  }

  try {
    activated = await activateDuePendingStartCampaigns();
  } catch (err: unknown) {
    logError("Ad campaign expiry sweep failed (activation step)", {
      message: err instanceof Error ? err.message : String(err),
    });
  }

  const ranAt = Date.now();
  logInfo("Ad campaign expiry/activation daily check complete", { completed, activated, cancelledUnpaid });
  return { ranAt, completed, activated, cancelledUnpaid };
}

// -----------------------------------------------------------------------------
// Scheduling — same simple in-process daily interval + randomized initial
// jitter as src/jobs/calendarReminderJob.ts's startCalendarReminderScheduler
// / src/jobs/dataRetentionJob.ts's startDataRetentionScheduler (see either
// file's own doc comment for the full reasoning; not repeated here). Both
// the interval and jitter window are env-tunable
// (config.adCampaignExpiryJobIntervalMs/JitterMs) rather than hardcoded.
// -----------------------------------------------------------------------------

export interface AdCampaignExpiryScheduler {
  stop: () => void;
}

export function startAdCampaignExpiryScheduler(): AdCampaignExpiryScheduler {
  const jitterMs = Math.floor(Math.random() * Math.max(config.adCampaignExpiryJobJitterMs, 1));

  let dailyInterval: NodeJS.Timeout | undefined;

  const initialTimer = setTimeout(() => {
    runCampaignExpiryCheck().catch((err: unknown) => {
      logError("Ad campaign expiry job failed (initial run)", { message: err instanceof Error ? err.message : String(err) });
    });

    dailyInterval = setInterval(() => {
      runCampaignExpiryCheck().catch((err: unknown) => {
        logError("Ad campaign expiry job failed", { message: err instanceof Error ? err.message : String(err) });
      });
    }, config.adCampaignExpiryJobIntervalMs);
    dailyInterval.unref();
  }, jitterMs);
  initialTimer.unref();

  return {
    stop: () => {
      clearTimeout(initialTimer);
      if (dailyInterval) clearInterval(dailyInterval);
    },
  };
}
