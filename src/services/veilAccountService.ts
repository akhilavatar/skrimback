// -----------------------------------------------------------------------------
// Veil account — PIN, decoy PIN and settings saved on the server so Veil
// works on a new phone without setting it up again.
//
// PINs are stored as salted scrypt hashes ("scrypt$<salt>$<hash>"), with an
// optional server secret (VEIL_PIN_PEPPER) mixed in. The hash is never sent
// back to any client; a PIN can only be checked through verifyVeilPin,
// which the route rate-limits hard (10 tries / 15 min by default).
// -----------------------------------------------------------------------------
import { randomBytes, scrypt as scryptCb, timingSafeEqual } from "node:crypto";
import { promisify } from "node:util";
import { pool } from "../db/pool.js";
import { config } from "../config.js";

const scrypt = promisify(scryptCb) as (pw: string, salt: Buffer, keylen: number) => Promise<Buffer>;

async function hashPin(pin: string): Promise<string> {
  const salt = randomBytes(16);
  const out = await scrypt(`${config.veilPinPepper}:${pin}`, salt, 32);
  return `scrypt$${salt.toString("base64")}$${out.toString("base64")}`;
}

async function pinMatches(pin: string, stored: string | null): Promise<boolean> {
  if (!stored) return false;
  const [kind, saltB64, hashB64] = stored.split("$");
  if (kind !== "scrypt" || !saltB64 || !hashB64) return false;
  const expected = Buffer.from(hashB64, "base64");
  const got = await scrypt(`${config.veilPinPepper}:${pin}`, Buffer.from(saltB64, "base64"), expected.length);
  return got.length === expected.length && timingSafeEqual(got, expected);
}

interface VeilAccountRow { user_id: string; pin_hash: string | null; decoy_hash: string | null; settings: unknown; settings_updated_at: Date | null; veil_name?: string | null; veil_avatar?: string | null; wipe_after_days?: number | null; last_opened_at?: Date | null }

async function getRow(userId: string): Promise<VeilAccountRow | undefined> {
  return (await pool.query<VeilAccountRow>(`SELECT * FROM veil_accounts WHERE user_id = $1`, [userId])).rows[0];
}

export interface VeilAccountView { hasPin: boolean; hasDecoy: boolean; settings: unknown; settingsUpdatedAt: string | null; veilName: string | null; veilAvatar: string | null;
  /** Round 5: safety wipe after this many days without opening Veil (null = off). */
  wipeAfterDays: number | null;
  /** Round 5: when the server last cleared this Veil (a safety wipe), so each phone clears its own copy. */
  lastWipedAt: string | null;
}

export async function getVeilAccount(userId: string): Promise<VeilAccountView> {
  const row = await getRow(userId);
  const wiped = (await pool.query<{ wiped_at: Date }>(`SELECT wiped_at FROM veil_wipes WHERE user_id = $1`, [userId])).rows[0];
  return {
    wipeAfterDays: row?.wipe_after_days ?? null,
    lastWipedAt: wiped ? new Date(wiped.wiped_at).toISOString() : null,
    hasPin: !!row?.pin_hash,
    hasDecoy: !!row?.decoy_hash,
    settings: row?.settings ?? null,
    settingsUpdatedAt: row?.settings_updated_at ? new Date(row.settings_updated_at).toISOString() : null,
    veilName: row?.veil_name ?? null,
    veilAvatar: row?.veil_avatar ?? null,
  };
}

// -----------------------------------------------------------------------------
// Connect & Veil round 4: Veil name and avatar.
// -----------------------------------------------------------------------------

/** Built-in Veil avatars (the app draws them; nothing is uploaded). */
export const VEIL_AVATAR_IDS = ["fox", "owl", "cat", "wolf", "moon", "star", "leaf", "wave", "flame", "ghost", "mask", "comet"] as const;

/** Saves (or clears, with null) your Veil name and avatar. */
export async function saveVeilIdentity(userId: string, name: string | null, avatar: string | null): Promise<void> {
  await pool.query(
    `INSERT INTO veil_accounts (user_id, veil_name, veil_avatar, updated_at) VALUES ($1, $2, $3, now())
     ON CONFLICT (user_id) DO UPDATE SET veil_name = EXCLUDED.veil_name, veil_avatar = EXCLUDED.veil_avatar, updated_at = now()`,
    [userId, name, avatar],
  );
}

/** Veil names and avatars for these people (only those who set a name). */
export async function veilIdentities(userIds: string[]): Promise<Map<string, { name: string; avatar: string | null }>> {
  const map = new Map<string, { name: string; avatar: string | null }>();
  if (!userIds.length) return map;
  const r = await pool.query<{ user_id: string; veil_name: string | null; veil_avatar: string | null }>(
    `SELECT user_id, veil_name, veil_avatar FROM veil_accounts WHERE user_id = ANY($1) AND veil_name IS NOT NULL`,
    [Array.from(new Set(userIds))],
  );
  for (const row of r.rows) if (row.veil_name) map.set(row.user_id, { name: row.veil_name, avatar: row.veil_avatar });
  return map;
}

/** Connect & Veil round 3: did this person turn on "Alerts when the app is closed" (settings.signals.closedAppAlerts)? Off by default. */
export async function wantsClosedAppVeilAlerts(userId: string): Promise<boolean> {
  const row = await getRow(userId);
  const settings = row?.settings as { signals?: { closedAppAlerts?: unknown } } | null | undefined;
  return settings?.signals?.closedAppAlerts === true;
}

export type VeilPinMatch = "real" | "decoy" | null;

export async function verifyVeilPin(userId: string, pin: string): Promise<VeilPinMatch> {
  const row = await getRow(userId);
  if (!row) return null;
  if (await pinMatches(pin, row.pin_hash)) return "real";
  if (await pinMatches(pin, row.decoy_hash)) return "decoy";
  return null;
}

export type SetPinOutcome = "ok" | "wrong_current_pin" | "same_as_real" | "no_real_pin";

/** Sets the real PIN. Once a PIN exists, the current PIN is required to change it. */
export async function setRealPin(userId: string, pin: string, currentPin: string | undefined): Promise<SetPinOutcome> {
  const row = await getRow(userId);
  if (row?.pin_hash && !(currentPin && (await pinMatches(currentPin, row.pin_hash)))) return "wrong_current_pin";
  const hash = await hashPin(pin);
  // A new real PIN that equals the old decoy would make the decoy useless — drop the decoy then.
  const dropDecoy = row?.decoy_hash ? await pinMatches(pin, row.decoy_hash) : false;
  await pool.query(
    `INSERT INTO veil_accounts (user_id, pin_hash, updated_at) VALUES ($1, $2, now())
     ON CONFLICT (user_id) DO UPDATE SET pin_hash = EXCLUDED.pin_hash, updated_at = now()${dropDecoy ? ", decoy_hash = NULL" : ""}`,
    [userId, hash],
  );
  return "ok";
}

/**
 * Sets or removes (pin = null) the decoy PIN. Needs the real PIN when one
 * exists — except that a missing decoy may be added without it (a decoy only
 * ever opens an empty Veil, so this is how an existing phone uploads it).
 */
export async function setDecoyPin(userId: string, pin: string | null, currentPin: string | undefined): Promise<SetPinOutcome> {
  const row = await getRow(userId);
  if (!row?.pin_hash) return "no_real_pin";
  const realOk = !!currentPin && (await pinMatches(currentPin, row.pin_hash));
  if (!realOk && (pin === null || row.decoy_hash)) return "wrong_current_pin";
  if (pin !== null && (await pinMatches(pin, row.pin_hash))) return "same_as_real";
  await pool.query(`UPDATE veil_accounts SET decoy_hash = $2, updated_at = now() WHERE user_id = $1`, [userId, pin === null ? null : await hashPin(pin)]);
  return "ok";
}

export async function saveVeilSettings(userId: string, settings: unknown): Promise<string> {
  const r = await pool.query<{ settings_updated_at: Date }>(
    `INSERT INTO veil_accounts (user_id, settings, settings_updated_at, updated_at) VALUES ($1, $2, now(), now())
     ON CONFLICT (user_id) DO UPDATE SET settings = EXCLUDED.settings, settings_updated_at = now(), updated_at = now()
     RETURNING settings_updated_at`,
    [userId, JSON.stringify(settings)],
  );
  return new Date(r.rows[0]!.settings_updated_at).toISOString();
}

export async function deleteVeilAccount(userId: string): Promise<void> {
  await pool.query(`DELETE FROM veil_accounts WHERE user_id = $1`, [userId]);
}

// -----------------------------------------------------------------------------
// Connect & Veil round 5: safety wipe.
// -----------------------------------------------------------------------------

/** The choices people can pick (days without opening Veil). */
export const VEIL_WIPE_DAY_CHOICES = [3, 7, 14, 30] as const;

/** Veil was opened with the real PIN or passkey (never the decoy): restarts the safety-wipe clock. */
export async function markVeilOpened(userId: string): Promise<void> {
  await pool.query(`UPDATE veil_accounts SET last_opened_at = now() WHERE user_id = $1`, [userId]);
}

/** Turns the safety wipe on (days) or off (null). Turning it on also starts the clock now. */
export async function setVeilSafetyWipe(userId: string, days: number | null): Promise<void> {
  await pool.query(
    `INSERT INTO veil_accounts (user_id, wipe_after_days, last_opened_at, updated_at) VALUES ($1, $2, now(), now())
     ON CONFLICT (user_id) DO UPDATE SET wipe_after_days = EXCLUDED.wipe_after_days, last_opened_at = now(), updated_at = now()`,
    [userId, days],
  );
}

/** People whose safety wipe is due: turned on, and Veil not opened for that many days. */
export async function listDueVeilWipes(limit: number): Promise<string[]> {
  const r = await pool.query<{ user_id: string }>(
    `SELECT user_id FROM veil_accounts
     WHERE wipe_after_days IS NOT NULL
       AND COALESCE(last_opened_at, updated_at) < now() - make_interval(days => wipe_after_days)
     ORDER BY COALESCE(last_opened_at, updated_at)
     LIMIT $1`,
    [limit],
  );
  return r.rows.map((x) => x.user_id);
}

/** Remembers that this Veil was wiped now (kept after the veil_accounts row is gone). */
export async function recordVeilWipe(userId: string): Promise<void> {
  await pool.query(
    `INSERT INTO veil_wipes (user_id, wiped_at) VALUES ($1, now()) ON CONFLICT (user_id) DO UPDATE SET wiped_at = now()`,
    [userId],
  );
}
