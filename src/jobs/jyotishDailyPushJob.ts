// -----------------------------------------------------------------------------
// src/jobs/jyotishDailyPushJob.ts — Jyotish Mitra round 9.
//
// Once an hour: for everyone who turned the daily horoscope on, once their
// local hour reaches their chosen hour, send one notification with their
// day score. The UPDATE … WHERE last_sent_date is not today claims the day
// first, so only one server sends it and a restart never sends it twice.
// The push text has no birth details: just the score and a word for the day.
// -----------------------------------------------------------------------------
import { pool } from "../db/pool.js";
import { config } from "../config.js";
import { logError, logInfo } from "../logger.js";
import { createNotification } from "../services/notificationsService.js";
import { dayScore } from "../services/jyotish/horoscope.js";
import { chartForProfile, getProfile } from "../services/jyotish/profileService.js";
import { canUse } from "../services/jyotish/passService.js";

interface DueRow {
  user_id: string;
  profile_id: string;
  push_hour: number;
  time_zone: string;
}

function localParts(now: Date, zone: string): { date: string; hour: number } {
  const parts = new Intl.DateTimeFormat("en-CA", { timeZone: zone, year: "numeric", month: "2-digit", day: "2-digit", hour: "2-digit", hourCycle: "h23" }).formatToParts(now);
  const get = (t: string) => parts.find((p) => p.type === t)?.value ?? "";
  return { date: `${get("year")}-${get("month")}-${get("day")}`, hour: Number(get("hour")) };
}

export async function runJyotishDailyPush(now: Date = new Date()): Promise<{ checked: number; sent: number }> {
  const due = await pool.query<DueRow>(
    `SELECT user_id, profile_id, push_hour, time_zone FROM jyotish_settings WHERE daily_push = true AND profile_id IS NOT NULL`,
  );
  let sent = 0;
  for (const row of due.rows) {
    try {
      const local = localParts(now, row.time_zone);
      if (local.hour < row.push_hour) continue;
      // Round 19: the personal daily push is part of the personal horoscope.
      if (!(await canUse(row.user_id, "personal_horoscope"))) continue;
      const claim = await pool.query(
        `UPDATE jyotish_settings SET last_sent_date = $2 WHERE user_id = $1 AND (last_sent_date IS NULL OR last_sent_date < $2) RETURNING user_id`,
        [row.user_id, local.date],
      );
      if (claim.rowCount === 0) continue;
      const profile = await getProfile(row.user_id, row.profile_id);
      if (!profile) continue;
      const chart = chartForProfile(profile, config.jyotish.defaultNodeType);
      if (!chart) continue;
      const s = dayScore(chart, local.date, { latitude: Math.round(profile.latitude * 100) / 100, longitude: Math.round(profile.longitude * 100) / 100, timeZone: row.time_zone }, config.jyotish.defaultNodeType);
      if (!s) continue;
      await createNotification({
        recipientUserId: row.user_id,
        actorUserId: null,
        type: "jyotish_daily",
        contentType: "jyotish_day",
        contentId: null,
        metadata: { date: local.date, score: s.score, label: s.label, profileId: profile.id },
      });
      sent++;
    } catch (err) {
      logError("Jyotish daily push failed for one user", { message: err instanceof Error ? err.message : String(err) });
    }
  }
  if (sent > 0) logInfo("Jyotish daily push sent", { sent });
  return { checked: due.rows.length, sent };
}

export function startJyotishDailyPushScheduler(): { stop: () => void } {
  let interval: NodeJS.Timeout | undefined;
  const first = setTimeout(() => {
    runJyotishDailyPush().catch((err: unknown) => logError("Jyotish daily push job failed", { message: err instanceof Error ? err.message : String(err) }));
    interval = setInterval(() => {
      runJyotishDailyPush().catch((err: unknown) => logError("Jyotish daily push job failed", { message: err instanceof Error ? err.message : String(err) }));
    }, config.jyotish.dailyPushIntervalMs);
    interval.unref();
  }, Math.floor(Math.random() * 60_000));
  first.unref();
  return { stop: () => { clearTimeout(first); if (interval) clearInterval(interval); } };
}
