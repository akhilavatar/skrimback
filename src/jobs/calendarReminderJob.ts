// -----------------------------------------------------------------------------
// src/jobs/calendarReminderJob.ts
//
// Social Calendar reminder-firing job. Fires a real `calendar_reminder`
// notification through the EXISTING Phase 6 createNotification pipeline
// (src/services/notificationsService.ts) — no second, parallel notification
// mechanism was built for this. See that file's doc comment for what
// createNotification already does on top of the plain row insert (live WS
// push to a connected recipient, preference gating).
//
// Design: `runDailyReminderCheck` is a pure, directly callable, fully
// testable function — deliberately separate from HOW/WHEN it gets
// triggered (`startCalendarReminderScheduler`, below). This repo has no
// existing cron/scheduled-job infrastructure to match (confirmed by grep
// before writing this — the closest precedent, server.ts's
// heartbeatInterval, is a connection-liveness ping every ~30s, not a daily
// batch job). For now this runs via a simple in-process setInterval,
// started from server.ts's startup. If this service ever moves to a real
// scheduled Lambda/EventBridge trigger in production, that trigger only
// needs to call runDailyReminderCheck() directly — nothing about ITS logic
// needs to change; only startCalendarReminderScheduler (the trigger
// mechanism) would be replaced/removed.
// -----------------------------------------------------------------------------

import { pool } from "../db/pool.js";
import { computeDaysUntilNext, calendarToday, todayInZone, minutesInZone, parseRemindTime, type CalendarEventType } from "../services/calendarService.js";
import { createNotification } from "../services/notificationsService.js";
import { logInfo, logError } from "../logger.js";
import { config } from "../config.js";

interface ReminderCandidateRow {
  id: string;
  owner_user_id: string;
  event_type: CalendarEventType;
  person_name: string;
  note: string | null;
  event_month: number;
  event_day: number;
  remind_days_before: number;
  remind_offsets: number[] | null;
  remind_time: string | null;
  time_zone: string | null;
}

export interface DailyReminderCheckResult {
  checked: number;
  remindersFired: number;
}

/**
 * Sends the reminders that are due today (calendar time zone, India by
 * default) and haven't been sent yet:
 *  - "before": daysUntilNext === remind_days_before (when that's > 0)
 *  - "day": on the day itself (daysUntilNext === 0)
 * Muted events get nothing. push_enabled = false means in-app only (no
 * phone alert). Runs hourly; nothing goes out before
 * config.calendarReminderHour local time. Each reminder is recorded in
 * calendar_reminders_sent first (event, occurrence date, kind) — only the
 * run that wins that insert sends it, so restarts, deploys and several
 * servers never send it twice.
 */
// Improvements round 10 (CAL-I05): each event can have extra "days before"
// reminders (remind_offsets), its own time (remind_time) and the owner's time
// zone. A reminder goes out once the owner's local time reaches that time
// (the usual hour when none is set), on the owner's local day.
export async function runDailyReminderCheck(now: Date = new Date(), opts: { ignoreHour?: boolean } = {}): Promise<DailyReminderCheckResult> {
  // No early exit on the server's own hour any more: an owner in another
  // zone may already be past their reminder time. The per-event check decides.
  const today = calendarToday(now);
  const result = await pool.query<ReminderCandidateRow & { push_enabled: boolean }>(
    // Low round 7/8 (CAL-B09): only rows whose day is today, or whose
    // "N days before" lands today, come back from the database. Feb 29
    // birthdays always come back so the JS check below can handle non-leap
    // years the same way the rest of the calendar does.
    // Rows whose day, or one of whose reminder days, falls within a day of
    // the server's today (owners in other zones can be a day either side).
    `SELECT id, owner_user_id, event_type, person_name, note, event_month, event_day, remind_days_before, push_enabled,
            remind_offsets, remind_time, time_zone
       FROM calendar_events
      WHERE reminder_muted = false
        AND (
              EXISTS (
                SELECT 1
                  FROM unnest(remind_offsets || remind_days_before || 0) AS o(n),
                       unnest(ARRAY[$1::date - 1, $1::date, $1::date + 1]) AS t(day)
                 WHERE event_month = EXTRACT(MONTH FROM (t.day + o.n))::int
                   AND event_day = EXTRACT(DAY FROM (t.day + o.n))::int
              )
           OR (event_month = 2 AND event_day = 29)
        )`,
    [today.toISOString().slice(0, 10)],
  );

  let remindersFired = 0;
  let checked = 0;
  for (const row of result.rows) {
    const ownerToday = todayInZone(now, row.time_zone);
    const startAt = parseRemindTime(row.remind_time) ?? config.calendarReminderHour * 60;
    if (!opts.ignoreHour && minutesInZone(now, row.time_zone) < startAt) continue;
    checked += 1;
    const daysUntilNext = computeDaysUntilNext(row.event_month, row.event_day, ownerToday);
    const offsets = Array.isArray(row.remind_offsets) ? row.remind_offsets : [];
    // "before" keeps its old name for the main reminder, so nothing already
    // sent goes out twice; extra reminders are "before-<days>".
    const kind = daysUntilNext === 0 ? "day"
      : daysUntilNext === row.remind_days_before ? "before"
      : offsets.includes(daysUntilNext) ? `before-${daysUntilNext}`
      : null;
    if (!kind) continue;
    const occurrence = new Date(ownerToday.getTime() + daysUntilNext * 86_400_000).toISOString().slice(0, 10);
    try {
      const claim = await pool.query(
        `INSERT INTO calendar_reminders_sent (event_id, occurrence_date, kind) VALUES ($1, $2, $3) ON CONFLICT DO NOTHING`,
        [row.id, occurrence, kind],
      );
      if ((claim.rowCount ?? 0) === 0) continue; // already sent
      await createNotification({
        recipientUserId: row.owner_user_id,
        actorUserId: null,
        type: "calendar_reminder",
        contentType: "calendar_event",
        contentId: row.id,
        skipWebPush: !row.push_enabled,
        metadata: {
          personName: row.person_name,
          eventType: row.event_type,
          note: row.note,
          eventMonth: row.event_month,
          eventDay: row.event_day,
          remindDaysBefore: row.remind_days_before,
          daysUntil: daysUntilNext,
          kind,
        },
      });
      remindersFired += 1;
    } catch (err: unknown) {
      // Medium round 6 (CAL-B03): if sending failed, give the claim back so
      // the next hourly run tries again instead of losing the reminder.
      await pool
        .query(`DELETE FROM calendar_reminders_sent WHERE event_id = $1 AND occurrence_date = $2 AND kind = $3`, [row.id, occurrence, kind])
        .catch(() => {});
      logError("Failed to fire calendar reminder notification", {
        calendarEventId: row.id,
        ownerUserId: row.owner_user_id,
        message: err instanceof Error ? err.message : String(err),
      });
    }
  }

  logInfo("Calendar reminder check complete", { checked, remindersFired });
  return { checked, remindersFired };
}

// -----------------------------------------------------------------------------
// Scheduling — a simple in-process daily interval with a randomized initial
// jitter, so multiple instances deployed/restarted around the same moment
// don't all hit Postgres at the exact same instant every subsequent day
// too. server.ts's own closest precedent, heartbeatInterval, has no jitter
// because a connection-liveness ping firing in lockstep across instances
// has no real cost — a full-table scan + notification fan-out does.
// -----------------------------------------------------------------------------

export interface CalendarReminderScheduler {
  stop: () => void;
}

/**
 * Both the base interval and the jitter window are env-tunable
 * (config.calendarReminderJobIntervalMs / calendarReminderJobJitterMs —
 * see config.ts) rather than hardcoded, matching this repo's own "zero
 * hardcoded values" rule applied everywhere else. Defaults: 24h interval,
 * a random 0-15min initial delay.
 */
export function startCalendarReminderScheduler(): CalendarReminderScheduler {
  const jitterMs = Math.floor(Math.random() * Math.max(config.calendarReminderJobJitterMs, 1));

  let dailyInterval: NodeJS.Timeout | undefined;

  const initialTimer = setTimeout(() => {
    runDailyReminderCheck().catch((err: unknown) => {
      logError("Calendar reminder job failed (initial run)", { message: err instanceof Error ? err.message : String(err) });
    });

    dailyInterval = setInterval(() => {
      runDailyReminderCheck().catch((err: unknown) => {
        logError("Calendar reminder job failed", { message: err instanceof Error ? err.message : String(err) });
      });
    }, config.calendarReminderJobIntervalMs);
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
