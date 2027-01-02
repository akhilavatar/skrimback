// -----------------------------------------------------------------------------
// Speaking Krishna round 5 (Jan 2027): "My verses" (Gita verses a person keeps
// to hear again) and one private reflection line per chapter. Both are only
// ever read back by the person who wrote them.
// -----------------------------------------------------------------------------
import { pool } from "../db/pool.js";

/** Verses in each chapter of the Gita (701 in all, chapter 13 counting Arjuna's opening question). */
export const GITA_VERSES = [47, 72, 43, 42, 29, 47, 30, 28, 34, 42, 55, 20, 35, 27, 20, 24, 28, 78];

export function isGitaVerse(chapter: number, verse: number): boolean {
  return Number.isInteger(chapter) && Number.isInteger(verse) && chapter >= 1 && chapter <= 18 && verse >= 1 && verse <= GITA_VERSES[chapter - 1];
}

export interface SavedVerse { chapter: number; verse: number; savedAt: string }
export interface Reflection { chapter: number; text: string; updatedAt: string }

export async function listMine(userId: string): Promise<{ verses: SavedVerse[]; reflections: Reflection[] }> {
  const [v, r] = await Promise.all([
    pool.query<{ chapter: number; verse: number; saved_at: Date }>(
      `SELECT chapter, verse, saved_at FROM dharma_saved_verses WHERE user_id = $1 ORDER BY saved_at DESC LIMIT 800`,
      [userId],
    ),
    pool.query<{ chapter: number; body: string; updated_at: Date }>(
      `SELECT chapter, body, updated_at FROM dharma_reflections WHERE user_id = $1 ORDER BY chapter`,
      [userId],
    ),
  ]);
  return {
    verses: v.rows.map((x) => ({ chapter: x.chapter, verse: x.verse, savedAt: x.saved_at.toISOString() })),
    reflections: r.rows.map((x) => ({ chapter: x.chapter, text: x.body, updatedAt: x.updated_at.toISOString() })),
  };
}

export async function saveVerse(userId: string, chapter: number, verse: number): Promise<void> {
  await pool.query(
    `INSERT INTO dharma_saved_verses (user_id, chapter, verse) VALUES ($1, $2, $3) ON CONFLICT DO NOTHING`,
    [userId, chapter, verse],
  );
}

export async function unsaveVerse(userId: string, chapter: number, verse: number): Promise<void> {
  await pool.query(`DELETE FROM dharma_saved_verses WHERE user_id = $1 AND chapter = $2 AND verse = $3`, [userId, chapter, verse]);
}

/** Saves the line for a chapter; an empty line removes it. */
export async function setReflection(userId: string, chapter: number, text: string): Promise<Reflection | null> {
  const body = text.trim();
  if (!body) {
    await pool.query(`DELETE FROM dharma_reflections WHERE user_id = $1 AND chapter = $2`, [userId, chapter]);
    return null;
  }
  const { rows } = await pool.query<{ updated_at: Date }>(
    `INSERT INTO dharma_reflections (user_id, chapter, body, updated_at) VALUES ($1, $2, $3, now())
     ON CONFLICT (user_id, chapter) DO UPDATE SET body = EXCLUDED.body, updated_at = now()
     RETURNING updated_at`,
    [userId, chapter, body],
  );
  return { chapter, text: body, updatedAt: rows[0].updated_at.toISOString() };
}
