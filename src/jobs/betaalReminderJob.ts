// -----------------------------------------------------------------------------
// src/jobs/betaalReminderJob.ts — Vikram aur Betaal round 10.
//
// Once an hour: for everyone who turned the nightly reminder on in the game,
// once the India hour reaches their chosen hour, and only if they haven't
// answered tonight's riddle, send one "Betaal is waiting" notification. The
// UPDATE … WHERE last_sent_date is not today claims the night first, so only
// one server sends it and a restart never sends it twice. Opt-in only.
// -----------------------------------------------------------------------------
import { pool } from "../db/pool.js";
import { config } from "../config.js";
import { logError, logInfo } from "../logger.js";
import { createNotification } from "../services/notificationsService.js";
import { istDay } from "../services/betaalService.js";

/** The hour (0-23) in India at a moment. */
export function istHour(nowMs: number): number {
  return new Date(nowMs + 5.5 * 3_600_000).getUTCHours();
}

export async function runBetaalReminders(nowMs = Date.now()): Promise<{ checked: number; sent: number }> {
  const day = istDay(nowMs), hour = istHour(nowMs);
  const due = await pool.query<{ user_id: string }>(
    `SELECT r.user_id FROM betaal_reminders r
      WHERE r.enabled = true AND r.hour <= $2 AND (r.last_sent_date IS NULL OR r.last_sent_date < $1)
        AND NOT EXISTS (SELECT 1 FROM betaal_daily_answers a WHERE a.user_id = r.user_id AND a.day = $1)`,
    [day, hour]);
  let sent = 0;
  for (const row of due.rows) {
    try {
      const claim = await pool.query(
        `UPDATE betaal_reminders SET last_sent_date = $2 WHERE user_id = $1 AND (last_sent_date IS NULL OR last_sent_date < $2) RETURNING user_id`,
        [row.user_id, day]);
      if (claim.rowCount === 0) continue;
      await createNotification({ recipientUserId: row.user_id, actorUserId: null, type: "betaal_waiting", contentType: "betaal_day", contentId: null, metadata: { day } });
      sent++;
    } catch (err) {
      logError("Betaal reminder failed for one user", { message: err instanceof Error ? err.message : String(err) });
    }
  }
  if (sent > 0) logInfo("Betaal reminders sent", { sent });
  return { checked: due.rows.length, sent };
}

export function startBetaalReminderScheduler(): { stop: () => void } {
  let interval: NodeJS.Timeout | undefined;
  const run = () => runBetaalReminders().catch((err: unknown) => logError("Betaal reminder job failed", { message: err instanceof Error ? err.message : String(err) }));
  const first = setTimeout(() => {
    void run();
    interval = setInterval(() => { void run(); }, config.jyotish.dailyPushIntervalMs);
    interval.unref();
  }, Math.floor(Math.random() * 60_000));
  first.unref();
  return { stop: () => { clearTimeout(first); if (interval) clearInterval(interval); } };
}
