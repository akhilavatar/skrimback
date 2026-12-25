// -----------------------------------------------------------------------------
// src/jobs/railAlertJob.ts — Skrim Rail round 9.
//
// Every RAIL_ALERT_INTERVAL_MS (1 minute) while Skrim Rail is switched on:
// for each followed train run, "running late" alerts (only from riders'
// places, never from the timetable alone; again after 10 more minutes) and a
// "close to your station" alert once. See runRailAlerts in watchService.ts.
// -----------------------------------------------------------------------------
import { config } from "../config.js";
import { logError, logInfo } from "../logger.js";
import { runRailAlerts } from "../services/rail/watchService.js";

export function startRailAlertScheduler(): { stop: () => void } {
  let interval: NodeJS.Timeout | undefined;
  let running = false;
  const run = () => {
    if (!config.rail.enabled || running) return;
    running = true;
    runRailAlerts()
      .then((r) => { if (r.late || r.near) logInfo("Skrim Rail alerts sent", r); })
      .catch((err: unknown) => logError("Skrim Rail alert job failed", { message: err instanceof Error ? err.message : String(err) }))
      .finally(() => { running = false; });
  };
  const first = setTimeout(() => {
    run();
    interval = setInterval(run, config.rail.alertIntervalMs);
    interval.unref();
  }, Math.floor(Math.random() * 30_000));
  first.unref();
  return { stop: () => { clearTimeout(first); if (interval) clearInterval(interval); } };
}
