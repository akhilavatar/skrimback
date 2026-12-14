// -----------------------------------------------------------------------------
// Blaze Run reminders — hourly. Anyone with a Blaze Run (1+ days) who
// hasn't opened SkrimChat today gets one reminder at their chosen time
// (notification_preferences.blaze_reminder_time, India time by default),
// at most once a day. Turned off with "Blaze Run reminders".
// -----------------------------------------------------------------------------
import { pool } from "../db/pool.js";
import { redis } from "../redis/client.js";
import { config } from "../config.js";
import { createNotification } from "../services/notificationsService.js";
import { calendarLocalHour } from "../services/calendarService.js";
import { logError, logInfo } from "../logger.js";

/** India date — matches how Blaze Run streak days are counted (userStatsService.ts). */
function utcDate(d: Date): string {
  return new Intl.DateTimeFormat("en-CA", { timeZone: "Asia/Kolkata", year: "numeric", month: "2-digit", day: "2-digit" }).format(d);
}

export async function runBlazeReminderCheck(now: Date = new Date()): Promise<number> {
  const hour = calendarLocalHour(now);
  const today = utcDate(now);
  // Streak days are counted in UTC dates (userStatsService.recordDailyActivity).
  const r = await pool.query<{ user_id: string; blaze_run_days: number }>(
    `SELECT s.user_id, s.blaze_run_days
       FROM user_stats s
       LEFT JOIN notification_preferences p ON p.user_id = s.user_id
      WHERE s.blaze_run_days >= 1
        AND s.blaze_run_last_active_date < $1::date
        AND s.blaze_run_last_active_date >= ($1::date - 1)
        AND COALESCE(p.blaze_reminders_enabled, true) = true
        AND split_part(COALESCE(p.blaze_reminder_time, '21:00'), ':', 1)::int = $2`,
    [today, hour],
  );
  let sent = 0;
  for (const row of r.rows) {
    try {
      const fresh = await redis.set(`blaze-reminder:${row.user_id}:${today}`, "1", "EX", 36 * 3600, "NX");
      if (fresh !== "OK") continue;
      const n = await createNotification({
        recipientUserId: row.user_id,
        actorUserId: null,
        type: "blaze_reminder",
        metadata: { blazeRunDays: row.blaze_run_days },
      });
      if (n) sent++;
    } catch (err) {
      logError("Failed to send Blaze reminder", { userId: row.user_id, message: err instanceof Error ? err.message : String(err) });
    }
  }
  if (sent) logInfo("Blaze reminders sent", { sent });
  return sent;
}

export function startBlazeReminderScheduler(): { stop: () => void } {
  const run = () => { runBlazeReminderCheck().catch((err: unknown) => logError("Blaze reminder job failed", { message: err instanceof Error ? err.message : String(err) })); };
  // Line up with the top of the hour (+1 min), then hourly.
  const msToNextHour = 3_600_000 - (Date.now() % 3_600_000) + 60_000;
  let interval: NodeJS.Timeout | undefined;
  const first = setTimeout(() => { run(); interval = setInterval(run, 3_600_000); interval.unref(); }, msToNextHour);
  first.unref();
  void config;
  return { stop: () => { clearTimeout(first); if (interval) clearInterval(interval); } };
}
