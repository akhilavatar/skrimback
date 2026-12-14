/* eslint-disable camelcase */

/**
 * Social Calendar backend — birthdays/anniversaries/custom reminders.
 *
 * Root cause: every calendar event and every reminder setting lives only in
 * localStorage on whichever one device created it — confirmed zero backend
 * before this task. This migration is the real, server-persisted store both
 * the REST layer (src/calendarRegistry.ts) and the reminder-firing job
 * (src/jobs/calendarReminderJob.ts) read/write.
 *
 * `id` is a server-generated uuid (`gen_random_uuid()`), same convention as
 * `content_comments.id` — a calendar event has no natural client-chosen
 * identity worth preserving, same reasoning `world_posts`/`content_comments`
 * already apply to their own ids.
 *
 * `person_name` is plain free text, NOT a foreign key to `users` — a
 * reminder can be for someone who isn't on SkrimChat at all (a parent, a
 * childhood friend), so this column can never assume a resolvable account.
 *
 * `linked_user_id` — set only when the reminder IS tied to a real platform
 * user (enabling a future "Spark Wish" send-to-chat action) — deliberately
 * has NO foreign key to `users`, matching this repo's own established
 * precedent for every other user-keyed column added since the `users` table
 * started existing (see `follows`' own migration doc comment,
 * 1734000000000_user-profiles-follows.cjs): a hard FK here would require
 * the LINKED person to have already saved a profile via `PATCH /users/me`
 * before this reminder could even be created, which would incorrectly block
 * linking someone who simply hasn't touched their profile yet. Plain `text`,
 * no existence check — same trust model `conversation_members.user_id`
 * already uses.
 *
 * `event_month`/`event_day` are stored separately (not a single date column)
 * because a birthday/anniversary has no real YEAR component that matters for
 * recurrence — the "next occurrence" is always computed fresh from just
 * month+day (see calendarService.ts's computeDaysUntilNext) against
 * whatever the current year happens to be, the same reason `world_events`
 * stores a real timestamptz instead (an event has a real, one-time year;
 * a birthday recurs every year by construction).
 *
 * `remind_days_before` has no CHECK upper bound tighter than a sane cap
 * (365) — matches this repo's general "bound but generous" convention for
 * a reminder-lead-time field (c.f. `expiresInSecondsSchema`'s 86,400s cap
 * for a completely different reminder-adjacent field) rather than picking
 * an arbitrary tight range that would reject a legitimate "remind me a
 * month before" (30) or even "a year before" (364) setting.
 *
 * Index on `owner_user_id` — the sole predicate GET /calendar-events'
 * `listEvents` filters on. A second, partial index on `reminder_muted`
 * speeds src/jobs/calendarReminderJob.ts's daily full-table scan (`WHERE
 * reminder_muted = false AND push_enabled = true`) without needing a
 * composite index tailored to every possible remind_days_before value —
 * the per-row date math still happens in application code (see that job's
 * own doc comment for why: it reuses computeDaysUntilNext rather than
 * re-deriving "next occurrence" in SQL).
 *
 * @param {import('node-pg-migrate').MigrationBuilder} pgm
 */
exports.up = (pgm) => {
  pgm.createTable("calendar_events", {
    id: { type: "uuid", primaryKey: true, default: pgm.func("gen_random_uuid()") },
    owner_user_id: { type: "text", notNull: true },
    event_type: { type: "text", notNull: true },
    person_name: { type: "text", notNull: true },
    linked_user_id: { type: "text" },
    event_month: { type: "smallint", notNull: true },
    event_day: { type: "smallint", notNull: true },
    note: { type: "text" },
    remind_days_before: { type: "integer", notNull: true, default: 3 },
    reminder_muted: { type: "boolean", notNull: true, default: false },
    push_enabled: { type: "boolean", notNull: true, default: true },
    created_at: { type: "timestamptz", notNull: true, default: pgm.func("now()") },
    updated_at: { type: "timestamptz", notNull: true, default: pgm.func("now()") },
  });

  pgm.addConstraint("calendar_events", "calendar_events_event_type_check", {
    check: "event_type IN ('birthday', 'anniversary', 'custom')",
  });
  pgm.addConstraint("calendar_events", "calendar_events_event_month_check", {
    check: "event_month BETWEEN 1 AND 12",
  });
  pgm.addConstraint("calendar_events", "calendar_events_event_day_check", {
    check: "event_day BETWEEN 1 AND 31",
  });
  pgm.addConstraint("calendar_events", "calendar_events_remind_days_before_check", {
    check: "remind_days_before BETWEEN 0 AND 365",
  });

  pgm.createIndex("calendar_events", "owner_user_id");
  pgm.createIndex("calendar_events", ["reminder_muted", "push_enabled"], {
    name: "calendar_events_active_reminders_idx",
  });
};

exports.down = (pgm) => {
  pgm.dropTable("calendar_events");
};
