// Low round 6 (PUL-B31): "Hide this post" per account, on the server.
import { pool } from "../db/pool.js";

export const HIDEABLE_TYPES = ["pulse_post", "vibe"] as const;
export type HideableType = (typeof HIDEABLE_TYPES)[number];
const MAX_HIDDEN_PER_USER = 5000;

export async function hideItem(userId: string, contentType: HideableType, contentId: string): Promise<void> {
  await pool.query(
    `INSERT INTO hidden_items (user_id, content_type, content_id) VALUES ($1, $2, $3)
     ON CONFLICT (user_id, content_type, content_id) DO NOTHING`,
    [userId, contentType, contentId],
  );
  // Keep the newest few thousand; the oldest hides drop off.
  await pool.query(
    `DELETE FROM hidden_items WHERE user_id = $1 AND (content_type, content_id) IN (
       SELECT content_type, content_id FROM hidden_items WHERE user_id = $1
        ORDER BY created_at DESC OFFSET $2)`,
    [userId, MAX_HIDDEN_PER_USER],
  );
}

export async function unhideItem(userId: string, contentType: HideableType, contentId: string): Promise<boolean> {
  const r = await pool.query(`DELETE FROM hidden_items WHERE user_id = $1 AND content_type = $2 AND content_id = $3`, [userId, contentType, contentId]);
  return (r.rowCount ?? 0) > 0;
}

export async function listHiddenIds(userId: string, contentType: HideableType): Promise<string[]> {
  const r = await pool.query<{ content_id: string }>(
    `SELECT content_id FROM hidden_items WHERE user_id = $1 AND content_type = $2 ORDER BY created_at DESC`,
    [userId, contentType],
  );
  return r.rows.map((x) => x.content_id);
}

/** SQL condition that drops rows the caller hid. `idColumn` is the row's content id. */
export function notHiddenCondition(callerParam: string, contentType: HideableType, idColumn: string): string {
  return `NOT EXISTS (SELECT 1 FROM hidden_items hi WHERE hi.user_id = ${callerParam} AND hi.content_type = '${contentType}' AND hi.content_id = ${idColumn})`;
}
