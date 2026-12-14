/* eslint-disable camelcase */

/**
 * Data Retention / Auto-Delete settings — real backend for a screen that
 * previously only wrote to `localStorage` (main-app's
 * `src/lib/dataRetention.ts`: `loadRetentionSettings`/
 * `saveRetentionSettings`/`runRetentionSweep` are 100% local, no
 * `apiClient` call anywhere in that file — confirmed by reading it before
 * writing this migration, unlike Keyword Filters/Hidden Words, which DO
 * already attempt a real backend call first). There is therefore no live
 * wire contract this migration could contradict; the design below is a
 * clean, real design informed by that file, not a verified-against-a-
 * real-call fact — same "best-effort mirror, no existing contract to
 * match" posture this repo already applies to e.g. Worlds' posts
 * (Phase 15) or Coin Wallet's earn/spend routes.
 *
 * `content_type` uses the SAME seven, self-explanatory category strings
 * this task's own spec asked for ('pulse_posts', 'vibe_posts',
 * 'saved_items', 'reshares', 'tags_mentions', 'connect_messages',
 * 'game_coins') rather than main-app's own internal short ids ('pulse',
 * 'vibe', 'saved', 'reshare', 'tags', 'connectMessages', 'gameCoins',
 * `RETENTION_CATEGORIES` in dataRetention.ts) — since there is no live
 * wire contract to match here (see above), the more descriptive strings
 * are kept for this server's own REST surface; a future main-app wiring
 * pass would map between the two id sets client-side. Documented here so
 * that mapping isn't lost.
 *
 * `retention_days` — CORRECTED from this task's own illustrative
 * "7/28/56/84/168/365" list to the REAL, confirmed set main-app's
 * `dataRetention.ts` actually offers: `RETENTION_DURATIONS = [1, 7, 14,
 * 28, 56, 84, 182, 365]`. Two real differences, both intentional
 * corrections, not typos carried forward: (1) 1-day and 14-day options
 * exist in the real UI and were missing from the task's list; (2) the
 * "6 months" option is real, CALENDAR-based 182 days (`isExpired`'s own
 * `setMonth(getMonth() - 6)` logic — correctly rolls over month lengths/
 * leap years), not a flat 168-day (24-week) window, which doesn't
 * correspond to any real duration label main-app shows. Matches this
 * repo's own established precedent of using a confirmed real value over
 * an illustrative spec value when the two conflict and a real source is
 * available to check (e.g. Coin Wallet's pack catalog, Phase 15's
 * eventTime timezone fix).
 *
 * No FK to `users` — same convention as every other user-keyed table in
 * this repo. Composite PK (user_id, content_type) — one retention window
 * per user per category, `INSERT ... ON CONFLICT (user_id, content_type)
 * DO UPDATE` upsert (same idempotent-settings-write convention as
 * `notification_preferences`). A user with no row for a given content_type
 * is treated as the 365-day ("1 year") default at the application layer
 * (dataRetentionSettingsService.ts) — matches `RETENTION_CATEGORIES`'
 * own default and `DEFAULT_RETENTION_SETTINGS` in dataRetention.ts (every
 * category defaults to 365) — not persisted as an explicit row until the
 * caller actually changes it, same "no row means the default" posture
 * this repo already uses for `notification_preferences`/orbit safety mode.
 *
 * @param {import('node-pg-migrate').MigrationBuilder} pgm
 */
exports.up = (pgm) => {
  pgm.createTable("data_retention_settings", {
    user_id: { type: "text", notNull: true },
    content_type: { type: "text", notNull: true },
    retention_days: { type: "integer", notNull: true },
    updated_at: { type: "timestamptz", notNull: true, default: pgm.func("now()") },
  });
  pgm.addConstraint("data_retention_settings", "data_retention_settings_pkey", { primaryKey: ["user_id", "content_type"] });
  pgm.addConstraint("data_retention_settings", "data_retention_settings_content_type_check", {
    check:
      "content_type IN ('pulse_posts', 'vibe_posts', 'saved_items', 'reshares', 'tags_mentions', 'connect_messages', 'game_coins')",
  });
  pgm.addConstraint("data_retention_settings", "data_retention_settings_retention_days_check", {
    check: "retention_days IN (1, 7, 14, 28, 56, 84, 182, 365)",
  });

  // The daily sweep job (src/jobs/dataRetentionJob.ts) scans every row in
  // this table once per content_type per run — a small, rarely-large
  // table (at most 7 rows per user), so this index mainly serves the
  // per-user GET/PATCH routes, not the job's own bulk scan.
  pgm.createIndex("data_retention_settings", "user_id");
};

exports.down = (pgm) => {
  pgm.dropTable("data_retention_settings");
};
