// -----------------------------------------------------------------------------
// Sanatana Dharma world (Jan 2027): progress through the Yuga Yatra stories,
// their quizzes and the Bhagavad Gita verses. The content itself lives in the
// app; the server only keeps which item ids a person has finished.
// Item ids: "story:<yuga>.<chapter>", "quiz:<yuga>.<chapter>", "gita:<ch>.<verse>".
// -----------------------------------------------------------------------------
import { pool } from "../db/pool.js";
import { config } from "../config.js";

export const DHARMA_ITEM_ID = /^(story|quiz|gita):[a-z0-9][a-z0-9._-]{0,63}$/;

export class DharmaError extends Error {
  constructor(public status: number, message: string) {
    super(message);
    this.name = "DharmaError";
  }
}

export interface DharmaProgress {
  done: string[];
}

export async function getProgress(userId: string): Promise<DharmaProgress> {
  const { rows } = await pool.query<{ item_id: string }>(
    `SELECT item_id FROM dharma_progress WHERE user_id = $1 ORDER BY done_at ASC LIMIT $2`,
    [userId, config.dharma.maxProgressItems],
  );
  return { done: rows.map((r) => r.item_id) };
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
  return { added: res.rowCount ?? 0 };
}

/** Starts the journey over: removes every saved item. */
export async function resetProgress(userId: string): Promise<void> {
  await pool.query(`DELETE FROM dharma_progress WHERE user_id = $1`, [userId]);
}
