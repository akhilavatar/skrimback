// -----------------------------------------------------------------------------
// Jyotish Mitra round 9 — the user's Jyotish settings (daily horoscope push).
// -----------------------------------------------------------------------------
import { pool } from "../../db/pool.js";

export interface JyotishSettings {
  dailyPush: boolean;
  profileId: string | null;
  pushHour: number;
  timeZone: string;
}

const DEFAULTS: JyotishSettings = { dailyPush: false, profileId: null, pushHour: 7, timeZone: "Asia/Kolkata" };

interface Row {
  daily_push: boolean;
  profile_id: string | null;
  push_hour: number;
  time_zone: string;
}
const fromRow = (r: Row): JyotishSettings => ({ dailyPush: r.daily_push, profileId: r.profile_id, pushHour: r.push_hour, timeZone: r.time_zone });

export async function getSettings(userId: string): Promise<JyotishSettings> {
  const r = await pool.query<Row>(`SELECT daily_push, profile_id, push_hour, time_zone FROM jyotish_settings WHERE user_id = $1`, [userId]);
  return r.rows[0] ? fromRow(r.rows[0]) : { ...DEFAULTS };
}

/** profileId must already be checked as one of the user's own profiles. */
export async function saveSettings(userId: string, s: JyotishSettings): Promise<JyotishSettings> {
  const r = await pool.query<Row>(
    `INSERT INTO jyotish_settings (user_id, daily_push, profile_id, push_hour, time_zone, updated_at)
          VALUES ($1, $2, $3, $4, $5, now())
     ON CONFLICT (user_id) DO UPDATE
          SET daily_push = EXCLUDED.daily_push, profile_id = EXCLUDED.profile_id,
              push_hour = EXCLUDED.push_hour, time_zone = EXCLUDED.time_zone, updated_at = now()
     RETURNING daily_push, profile_id, push_hour, time_zone`,
    [userId, s.dailyPush, s.profileId, s.pushHour, s.timeZone],
  );
  return fromRow(r.rows[0]);
}
