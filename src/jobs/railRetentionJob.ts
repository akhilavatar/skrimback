// -----------------------------------------------------------------------------
// src/jobs/railRetentionJob.ts — Skrim Rail round 6.
//
// Every RAIL_RETENTION_INTERVAL_MS (30 min): delete riders' raw places older
// than RAIL_POINT_RETENTION_HOURS (24) and end journeys that sent nothing for
// RAIL_JOURNEY_IDLE_MIN (180) or ran longer than RAIL_JOURNEY_MAX_HOURS (48).
// Round 10: also drops share links that ran out or were turned off a day ago.
// Round 11: and riders' reports older than RAIL_REPORT_RETENTION_DAYS (7).
// Live-map round 7: and delay history older than RAIL_DELAY_LOG_DAYS (60).
// Runs even while Skrim Rail is switched off, so nothing is kept longer than
// promised after it's turned off.
// -----------------------------------------------------------------------------
import { config } from "../config.js";
import { logError, logInfo } from "../logger.js";
import { railRetention } from "../services/rail/journeyService.js";
import { purgeShares } from "../services/rail/shareService.js";
import { purgeReports } from "../services/rail/reportService.js";
import { purgeTimeIssues } from "../services/rail/timeIssueService.js";
import { purgeDelayLog } from "../services/rail/statsService.js";

export async function runRailRetention(): Promise<void> {
  const r = await railRetention();
  const sharesDeleted = await purgeShares();
  const reportsDeleted = await purgeReports();
  const delaysDeleted = await purgeDelayLog();
  const timeIssuesDeleted = await purgeTimeIssues();
  if (r.pointsDeleted || r.journeysEnded || sharesDeleted || reportsDeleted || delaysDeleted || timeIssuesDeleted) logInfo("Skrim Rail clean-up", { ...r, sharesDeleted, reportsDeleted, delaysDeleted, timeIssuesDeleted });
}

export function startRailRetentionScheduler(): { stop: () => void } {
  let interval: NodeJS.Timeout | undefined;
  const run = () => runRailRetention().catch((err: unknown) => logError("Skrim Rail clean-up failed", { message: err instanceof Error ? err.message : String(err) }));
  const first = setTimeout(() => {
    run();
    interval = setInterval(run, config.rail.retentionIntervalMs);
    interval.unref();
  }, Math.floor(Math.random() * 60_000));
  first.unref();
  return { stop: () => { clearTimeout(first); if (interval) clearInterval(interval); } };
}
