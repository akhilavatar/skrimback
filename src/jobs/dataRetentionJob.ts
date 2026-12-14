// -----------------------------------------------------------------------------
// src/jobs/dataRetentionJob.ts
//
// Data Retention real deletion job. Data Retention settings
// (src/dataRetentionRegistry.ts, migration
// 1735200000000_data-retention-settings.cjs) previously had nothing acting
// on them at all — this is the job that actually deletes content past its
// configured retention window, one real DELETE per category, per user's
// own configured (or default) window.
//
// Design: `runDailyRetentionCheck` is a pure, directly callable, fully
// testable function — deliberately separate from HOW/WHEN it gets
// triggered (`startDataRetentionScheduler`, below), exactly the same shape
// src/jobs/calendarReminderJob.ts already established for this repo's one
// other daily batch job. If this service ever moves to a real scheduled
// Lambda/EventBridge trigger, that trigger only needs to call
// runDailyRetentionCheck() directly — only startDataRetentionScheduler (the
// trigger mechanism) would be replaced/removed.
//
// Per-category deletion is a single atomic `DELETE ... WHERE id IN
// (SELECT ...)` per category — never a read-then-delete-per-row loop — a
// LEFT JOIN against data_retention_settings resolves each row's real
// owner-configured window. Fix round 1 (SET-B19): a category the owner never
// set, or set to keep forever (0), is never swept. It used to default to 365 via
// COALESCE when no explicit row exists, matching
// dataRetentionSettingsService.ts's own default. `make_interval(days =>
// ...)` (not string concatenation) computes the cutoff — day-granularity
// only (no calendar month/year rollover concern here, unlike Phase 15's
// event-date handling, since every valid retention_days value IS already a
// whole number of days — see the migration's doc comment for the real,
// confirmed [1,7,14,28,56,84,182,365] set).
//
// Two of the seven categories are deliberately NOT real DELETEs — see
// TAGS_MENTIONS and CONNECT_MESSAGES below for exactly why, rather than
// silently faking deletion logic against data that doesn't exist.
//
// Fix: real S3 cleanup on hard-delete. Pulse Posts and Vibe Posts both have
// real media fields (pulse_posts.media_url; vibes.video_url/thumbnail_url —
// the two categories in this file with actual attached media, confirmed
// against their migrations before writing this) — sweepPulsePosts/
// sweepVibePosts now also delete the underlying S3 object(s) for each row
// they delete, via src/services/s3Client.ts's deleteS3ObjectForMediaUrl.
// ORDER, deliberately chosen and documented: the DB DELETE always runs
// FIRST (unchanged, still one atomic statement — see s3Client.ts's own
// CAVEAT for why this repo can't yet exercise this against a real bucket),
// and S3 cleanup runs AFTER, per-row, best-effort. This is the only order
// that guarantees a media-cleanup failure (missing bucket config, a
// transient S3 error) can NEVER block the database deletion itself, per
// this fix's own explicit requirement — deleteS3ObjectForMediaUrl already
// never throws, so this ordering is belt-and-suspenders, not load-bearing
// on its own, but it's the more defensible choice than a read-then-delete
// two-step that would reintroduce the exact race this job's own doc
// comment already warns against avoiding elsewhere.
// -----------------------------------------------------------------------------

import { pool } from "../db/pool.js";
import { logInfo, logError, logAudit } from "../logger.js";
import { config } from "../config.js";
import { KEEP_FOREVER, type DataRetentionContentType } from "../services/dataRetentionSettingsService.js";
import { dataRetentionDeletedTotal } from "../metrics/definitions.js";
import { deleteS3ObjectForMediaUrl } from "../services/s3Client.js";

export interface CategorySweepResult {
  contentType: DataRetentionContentType;
  deleted: number;
  /** True for a category with no real backing data to delete (tags_mentions, connect_messages) — see those two functions' own doc comments. */
  hasBackingData: boolean;
}

export interface DailyRetentionCheckResult {
  ranAt: number;
  results: CategorySweepResult[];
}

/**
 * Shared shape for the five real, table-backed categories below — one
 * dedicated function per category (not a single generic helper that
 * interpolates table/column names into SQL) so every query stays a plain,
 * directly-readable literal string, matching this repo's own established
 * preference (see pulsePostsService.ts/sparksService.ts/vibesService.ts,
 * which are the "same shape" but never unified into one generic function
 * either).
 */
async function deleteExpiredRows(sql: string, contentType: DataRetentionContentType): Promise<CategorySweepResult> {
  const result = await pool.query<{ id: string }>(sql);
  return recordSweepResult(contentType, result.rowCount ?? 0);
}

/** Shared metric/audit tail shared by every real-DELETE sweep below, including the two S3-cleanup-aware ones — factored out so deleteExpiredRows and sweepPulsePosts/sweepVibePosts (which need the RETURNING row data for S3 cleanup and can't go through deleteExpiredRows unmodified) don't duplicate this bookkeeping. */
function recordSweepResult(contentType: DataRetentionContentType, deleted: number): CategorySweepResult {
  if (deleted > 0) {
    dataRetentionDeletedTotal.inc({ content_type: contentType }, deleted);
    logAudit("data_retention_deleted", { contentType, count: deleted }, true);
  }
  return { contentType, deleted, hasBackingData: true };
}

/**
 * Pulse Posts — deletes pulse_posts rows older than the author's
 * configured (or default) 'pulse_posts' retention window, AND the real S3
 * object each deleted row's `media_url` pointed at (if any — see this
 * file's own module doc comment for the ordering/failure-isolation
 * reasoning, and s3Client.ts's CAVEAT for why this can't be end-to-end
 * verified in this environment yet).
 */
async function sweepPulsePosts(): Promise<CategorySweepResult> {
  const result = await pool.query<{ id: string; media_url: string | null }>(
    `WITH targets AS (
       SELECT p.id
       FROM pulse_posts p
       JOIN data_retention_settings r ON r.user_id = p.author_user_id AND r.content_type = 'pulse_posts'
       WHERE p.created_at < now() - make_interval(days => r.retention_days)
         AND r.retention_days > ${KEEP_FOREVER}
     )
     DELETE FROM pulse_posts WHERE id IN (SELECT id FROM targets) RETURNING id, media_url`,
  );
  for (const row of result.rows) {
    await deleteS3ObjectForMediaUrl(row.media_url);
  }
  return recordSweepResult("pulse_posts", result.rowCount ?? 0);
}

/**
 * Vibe Posts — same pattern as Pulse Posts, over the vibes table. A Vibe
 * can have TWO real media fields (`video_url`, always set — a Vibe is
 * fundamentally a video post; `thumbnail_url`, nullable) — both are
 * cleaned up per deleted row.
 */
async function sweepVibePosts(): Promise<CategorySweepResult> {
  const result = await pool.query<{ id: string; video_url: string | null; thumbnail_url: string | null; image_url: string | null }>(
    `WITH targets AS (
       SELECT v.id
       FROM vibes v
       JOIN data_retention_settings r ON r.user_id = v.author_user_id AND r.content_type = 'vibe_posts'
       WHERE v.created_at < now() - make_interval(days => r.retention_days)
         AND r.retention_days > ${KEEP_FOREVER}
     )
     DELETE FROM vibes WHERE id IN (SELECT id FROM targets) RETURNING id, video_url, thumbnail_url, image_url`,
  );
  for (const row of result.rows) {
    await deleteS3ObjectForMediaUrl(row.video_url);
    await deleteS3ObjectForMediaUrl(row.thumbnail_url);
    await deleteS3ObjectForMediaUrl(row.image_url);
  }
  return recordSweepResult("vibe_posts", result.rowCount ?? 0);
}

/** Saved Items — expires based on when the item was SAVED (saved_items.created_at), independent of the underlying content's own age, matching main-app's real dataRetention.ts sweepSaved (which keys off a separate savedAt timestamp, not the post's own createdAt). */
async function sweepSavedItems(): Promise<CategorySweepResult> {
  return deleteExpiredRows(
    `WITH targets AS (
       SELECT s.id
       FROM saved_items s
       JOIN data_retention_settings r ON r.user_id = s.user_id AND r.content_type = 'saved_items'
       WHERE s.created_at < now() - make_interval(days => r.retention_days)
         AND r.retention_days > ${KEEP_FOREVER}
     )
     DELETE FROM saved_items WHERE id IN (SELECT id FROM targets) RETURNING id`,
    "saved_items",
  );
}

/** Reshares — deletes the local repost POINTER (reposts row), never the original reposted content. */
async function sweepReshares(): Promise<CategorySweepResult> {
  return deleteExpiredRows(
    `WITH targets AS (
       SELECT rp.id
       FROM reposts rp
       JOIN data_retention_settings r ON r.user_id = rp.reposter_user_id AND r.content_type = 'reshares'
       WHERE rp.created_at < now() - make_interval(days => r.retention_days)
         AND r.retention_days > ${KEEP_FOREVER}
     )
     DELETE FROM reposts WHERE id IN (SELECT id FROM targets) RETURNING id`,
    "reshares",
  );
}

/**
 * Game Coins — deletes individual coin_transactions LEDGER LOG entries
 * older than the retention window, WITHOUT touching coin_balances.
 *
 * SAFEGUARD, confirmed not assumed: read src/services/coinsService.ts
 * before writing this — coin_balances.balance is a running total,
 * independently maintained by creditCoins/debitCoins' own atomic
 * UPSERT/guarded-UPDATE (never derived by summing coin_transactions live,
 * anywhere in this repo — confirmed by grep). Deleting old ledger rows
 * here therefore CANNOT corrupt a user's balance; it only removes their
 * historical transaction log entries (what GET /skrimchat-coins/
 * transactions returns), which is exactly what "Game Coins — Individual
 * earned/purchased coin entries" in the Data Retention UI describes.
 */
async function sweepGameCoins(): Promise<CategorySweepResult> {
  return deleteExpiredRows(
    `WITH targets AS (
       SELECT ct.id
       FROM coin_transactions ct
       JOIN data_retention_settings r ON r.user_id = ct.user_id AND r.content_type = 'game_coins'
       WHERE ct.created_at < now() - make_interval(days => r.retention_days)
         AND r.retention_days > ${KEEP_FOREVER}
     )
     DELETE FROM coin_transactions WHERE id IN (SELECT id FROM targets) RETURNING id`,
    "game_coins",
  );
}

/**
 * Tags & Mentions — NO real backing table. Confirmed by grep across
 * src/ and migrations/ before writing this job: this repo has never built
 * a tags/mentions table (main-app's own dataRetention.ts sweeps
 * localStorage-only notification queues for this category — nothing
 * server-side to mirror). Matches an earlier audit's own finding that
 * "Tagged" was likely mock-only in this app. Always reports
 * `{deleted: 0, hasBackingData: false}` — never fabricates a deletion
 * count for data that doesn't exist server-side.
 */
function sweepTagsMentions(): CategorySweepResult {
  return { contentType: "tags_mentions", deleted: 0, hasBackingData: false };
}

/**
 * Connect Messages — NO real backing data to delete, BY DESIGN, not an
 * oversight. This app's 1:1/group chat is fully E2E — every chat message
 * (live-chat-message, live-chat-attachment, etc., src/server.ts) is a pure
 * ephemeral WS relay; this server never persists message plaintext OR
 * ciphertext anywhere (confirmed throughout this repo's own history — see
 * e.g. the Conversations feature's own "E2E trust boundary" section: even
 * conversations.last_message_preview is deliberately left NULL for every
 * 1:1 conversation for this exact reason). There is therefore no
 * message-content table this job could delete rows from without
 * inventing server-side message storage that doesn't exist and this task
 * did not ask for. `conversations`/`conversation_members`/
 * `message_requests` (the real tables this repo DOES have in this area)
 * are membership/index metadata, not message content or history, and
 * deleting them would break an ACTIVE conversation's existence, not
 * "retain messages for N days" — out of scope for a content-retention
 * sweep. Always reports `{deleted: 0, hasBackingData: false}`.
 */
function sweepConnectMessages(): CategorySweepResult {
  return { contentType: "connect_messages", deleted: 0, hasBackingData: false };
}

/**
 * Runs the full deletion pass across all seven Data Retention categories.
 * Safe to call repeatedly (on startup and on an interval) — each sweep is
 * idempotent, since it only ever removes rows that are actually past their
 * configured (or default) retention window. A single failed category
 * (e.g. a transient DB hiccup) is caught and logged, never allowed to
 * abort the other six categories' sweeps for the day.
 */
export async function runDailyRetentionCheck(): Promise<DailyRetentionCheckResult> {
  const sweeps: Array<() => Promise<CategorySweepResult> | CategorySweepResult> = [
    sweepPulsePosts,
    sweepVibePosts,
    sweepSavedItems,
    sweepReshares,
    sweepTagsMentions,
    sweepConnectMessages,
    sweepGameCoins,
  ];

  const results: CategorySweepResult[] = [];
  for (const sweep of sweeps) {
    try {
      results.push(await sweep());
    } catch (err: unknown) {
      logError("Data retention sweep failed for a category", {
        message: err instanceof Error ? err.message : String(err),
      });
    }
  }

  const ranAt = Date.now();
  logInfo("Data retention daily check complete", {
    totalDeleted: results.reduce((sum, r) => sum + r.deleted, 0),
    byCategory: Object.fromEntries(results.map((r) => [r.contentType, r.deleted])),
  });
  return { ranAt, results };
}

// -----------------------------------------------------------------------------
// Scheduling — same simple in-process daily interval + randomized initial
// jitter as src/jobs/calendarReminderJob.ts's startCalendarReminderScheduler
// (see that function's own doc comment for the full reasoning; not
// repeated here). Both the interval and jitter window are env-tunable
// (config.dataRetentionJobIntervalMs/dataRetentionJobJitterMs) rather than
// hardcoded.
// -----------------------------------------------------------------------------

export interface DataRetentionScheduler {
  stop: () => void;
}

export function startDataRetentionScheduler(): DataRetentionScheduler {
  const jitterMs = Math.floor(Math.random() * Math.max(config.dataRetentionJobJitterMs, 1));

  let dailyInterval: NodeJS.Timeout | undefined;

  const initialTimer = setTimeout(() => {
    runDailyRetentionCheck().catch((err: unknown) => {
      logError("Data retention job failed (initial run)", { message: err instanceof Error ? err.message : String(err) });
    });

    dailyInterval = setInterval(() => {
      runDailyRetentionCheck().catch((err: unknown) => {
        logError("Data retention job failed", { message: err instanceof Error ? err.message : String(err) });
      });
    }, config.dataRetentionJobIntervalMs);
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
