// -----------------------------------------------------------------------------
// Gyana Kosha round 5 (Jan 2027): library entries a person keeps ("saved")
// and temples they have visited ("visited"). Only ever read back by the person
// who made them. The server stores ids only; the entries live in the app.
// -----------------------------------------------------------------------------
import { pool } from "../db/pool.js";

export type KoshaMark = "saved" | "visited";

/** A library entry id: "kind.slug" (scripture.rigveda, temple.somnath). */
export const KOSHA_ID = /^[a-z]{2,12}\.[a-z0-9-]{1,60}$/;
/** Plenty for anyone; keeps one account from filling the table. */
export const KOSHA_MAX_MARKS = 2000;

export class KoshaError extends Error {
  constructor(public status: number, message: string) { super(message); }
}

/** Checks a mark and an entry id; only temples (and temple circuits) can be "visited". */
export function checkKoshaMark(mark: string, entryId: string): KoshaMark {
  if (mark !== "saved" && mark !== "visited") throw new KoshaError(400, "That isn't something you can mark.");
  if (!KOSHA_ID.test(entryId)) throw new KoshaError(400, "That entry isn't in the library.");
  if (mark === "visited" && !entryId.startsWith("temple.")) throw new KoshaError(400, "Only temples can be marked as visited.");
  return mark;
}

export interface KoshaMarkRow { entryId: string; mark: KoshaMark; at: string }

export async function listKoshaMarks(userId: string): Promise<KoshaMarkRow[]> {
  const { rows } = await pool.query<{ entry_id: string; mark: KoshaMark; created_at: Date }>(
    `SELECT entry_id, mark, created_at FROM dharma_kosha_marks WHERE user_id = $1 ORDER BY created_at DESC LIMIT ${KOSHA_MAX_MARKS}`,
    [userId],
  );
  return rows.map((r) => ({ entryId: r.entry_id, mark: r.mark, at: r.created_at.toISOString() }));
}

export async function addKoshaMark(userId: string, mark: KoshaMark, entryId: string): Promise<void> {
  const { rows } = await pool.query<{ n: string }>(`SELECT count(*)::text AS n FROM dharma_kosha_marks WHERE user_id = $1`, [userId]);
  if (Number(rows[0]?.n ?? 0) >= KOSHA_MAX_MARKS) throw new KoshaError(400, "Your library list is full. Remove a few to add more.");
  await pool.query(
    `INSERT INTO dharma_kosha_marks (user_id, mark, entry_id) VALUES ($1, $2, $3) ON CONFLICT DO NOTHING`,
    [userId, mark, entryId],
  );
}

export async function removeKoshaMark(userId: string, mark: KoshaMark, entryId: string): Promise<void> {
  await pool.query(`DELETE FROM dharma_kosha_marks WHERE user_id = $1 AND mark = $2 AND entry_id = $3`, [userId, mark, entryId]);
}
