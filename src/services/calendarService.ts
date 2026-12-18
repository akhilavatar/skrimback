// -----------------------------------------------------------------------------
// src/services/calendarService.ts
//
// Social Calendar backend — birthdays/anniversaries/custom reminders. Real,
// server-persisted replacement for what was previously localStorage-only,
// one-device state (confirmed zero backend for this before this task).
// Reminder-FIRING itself is a separate concern (src/jobs/calendarReminderJob.ts)
// — this file only owns CRUD plus the "next occurrence" date math both that
// job and GET /calendar-events need (computeDaysUntilNext, exported and
// reused by both, never independently re-derived in two places).
//
// Conventions matched deliberately from src/services/notificationsService.ts
// and src/userProfileRegistry.ts: plain pool queries, a fetch->merge->write
// pattern for partial updates (updateEvent, mirroring updatePreferences),
// and the owner_user_id check folded directly into every UPDATE/DELETE
// WHERE clause (never a separate existence-then-403 check) so a mismatched
// or nonexistent id is reported identically as "not_found" — this repo's
// own established "don't leak existence of another user's row via a
// 403-vs-404 distinction" posture (see notificationsService.ts's markRead).
// -----------------------------------------------------------------------------

import { pool } from "../db/pool.js";
import { config } from "../config.js";

export type CalendarEventType = "birthday" | "anniversary" | "custom";

export interface CalendarEvent {
  id: string;
  ownerUserId: string;
  eventType: CalendarEventType;
  personName: string;
  linkedUserId: string | null;
  eventMonth: number;
  eventDay: number;
  note: string | null;
  remindDaysBefore: number;
  /** Improvements round 10 (CAL-I05): extra "days before" reminders (e.g. [7, 1]). */
  remindOffsets: number[];
  /** "HH:MM" in timeZone; null = the server's usual reminder hour. */
  remindTime: string | null;
  /** The owner's IANA time zone; null = the server's calendar zone. */
  timeZone: string | null;
  reminderMuted: boolean;
  pushEnabled: boolean;
  createdAt: string;
  updatedAt: string;
}

export interface LinkedProfile { userId: string; displayName: string | null; username: string | null; avatarUrl: string | null }

export interface AnnotatedCalendarEvent extends CalendarEvent {
  daysUntilNext: number;
  isToday: boolean;
  /** The linked SkrimChat account's real name/photo (so every phone shows it, not just the one that linked it). */
  linkedProfile?: LinkedProfile | null;
}

interface CalendarEventDbRow {
  id: string;
  owner_user_id: string;
  event_type: CalendarEventType;
  person_name: string;
  linked_user_id: string | null;
  event_month: number;
  event_day: number;
  note: string | null;
  remind_days_before: number;
  remind_offsets: number[] | null;
  remind_time: string | null;
  time_zone: string | null;
  reminder_muted: boolean;
  push_enabled: boolean;
  created_at: string;
  updated_at: string;
}

function mapEvent(row: CalendarEventDbRow): CalendarEvent {
  return {
    id: row.id,
    ownerUserId: row.owner_user_id,
    eventType: row.event_type,
    personName: row.person_name,
    linkedUserId: row.linked_user_id,
    eventMonth: row.event_month,
    eventDay: row.event_day,
    note: row.note,
    remindDaysBefore: row.remind_days_before,
    remindOffsets: Array.isArray(row.remind_offsets) ? row.remind_offsets : [],
    remindTime: row.remind_time ?? null,
    timeZone: row.time_zone ?? null,
    reminderMuted: row.reminder_muted,
    pushEnabled: row.push_enabled,
    createdAt: row.created_at,
    updatedAt: row.updated_at,
  };
}

// -----------------------------------------------------------------------------
// Day-of-year math — shared by the "eventDay valid for eventMonth" checks
// (create validation, and update's post-merge re-check) AND by
// computeDaysUntilNext below.
// -----------------------------------------------------------------------------

/** February allows up to 29 — a leap-day birthday is real, it just doesn't land on the 29th every year (see safeUtcDateForYear's clamp). */
export const MAX_DAY_BY_MONTH: Readonly<Record<number, number>> = {
  1: 31,
  2: 29,
  3: 31,
  4: 30,
  5: 31,
  6: 30,
  7: 31,
  8: 31,
  9: 30,
  10: 31,
  11: 30,
  12: 31,
};

export function isValidMonthDay(month: number, day: number): boolean {
  const max = MAX_DAY_BY_MONTH[month];
  return max !== undefined && Number.isInteger(day) && day >= 1 && day <= max;
}

const MS_PER_DAY = 86_400_000;

function isLeapYear(year: number): boolean {
  return (year % 4 === 0 && year % 100 !== 0) || year % 400 === 0;
}

/**
 * UTC midnight for the given date — every computation in this module works
 * entirely in UTC to avoid the exact host-timezone round-trip bug
 * worldPostsService.ts's combineEventDateTime already hit once for a
 * different date field (see that file's doc comment) — this repo has no
 * per-user timezone concept, so UTC-in/UTC-out is the only representation
 * that stays consistent regardless of which timezone this process happens
 * to be deployed in.
 */
function startOfUtcDay(date: Date): Date {
  return new Date(Date.UTC(date.getUTCFullYear(), date.getUTCMonth(), date.getUTCDate()));
}

/** Feb 29 in a non-leap target year clamps down to Feb 28 — the one place that clamp happens; both listEvents and the reminder job go through this function rather than each re-deriving it. */
function safeUtcDateForYear(year: number, month: number, day: number): Date {
  const clampedDay = month === 2 && day === 29 && !isLeapYear(year) ? 28 : day;
  return new Date(Date.UTC(year, month - 1, clampedDay));
}

/**
 * Days from `referenceDate` (only its UTC calendar date matters, not the
 * time-of-day) to the NEXT occurrence of `eventMonth`/`eventDay` — 0 if
 * it's today, wrapping to next year if this year's date already passed.
 * Exported so src/jobs/calendarReminderJob.ts uses the EXACT same math
 * GET /calendar-events's daysUntilNext/isToday annotation does, rather
 * than two independent (and possibly drifting) implementations of "when
 * is this next."
 */
/**
 * "Today" for the calendar = the calendar date in config.calendarTimezone
 * (India by default), returned as that date's UTC midnight so the UTC-only
 * math below keeps working. Before this, "today" flipped at 5:30 AM in India.
 */
export function calendarToday(now: Date = new Date()): Date {
  try {
    const parts = new Intl.DateTimeFormat("en-CA", { timeZone: config.calendarTimezone, year: "numeric", month: "2-digit", day: "2-digit" }).formatToParts(now);
    const get = (t: string) => Number(parts.find((p) => p.type === t)?.value);
    return new Date(Date.UTC(get("year"), get("month") - 1, get("day")));
  } catch {
    return startOfUtcDay(now);
  }
}

/** Local hour (0-23) right now in config.calendarTimezone. */
export function calendarLocalHour(now: Date = new Date()): number {
  try {
    const h = new Intl.DateTimeFormat("en-GB", { timeZone: config.calendarTimezone, hour: "2-digit", hourCycle: "h23" }).format(now);
    return Number.parseInt(h, 10);
  } catch {
    return now.getUTCHours();
  }
}

/** Improvements round 10 (CAL-I05): unique, sorted, 1..365, at most 5. */
export function cleanOffsets(offsets: number[]): number[] {
  return Array.from(new Set(offsets.filter((n) => Number.isInteger(n) && n > 0 && n <= 365))).sort((a, b) => b - a).slice(0, 5);
}

/** Is this a time zone the server knows? */
export function isValidTimeZone(tz: string): boolean {
  try { new Intl.DateTimeFormat("en-US", { timeZone: tz }); return true; } catch { return false; }
}

/** Today's date (UTC midnight of the local day) in a given zone. */
export function todayInZone(now: Date, timeZone: string | null): Date {
  if (!timeZone) return calendarToday(now);
  try {
    const parts = new Intl.DateTimeFormat("en-CA", { timeZone, year: "numeric", month: "2-digit", day: "2-digit" }).formatToParts(now);
    const get = (t: string) => Number(parts.find((p) => p.type === t)?.value);
    return new Date(Date.UTC(get("year"), get("month") - 1, get("day")));
  } catch {
    return calendarToday(now);
  }
}

/** Minutes past local midnight in a given zone (server calendar zone when null). */
export function minutesInZone(now: Date, timeZone: string | null): number {
  try {
    const parts = new Intl.DateTimeFormat("en-GB", { timeZone: timeZone || config.calendarTimezone, hour: "2-digit", minute: "2-digit", hourCycle: "h23" }).formatToParts(now);
    const get = (t: string) => Number(parts.find((p) => p.type === t)?.value);
    return get("hour") * 60 + get("minute");
  } catch {
    return now.getUTCHours() * 60 + now.getUTCMinutes();
  }
}

/** "HH:MM" to minutes; null when not a valid time. */
export function parseRemindTime(t: string | null | undefined): number | null {
  const m = /^([01]\d|2[0-3]):([0-5]\d)$/.exec(t || "");
  return m ? Number(m[1]) * 60 + Number(m[2]) : null;
}

export function computeDaysUntilNext(eventMonth: number, eventDay: number, referenceDate: Date = new Date()): number {
  const today = startOfUtcDay(referenceDate);
  const thisYear = safeUtcDateForYear(today.getUTCFullYear(), eventMonth, eventDay);
  const next = thisYear.getTime() >= today.getTime() ? thisYear : safeUtcDateForYear(today.getUTCFullYear() + 1, eventMonth, eventDay);
  return Math.round((next.getTime() - today.getTime()) / MS_PER_DAY);
}

/** Medium round 6 (CAL-B02): a linked person must be a real user who isn't blocked either way. */
export async function isLinkableUser(ownerUserId: string, linkedUserId: string): Promise<boolean> {
  if (linkedUserId === ownerUserId) return true;
  const r = await pool.query(
    `SELECT 1 FROM users u WHERE u.user_id = $1
       AND NOT EXISTS (SELECT 1 FROM blocked_users b
                        WHERE (b.blocker_id = $2 AND b.blocked_id = u.user_id) OR (b.blocker_id = u.user_id AND b.blocked_id = $2))`,
    [linkedUserId, ownerUserId],
  );
  return (r.rowCount ?? 0) > 0;
}

/** Medium round 6 (CAL-B02): a linked person's name and photo are only shown when neither side has blocked the other. */
async function linkedProfiles(userIds: string[], ownerUserId: string): Promise<Map<string, LinkedProfile>> {
  const map = new Map<string, LinkedProfile>();
  if (!userIds.length) return map;
  const r = await pool.query<{ user_id: string; username: string | null; display_name: string | null; avatar_url: string | null }>(
    `SELECT u.user_id, u.username, u.display_name, u.avatar_url FROM users u
      WHERE u.user_id = ANY($1)
        AND NOT EXISTS (SELECT 1 FROM blocked_users b
                         WHERE (b.blocker_id = $2 AND b.blocked_id = u.user_id) OR (b.blocker_id = u.user_id AND b.blocked_id = $2))`,
    [Array.from(new Set(userIds)), ownerUserId],
  );
  for (const row of r.rows) map.set(row.user_id, { userId: row.user_id, displayName: row.display_name, username: row.username, avatarUrl: row.avatar_url });
  return map;
}

function withLinkedProfile(event: AnnotatedCalendarEvent, profiles: Map<string, LinkedProfile>): AnnotatedCalendarEvent {
  if (!event.linkedUserId) return { ...event, linkedProfile: null };
  return { ...event, linkedProfile: profiles.get(event.linkedUserId) ?? null };
}

async function annotateOne(event: CalendarEvent): Promise<AnnotatedCalendarEvent> {
  const profiles = await linkedProfiles(event.linkedUserId ? [event.linkedUserId] : [], event.ownerUserId);
  return withLinkedProfile(annotate(event, calendarToday()), profiles);
}

function annotate(event: CalendarEvent, referenceDate: Date = new Date()): AnnotatedCalendarEvent {
  const daysUntilNext = computeDaysUntilNext(event.eventMonth, event.eventDay, referenceDate);
  return { ...event, daysUntilNext, isToday: daysUntilNext === 0 };
}

// -----------------------------------------------------------------------------
// Read — GET /calendar-events
// -----------------------------------------------------------------------------

/**
 * Returns EVERY one of the caller's events, soonest-occurring first — no
 * pagination (a personal calendar is naturally small, same "simple full
 * list" posture as GET /group-chats/:chatId/members) and no server-side
 * ?filter=upcoming|today|all query param — matches this repo's own
 * dominant "return everything, let the client group locally" convention
 * (GET /notifications, GET /worlds/:worldId/posts both work this way)
 * rather than inventing a new filter-param style for this one endpoint.
 */
export async function listEvents(ownerUserId: string): Promise<AnnotatedCalendarEvent[]> {
  const result = await pool.query<CalendarEventDbRow>(`SELECT * FROM calendar_events WHERE owner_user_id = $1`, [ownerUserId]);
  const now = calendarToday();
  const profiles = await linkedProfiles(result.rows.map((r) => r.linked_user_id).filter((x): x is string => !!x), ownerUserId);
  return result.rows
    .map((row) => withLinkedProfile(annotate(mapEvent(row), now), profiles))
    .sort((a, b) => a.daysUntilNext - b.daysUntilNext || a.personName.localeCompare(b.personName));
}

// -----------------------------------------------------------------------------
// Write — POST /calendar-events
// -----------------------------------------------------------------------------

export interface CreateCalendarEventInput {
  eventType: CalendarEventType;
  personName: string;
  linkedUserId?: string | null;
  eventMonth: number;
  eventDay: number;
  note?: string | null;
  remindDaysBefore: number;
  remindOffsets?: number[];
  remindTime?: string | null;
  timeZone?: string | null;
  pushEnabled: boolean;
}

export async function createEvent(ownerUserId: string, input: CreateCalendarEventInput): Promise<AnnotatedCalendarEvent> {
  const result = await pool.query<CalendarEventDbRow>(
    `INSERT INTO calendar_events
       (owner_user_id, event_type, person_name, linked_user_id, event_month, event_day, note, remind_days_before, push_enabled,
        remind_offsets, remind_time, time_zone)
     VALUES ($1, $2, $3, $4, $5, $6, $7, $8, $9, $10, $11, $12)
     RETURNING *`,
    [
      ownerUserId,
      input.eventType,
      input.personName,
      input.linkedUserId ?? null,
      input.eventMonth,
      input.eventDay,
      input.note ?? null,
      input.remindDaysBefore,
      input.pushEnabled,
      cleanOffsets(input.remindOffsets ?? []),
      input.remindTime ?? null,
      input.timeZone ?? null,
    ],
  );
  return annotateOne(mapEvent(result.rows[0]));
}

// -----------------------------------------------------------------------------
// Write — PATCH /calendar-events/:id (also covers the mute toggle — see
// calendarRegistry.ts's module doc comment for why a separate
// PATCH .../mute route wasn't built: reminderMuted is just another
// optional field on this same partial-update body).
// -----------------------------------------------------------------------------

export interface UpdateCalendarEventInput {
  eventType?: CalendarEventType;
  personName?: string;
  linkedUserId?: string | null;
  eventMonth?: number;
  eventDay?: number;
  note?: string | null;
  remindDaysBefore?: number;
  remindOffsets?: number[];
  remindTime?: string | null;
  timeZone?: string | null;
  reminderMuted?: boolean;
  pushEnabled?: boolean;
}

export type UpdateCalendarEventOutcome =
  | { outcome: "updated"; event: AnnotatedCalendarEvent }
  | { outcome: "not_found" }
  | { outcome: "invalid"; message: string };

/**
 * Fetch -> merge -> write, same shape as notificationsService.ts's
 * updatePreferences — but scoped by owner_user_id in BOTH the fetch and
 * the final UPDATE's WHERE clause, so a mismatched id is reported as
 * "not_found" identically to a genuinely nonexistent one (never a separate
 * 403 — this repo's own explicit "don't leak existence via 403 vs 404"
 * posture).
 *
 * eventMonth/eventDay validity is re-checked AFTER merging: a partial
 * update sending only `eventDay` must still be validated against whatever
 * `eventMonth` ends up being (either the caller's own new value or the
 * row's existing one) — createCalendarEventSchema's zod `.refine` can only
 * validate a combination it's actually given both halves of at once, so
 * this second check is not redundant with it.
 */
export async function updateEvent(
  ownerUserId: string,
  eventId: string,
  input: UpdateCalendarEventInput,
): Promise<UpdateCalendarEventOutcome> {
  const existingResult = await pool.query<CalendarEventDbRow>(`SELECT * FROM calendar_events WHERE id = $1 AND owner_user_id = $2`, [
    eventId,
    ownerUserId,
  ]);
  const existingRow = existingResult.rows[0];
  if (!existingRow) return { outcome: "not_found" };

  const existing = mapEvent(existingRow);
  const merged: CalendarEvent = { ...existing, ...input };

  if (!isValidMonthDay(merged.eventMonth, merged.eventDay)) {
    return { outcome: "invalid", message: "eventDay is not valid for the given eventMonth" };
  }

  const result = await pool.query<CalendarEventDbRow>(
    `UPDATE calendar_events SET
       event_type = $1, person_name = $2, linked_user_id = $3, event_month = $4, event_day = $5,
       note = $6, remind_days_before = $7, reminder_muted = $8, push_enabled = $9,
       remind_offsets = $12, remind_time = $13, time_zone = $14, updated_at = now()
     WHERE id = $10 AND owner_user_id = $11
     RETURNING *`,
    [
      merged.eventType,
      merged.personName,
      merged.linkedUserId,
      merged.eventMonth,
      merged.eventDay,
      merged.note,
      merged.remindDaysBefore,
      merged.reminderMuted,
      merged.pushEnabled,
      eventId,
      ownerUserId,
      cleanOffsets(merged.remindOffsets),
      merged.remindTime,
      merged.timeZone,
    ],
  );
  return { outcome: "updated", event: await annotateOne(mapEvent(result.rows[0])) };
}

// -----------------------------------------------------------------------------
// Write — DELETE /calendar-events/:id
// -----------------------------------------------------------------------------

export type DeleteCalendarEventOutcome = { outcome: "deleted" } | { outcome: "not_found" };

export async function deleteEvent(ownerUserId: string, eventId: string): Promise<DeleteCalendarEventOutcome> {
  const result = await pool.query(`DELETE FROM calendar_events WHERE id = $1 AND owner_user_id = $2`, [eventId, ownerUserId]);
  return (result.rowCount ?? 0) > 0 ? { outcome: "deleted" } : { outcome: "not_found" };
}

// -----------------------------------------------------------------------------
// Improvements round 10 (CAL-I07): birthdays of people you chat with.
// Only people who turned on "Show my birthday" are ever listed, only the day
// and month go out (never the year), adults only, and never across a block.
// -----------------------------------------------------------------------------

export async function getBirthdaySharing(userId: string): Promise<{ showBirthday: boolean; hasDateOfBirth: boolean }> {
  const r = await pool.query<{ show_birthday: boolean; has_dob: boolean }>(
    `SELECT show_birthday, date_of_birth IS NOT NULL AS has_dob FROM users WHERE user_id = $1`,
    [userId],
  );
  const row = r.rows[0];
  return { showBirthday: !!row?.show_birthday, hasDateOfBirth: !!row?.has_dob };
}

export async function setBirthdaySharing(userId: string, on: boolean): Promise<{ showBirthday: boolean; hasDateOfBirth: boolean }> {
  await pool.query(`UPDATE users SET show_birthday = $2 WHERE user_id = $1`, [userId, on]);
  return getBirthdaySharing(userId);
}

export interface BirthdaySuggestion extends LinkedProfile { month: number; day: number }

export async function birthdaySuggestions(ownerUserId: string): Promise<BirthdaySuggestion[]> {
  const r = await pool.query<{ user_id: string; username: string | null; display_name: string | null; avatar_url: string | null; m: number; d: number }>(
    `SELECT DISTINCT u.user_id, u.username, u.display_name, u.avatar_url,
            EXTRACT(MONTH FROM u.date_of_birth)::int AS m, EXTRACT(DAY FROM u.date_of_birth)::int AS d
       FROM conversation_members a
       JOIN conversations c ON c.conversation_id = a.conversation_id AND c.is_group = false
       JOIN conversation_members b ON b.conversation_id = a.conversation_id AND b.user_id <> a.user_id
       JOIN users u ON u.user_id = b.user_id
      WHERE a.user_id = $1
        AND u.show_birthday = true
        AND u.date_of_birth IS NOT NULL
        AND EXTRACT(YEAR FROM age(current_date, u.date_of_birth))::int >= 18
        AND NOT EXISTS (SELECT 1 FROM blocked_users bl
                         WHERE (bl.blocker_id = $1 AND bl.blocked_id = u.user_id) OR (bl.blocker_id = u.user_id AND bl.blocked_id = $1))
        AND NOT EXISTS (SELECT 1 FROM calendar_events e
                         WHERE e.owner_user_id = $1 AND e.linked_user_id = u.user_id AND e.event_type = 'birthday')
      LIMIT 200`,
    [ownerUserId],
  );
  return r.rows
    .map((row) => ({ userId: row.user_id, username: row.username, displayName: row.display_name, avatarUrl: row.avatar_url, month: row.m, day: row.d }))
    .sort((a, b) => computeDaysUntilNext(a.month, a.day, calendarToday()) - computeDaysUntilNext(b.month, b.day, calendarToday()));
}
