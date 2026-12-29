// Vikram aur Betaal round 10: the player's nightly reminder setting (off unless turned on).
import { pool } from "../db/pool.js";

export interface BetaalReminder { enabled: boolean; hour: number }

export async function getReminder(userId: string): Promise<BetaalReminder> {
  const r = await pool.query<{ enabled: boolean; hour: number }>(`SELECT enabled, hour FROM betaal_reminders WHERE user_id = $1`, [userId]);
  return r.rows[0] ? { enabled: r.rows[0].enabled, hour: Number(r.rows[0].hour) } : { enabled: false, hour: 21 };
}

export async function setReminder(userId: string, enabled: boolean, hour: number): Promise<BetaalReminder> {
  await pool.query(
    `INSERT INTO betaal_reminders (user_id, enabled, hour) VALUES ($1, $2, $3)
       ON CONFLICT (user_id) DO UPDATE SET enabled = EXCLUDED.enabled, hour = EXCLUDED.hour, updated_at = now()`,
    [userId, enabled, hour]);
  return { enabled, hour };
}
