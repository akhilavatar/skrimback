// -----------------------------------------------------------------------------
// Vikram aur Betaal round 6: how players answered the tales' questions.
//
// The app sends a player's answer to a tale's question; only the first answer
// counts (reading the tale again doesn't change it). The reply is how many
// players picked each choice, so the app can say "62% agreed with you" and
// "40% agreed with the king". Nothing about who answered what is sent back.
// -----------------------------------------------------------------------------
import { pool } from "../db/pool.js";
import { BetaalError } from "./betaalService.js";

/** How many choices each tale's question has (tale 1 is index 0). Kept in step with the app's tales.ts. */
export const TALE_CHOICES: readonly number[] = [3, 3, 3, 3, 3, 3, 3, 3, 4, 3, 3, 3, 3, 3, 3, 3, 3, 3, 3, 3, 3, 3, 3, 4, 3];

export interface TaleVotes { taleId: number; counts: number[]; total: number }

/** Counts per choice from rows of (choice, n), with a zero for every choice nobody picked. */
export function countsOf(rows: { choice: number; n: number | string }[], choices: number): { counts: number[]; total: number } {
  const counts = Array.from({ length: choices }, () => 0);
  for (const r of rows) if (r.choice >= 0 && r.choice < choices) counts[r.choice] = Number(r.n);
  return { counts, total: counts.reduce((a, b) => a + b, 0) };
}

export function choicesFor(taleId: number): number {
  const n = TALE_CHOICES[taleId - 1];
  if (!Number.isInteger(taleId) || !n) throw new BetaalError(404, "No such tale.");
  return n;
}

export async function getTaleVotes(taleId: number): Promise<TaleVotes> {
  const choices = choicesFor(taleId);
  const r = await pool.query<{ choice: number; n: string }>(
    `SELECT choice, COUNT(*) AS n FROM betaal_tale_votes WHERE tale_id = $1 GROUP BY choice`, [taleId]);
  return { taleId, ...countsOf(r.rows, choices) };
}

export async function voteTale(userId: string, taleId: number, choice: number): Promise<TaleVotes> {
  const choices = choicesFor(taleId);
  if (!Number.isInteger(choice) || choice < 0 || choice >= choices) throw new BetaalError(400, "Pick one of the answers.");
  await pool.query(
    `INSERT INTO betaal_tale_votes (user_id, tale_id, choice) VALUES ($1, $2, $3) ON CONFLICT (user_id, tale_id) DO NOTHING`,
    [userId, taleId, choice]);
  return getTaleVotes(taleId);
}
