/**
 * Medium round 11 — settings that belong to the ACCOUNT, not the browser.
 *
 *  - SET-B06: typing indicators, read receipts and the app's own preferences
 *    (data saver, regional boost, screen-time timer, accessibility, chat
 *    themes, the retention setup flag) used to live only in one browser's
 *    localStorage, so they leaked to the next person on that browser and
 *    didn't follow the person to another phone.
 *  - SET-B13: one online-status value; both old columns are written together.
 *  - SET-B20: the server enforces the typing setting (see typingAllowedFor).
 *  - TRM-B07: a per-account record of which Terms version was accepted.
 */
import { z } from "zod";
import { pool } from "../db/pool.js";

/** The current Terms version the app shows. Bump it when the text changes. */
export const CURRENT_TERMS_VERSION = "2026-12-15";

export const appPrefsSchema = z
  .object({
    dataMode: z.string().max(20),
    regionalBoost: z.boolean(),
    screenTimer: z.object({ mode: z.string().max(20), limitMinutes: z.number().int().min(0).max(24 * 60) }).nullable(),
    accessibility: z.object({
      fontSize: z.string().max(10).optional(),
      reduceMotion: z.boolean().optional(),
      highContrast: z.boolean().optional(),
    }),
    chatThemes: z.record(z.string().max(128), z.string().max(40)).refine((o) => Object.keys(o).length <= 300, "Too many chat themes"),
    readReceiptOverrides: z.record(z.string().max(128), z.boolean()).refine((o) => Object.keys(o).length <= 500, "Too many chat overrides"),
    retentionSetupDone: z.boolean(),
    // Improvements round 8.
    /** SET-I18: languages for your feed (codes like "te", "hi"). */
    feedLanguages: z.array(z.string().regex(/^[a-z]{2,3}$/)).max(10),
    /** SET-I18: moods you want more of / less of in For You. */
    feedMoreMoods: z.array(z.string().regex(/^[a-z_-]{1,20}$/)).max(10),
    feedLessMoods: z.array(z.string().regex(/^[a-z_-]{1,20}$/)).max(10),
    /** SET-I18: For You shows only people you follow. */
    feedFollowingOnly: z.boolean(),
    /** IDN-I13: languages shown on your profile intro (names, like "Telugu"). */
    profileLanguages: z.array(z.string().trim().min(1).max(30)).max(5),
    /** SET-I19: Bedtime mode — quiet hours, "HH:MM" 24-hour. */
    bedtime: z.object({ enabled: z.boolean(), start: z.string().regex(/^([01]\d|2[0-3]):[0-5]\d$/), end: z.string().regex(/^([01]\d|2[0-3]):[0-5]\d$/) }),
    /** SET-I25: the "things to finish" strip on Settings was closed. */
    setupChecklistDismissed: z.boolean(),
    /** IDN-I11: festival hints already shown (festival ids, one-time). */
    festivalHintsSeen: z.array(z.string().max(40)).max(40),
    /** Sidebar NEW badges already seen (section ids like "orbit"), so NEW hides on every device. */
    newBadgesSeen: z.array(z.string().regex(/^[a-z0-9_-]{1,40}$/)).max(50),
  })
  .partial();
export type AppPrefs = z.infer<typeof appPrefsSchema>;

export const accountSettingsPatchSchema = z
  .object({
    showTyping: z.boolean().optional(),
    sendReadReceipts: z.boolean().optional(),
    showOnlineStatus: z.boolean().optional(),
    prefs: appPrefsSchema.optional(),
  })
  .refine((v) => Object.keys(v).length > 0, "Nothing to change");

export interface AccountSettings {
  showTyping: boolean;
  sendReadReceipts: boolean;
  showOnlineStatus: boolean;
  prefs: AppPrefs;
  termsVersion: string;
  termsAcceptedVersion: string | null;
  termsAcceptedAt: string | null;
}

export async function getAccountSettings(userId: string): Promise<AccountSettings> {
  const [u, t] = await Promise.all([
    pool.query<{ show_typing: boolean; send_read_receipts: boolean; show_online_status: boolean; show_activity_status: boolean; app_settings: AppPrefs }>(
      `SELECT show_typing, send_read_receipts, show_online_status, show_activity_status, app_settings FROM users WHERE user_id = $1`,
      [userId],
    ),
    pool.query<{ terms_version: string; accepted_at: Date }>(
      `SELECT terms_version, accepted_at FROM terms_acceptances WHERE user_id = $1 ORDER BY accepted_at DESC LIMIT 1`,
      [userId],
    ),
  ]);
  const row = u.rows[0];
  return {
    showTyping: row?.show_typing ?? true,
    sendReadReceipts: row?.send_read_receipts ?? true,
    showOnlineStatus: row ? row.show_online_status && row.show_activity_status : true,
    prefs: row?.app_settings ?? {},
    termsVersion: CURRENT_TERMS_VERSION,
    termsAcceptedVersion: t.rows[0]?.terms_version ?? null,
    termsAcceptedAt: t.rows[0]?.accepted_at ? new Date(t.rows[0].accepted_at).toISOString() : null,
  };
}

export async function updateAccountSettings(userId: string, patch: z.infer<typeof accountSettingsPatchSchema>): Promise<AccountSettings> {
  const prefsJson = patch.prefs ? JSON.stringify(patch.prefs) : null;
  if (prefsJson && prefsJson.length > 32_000) throw new Error("Settings are too large");
  await pool.query(
    `INSERT INTO users (user_id) VALUES ($1) ON CONFLICT (user_id) DO NOTHING`,
    [userId],
  );
  await pool.query(
    `UPDATE users SET
       show_typing = COALESCE($2, show_typing),
       send_read_receipts = COALESCE($3, send_read_receipts),
       show_online_status = COALESCE($4, show_online_status),
       show_activity_status = COALESCE($4, show_activity_status),
       app_settings = CASE WHEN $5::jsonb IS NULL THEN app_settings ELSE app_settings || $5::jsonb END,
       updated_at = now()
     WHERE user_id = $1`,
    [userId, patch.showTyping ?? null, patch.sendReadReceipts ?? null, patch.showOnlineStatus ?? null, prefsJson],
  );
  typingCache.delete(userId);
  return getAccountSettings(userId);
}

export async function acceptTerms(userId: string, version: string, userAgent: string | null): Promise<{ termsAcceptedVersion: string; termsAcceptedAt: string }> {
  const r = await pool.query<{ accepted_at: Date }>(
    `INSERT INTO terms_acceptances (user_id, terms_version, user_agent) VALUES ($1, $2, $3)
     ON CONFLICT (user_id, terms_version) DO UPDATE SET terms_version = EXCLUDED.terms_version
     RETURNING accepted_at`,
    [userId, version, userAgent ? userAgent.slice(0, 300) : null],
  );
  return { termsAcceptedVersion: version, termsAcceptedAt: new Date(r.rows[0].accepted_at).toISOString() };
}

// ---- SET-B20: server-side typing gate ---------------------------------------

const TYPING_CACHE_MS = 30_000;
const typingCache = new Map<string, { at: number; on: boolean }>();

/** Which of these people have typing indicators on (missing profile = on). Cached for 30 s. */
export async function typingAllowedFor(userIds: string[]): Promise<Map<string, boolean>> {
  const now = Date.now();
  const out = new Map<string, boolean>();
  const missing: string[] = [];
  for (const id of userIds) {
    const hit = typingCache.get(id);
    if (hit && now - hit.at < TYPING_CACHE_MS) out.set(id, hit.on);
    else missing.push(id);
  }
  if (missing.length) {
    const r = await pool.query<{ user_id: string; show_typing: boolean }>(
      `SELECT user_id, show_typing FROM users WHERE user_id = ANY($1)`,
      [missing],
    );
    const found = new Map(r.rows.map((row) => [row.user_id, row.show_typing]));
    for (const id of missing) {
      const on = found.get(id) ?? true;
      typingCache.set(id, { at: now, on });
      out.set(id, on);
    }
  }
  if (typingCache.size > 50_000) typingCache.clear();
  return out;
}
