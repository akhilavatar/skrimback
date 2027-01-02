// -----------------------------------------------------------------------------
// Sanatana Dharma world (Jan 2027): progress through the Yuga Yatra stories,
// their quizzes and the Bhagavad Gita verses. The content itself lives in the
// app; the server only keeps which item ids a person has finished.
// Item ids: "story:<yuga>.<chapter>", "quiz:<yuga>.<chapter>", "gita:<ch>.<verse>".
// -----------------------------------------------------------------------------
import { pool } from "../db/pool.js";
import { config } from "../config.js";
import { applyActivity, dayIn, EMPTY_STREAK, viewStreak, type StreakState, type StreakView } from "./dharmaStreak.js";

export const DHARMA_ITEM_ID = /^(story|quiz|gita):[a-z0-9][a-z0-9._-]{0,63}$/;

export class DharmaError extends Error {
  constructor(public status: number, message: string) {
    super(message);
    this.name = "DharmaError";
  }
}

export interface DharmaProgress {
  done: string[];
  /** Round 5: the gentle daily streak. */
  streak: StreakView;
}

interface StreakRow {
  current_days: number;
  best_days: number;
  last_day: string | null;
  rest_left: number;
  rest_week: string | null;
}

async function loadStreak(userId: string): Promise<StreakState> {
  const { rows } = await pool.query<StreakRow>(
    `SELECT current_days, best_days, to_char(last_day, 'YYYY-MM-DD') AS last_day, rest_left,
            to_char(rest_week, 'YYYY-MM-DD') AS rest_week
     FROM dharma_streaks WHERE user_id = $1`,
    [userId],
  );
  const r = rows[0];
  if (!r) return EMPTY_STREAK;
  return { current: r.current_days, best: r.best_days, lastDay: r.last_day, restLeft: r.rest_left, restWeek: r.rest_week };
}

async function countToday(userId: string): Promise<void> {
  const today = dayIn(config.dharma.dayTimeZone);
  const next = applyActivity(await loadStreak(userId), today, config.dharma.restDaysPerWeek);
  await pool.query(
    `INSERT INTO dharma_streaks (user_id, current_days, best_days, last_day, rest_left, rest_week, updated_at)
     VALUES ($1, $2, $3, $4::date, $5, $6::date, now())
     ON CONFLICT (user_id) DO UPDATE SET current_days = EXCLUDED.current_days, best_days = EXCLUDED.best_days,
       last_day = EXCLUDED.last_day, rest_left = EXCLUDED.rest_left, rest_week = EXCLUDED.rest_week, updated_at = now()`,
    [userId, next.current, next.best, next.lastDay, next.restLeft, next.restWeek],
  );
}

export async function getProgress(userId: string): Promise<DharmaProgress> {
  const [{ rows }, streak] = await Promise.all([
    pool.query<{ item_id: string }>(
      `SELECT item_id FROM dharma_progress WHERE user_id = $1 ORDER BY done_at ASC LIMIT $2`,
      [userId, config.dharma.maxProgressItems],
    ),
    loadStreak(userId),
  ]);
  return {
    done: rows.map((r) => r.item_id),
    streak: viewStreak(streak, dayIn(config.dharma.dayTimeZone), config.dharma.restDaysPerWeek),
  };
}

/** Marks items finished (already-finished ones are left as they are). Returns how many were new. */
export async function markDone(userId: string, itemIds: string[]): Promise<{ added: number }> {
  const ids = [...new Set(itemIds)].filter((id) => DHARMA_ITEM_ID.test(id));
  if (ids.length === 0) return { added: 0 };
  const { rows } = await pool.query<{ n: string }>(`SELECT COUNT(*)::text AS n FROM dharma_progress WHERE user_id = $1`, [userId]);
  if (Number(rows[0]?.n ?? 0) + ids.length > config.dharma.maxProgressItems) {
    throw new DharmaError(400, "Too many items saved.");
  }
  const res = await pool.query(
    `INSERT INTO dharma_progress (user_id, item_id)
     SELECT $1, unnest($2::text[])
     ON CONFLICT (user_id, item_id) DO NOTHING`,
    [userId, ids],
  );
  // Round 5: finishing anything today (even again) counts the day.
  await countToday(userId);
  return { added: res.rowCount ?? 0 };
}

/** Starts the journey over: removes every saved item and the streak. */
export async function resetProgress(userId: string): Promise<void> {
  await pool.query(`DELETE FROM dharma_progress WHERE user_id = $1`, [userId]);
  await pool.query(`DELETE FROM dharma_streaks WHERE user_id = $1`, [userId]);
}
