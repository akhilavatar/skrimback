// -----------------------------------------------------------------------------
// src/services/dataRetentionSettingsService.ts
//
// Real data logic behind src/dataRetentionRegistry.ts's GET/PATCH
// /data-retention-settings routes (migration
// 1735200000000_data-retention-settings.cjs: data_retention_settings). See
// that migration's doc comment for the schema design rationale, including
// the confirmed correction to the real retention_days set (main-app's
// dataRetention.ts: [1, 7, 14, 28, 56, 84, 182, 365], not the illustrative
// [7, 28, 56, 84, 168, 365]) and why content_type keeps this task's own
// descriptive category strings rather than main-app's internal short ids.
//
// `DATA_RETENTION_CONTENT_TYPES`/`RETENTION_DURATION_DAYS` here are the
// single source of truth other modules import from (dataRetentionSchemas.ts
// for request validation, dataRetentionJob.ts for the daily sweep) — never
// redefined independently, so the DB CHECK constraints, the zod schema, and
// the job can't drift apart on what's valid.
// -----------------------------------------------------------------------------

import { pool } from "../db/pool.js";

export const DATA_RETENTION_CONTENT_TYPES = [
  "pulse_posts",
  "vibe_posts",
  "saved_items",
  "reshares",
  "tags_mentions",
  "connect_messages",
  "game_coins",
] as const;
export type DataRetentionContentType = (typeof DATA_RETENTION_CONTENT_TYPES)[number];

/** Real, confirmed set from main-app's dataRetention.ts — see the migration's doc comment for the correction this makes from this task's own illustrative list. */
/**
 * `0` means "keep forever": nothing in that category is ever deleted.
 * Added in fix round 1 (SET-B19) after the owner decided on Dec 11 that
 * content is kept forever until the user picks a shorter time.
 */
export const KEEP_FOREVER = 0;
export const RETENTION_DURATION_DAYS = [KEEP_FOREVER, 1, 7, 14, 28, 56, 84, 182, 365] as const;
export type RetentionDurationDays = (typeof RETENTION_DURATION_DAYS)[number];

/** No row for a (user, contentType) pair means "never explicitly configured", which is treated as keep forever (SET-B19; it used to be 365 days, which quietly deleted a year-old post nobody chose to delete). */
export const DEFAULT_RETENTION_DAYS: RetentionDurationDays = KEEP_FOREVER;

export interface DataRetentionSettingView {
  contentType: DataRetentionContentType;
  retentionDays: RetentionDurationDays;
  /** True when this reflects the default (no row exists yet), false when the caller has explicitly set this category. */
  isDefault: boolean;
}

interface DataRetentionSettingDbRow {
  content_type: DataRetentionContentType;
  retention_days: RetentionDurationDays;
}

/**
 * Returns all SEVEN categories, in `DATA_RETENTION_CONTENT_TYPES` order,
 * always — never a partial list. A category with no explicit row reports
 * the default (0, keep forever) with `isDefault: true`, so the client can distinguish
 * "you haven't touched this" from "you explicitly picked keep forever."
 */
export async function getRetentionSettings(userId: string): Promise<DataRetentionSettingView[]> {
  const result = await pool.query<DataRetentionSettingDbRow>(
    `SELECT content_type, retention_days FROM data_retention_settings WHERE user_id = $1`,
    [userId],
  );
  const byContentType = new Map(result.rows.map((row) => [row.content_type, row.retention_days]));

  return DATA_RETENTION_CONTENT_TYPES.map((contentType) => {
    const explicit = byContentType.get(contentType);
    return explicit !== undefined
      ? { contentType, retentionDays: explicit, isDefault: false }
      : { contentType, retentionDays: DEFAULT_RETENTION_DAYS, isDefault: true };
  });
}

/** Upsert — same `INSERT ... ON CONFLICT DO UPDATE` idempotent-settings-write convention as notification_preferences/privacyService.ts's setIsPrivate. */
export async function updateRetentionSetting(
  userId: string,
  contentType: DataRetentionContentType,
  retentionDays: RetentionDurationDays,
): Promise<void> {
  await pool.query(
    `INSERT INTO data_retention_settings (user_id, content_type, retention_days)
     VALUES ($1, $2, $3)
     ON CONFLICT (user_id, content_type) DO UPDATE SET retention_days = $3, updated_at = now()`,
    [userId, contentType, retentionDays],
  );
}
