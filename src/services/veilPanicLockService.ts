// -----------------------------------------------------------------------------
// src/services/veilPanicLockService.ts
//
// Real data logic behind src/veilPanicLockRegistry.ts's REST routes
// (migration 1735500000000_veil-webauthn-panic-lock.cjs: veil_security_settings).
//
// Root cause this feature closes: Panic Lock (main-app's Veil settings) was
// a hardcoded always-on checkmark with no real trigger mechanism and no
// persisted per-user setting anywhere — confirmed by grep before this task.
// This is genuinely simple, server-side, on purpose: the actual panic
// TRIGGER (a keyboard shortcut, a shake gesture, etc.) is a client-side
// DETECTION concern this server has no way to observe and doesn't need
// to — its only two responsibilities are (1) persisting whether the
// feature is turned on and which opaque gesture identifier the client
// should watch for, and (2) forcibly invalidating the session-level Veil
// "unlocked" state (src/redis/veilWebauthn.ts) the instant a panic gesture
// actually fires, so re-authentication is immediately required.
// -----------------------------------------------------------------------------

import { pool } from "../db/pool.js";
import { clearVeilUnlock } from "../redis/veilWebauthn.js";

export interface PanicLockSettings {
  enabled: boolean;
  gesture: string | null;
  updatedAt: string;
}

interface PanicLockSettingsDbRow {
  user_id: string;
  panic_lock_enabled: boolean;
  panic_lock_gesture: string | null;
  updated_at: string;
}

function mapSettings(row: PanicLockSettingsDbRow): PanicLockSettings {
  return { enabled: row.panic_lock_enabled, gesture: row.panic_lock_gesture, updatedAt: row.updated_at };
}

const DEFAULT_SETTINGS: PanicLockSettings = { enabled: false, gesture: null, updatedAt: new Date(0).toISOString() };

/** No row yet == never configured, not "explicitly disabled" — same "missing row means defaults, not opt-out" convention as notificationsService.ts's getPreferences. */
export async function getPanicLockSettings(userId: string): Promise<PanicLockSettings> {
  const result = await pool.query<PanicLockSettingsDbRow>(`SELECT * FROM veil_security_settings WHERE user_id = $1`, [userId]);
  const row = result.rows[0];
  return row ? mapSettings(row) : DEFAULT_SETTINGS;
}

export interface UpdatePanicLockSettingsInput {
  enabled: boolean;
  /** `undefined` (field omitted) leaves the existing gesture untouched; `null` explicitly clears it. */
  gesture?: string | null;
}

/**
 * Upsert, same `INSERT ... ON CONFLICT (user_id) DO UPDATE` shape as
 * notificationsService.ts's updatePreferences — a first-ever PATCH from a
 * user with no row yet starts from DEFAULT_SETTINGS for any field not
 * present in `input`, and on an existing row only the fields actually sent
 * are overwritten (gesture omitted == keep the current value, via
 * `COALESCE` against a sentinel — see the query below).
 */
export async function updatePanicLockSettings(userId: string, input: UpdatePanicLockSettingsInput): Promise<PanicLockSettings> {
  const existing = await getPanicLockSettings(userId);
  const gesture = input.gesture === undefined ? existing.gesture : input.gesture;

  const result = await pool.query<PanicLockSettingsDbRow>(
    `INSERT INTO veil_security_settings (user_id, panic_lock_enabled, panic_lock_gesture, updated_at)
     VALUES ($1, $2, $3, now())
     ON CONFLICT (user_id) DO UPDATE SET
       panic_lock_enabled = $2, panic_lock_gesture = $3, updated_at = now()
     RETURNING *`,
    [userId, input.enabled, gesture],
  );
  return mapSettings(result.rows[0]);
}

export interface PanicLockTriggerResult {
  /** Whether there was actually an active Veil unlock session to invalidate — the trigger route reports this honestly rather than always claiming "something was revoked." */
  wasUnlockedBeforeTrigger: boolean;
}

/**
 * The real, server-side effect of a client-detected panic gesture: forcibly
 * clears any active Veil "unlocked" session state (src/redis/veilWebauthn.ts)
 * for `userId`, regardless of how much of its TTL remained — the NEXT
 * attempt to view Veil content requires a fresh PIN or WebAuthn
 * authentication. Does not require Panic Lock to even be "enabled" in this
 * user's settings — a client only calls this route because it already
 * detected the configured gesture, so re-checking `enabled` here would be
 * redundant and would only create a confusing failure mode (a client
 * correctly detecting its own configured gesture, then being told the
 * server won't honor it).
 */
export async function triggerPanicLock(userId: string): Promise<PanicLockTriggerResult> {
  const wasUnlockedBeforeTrigger = await clearVeilUnlock(userId);
  return { wasUnlockedBeforeTrigger };
}
