// -----------------------------------------------------------------------------
// Dharmakshetra: the daily Chakravyuha, checked on the server.
//
// Everyone gets the same seven-ring formation on the same India date. The app
// sends the moves it played (one letter a move); the server replays them with
// the same rules as the app (src/data/dharma/chakravyuha.ts) and keeps each
// player's fewest moves for the day. Every try that reaches the middle is
// checked; only a better one changes the record. The first break of the day
// pays coins within Dharmakshetra's daily limit, and the board shows the
// day's score: 1,000 for the fewest possible moves, 25 less a move more.
// -----------------------------------------------------------------------------
import { pool } from "../db/pool.js";
import { config } from "../config.js";
import { creditCoins, getBalance } from "./coinsService.js";
import { logAudit } from "../logger.js";
import { chakraScore, formationFor, MAX_MOVES, run, solve } from "../data/dharma/chakravyuha.js";

const IST_MS = 5.5 * 3_600_000;
export class ChakraError extends Error { constructor(public status: number, message: string) { super(message); } }
export function istDay(nowMs: number): string { return new Date(nowMs + IST_MS).toISOString().slice(0, 10); }

const bestCache = new Map<string, number>();
/** The fewest possible moves for a day (worked out once per day and kept). */
export function fewestFor(day: string): number {
  const hit = bestCache.get(day); if (hit !== undefined) return hit;
  const s = solve(formationFor(day));
  const n = s ? s.moves : MAX_MOVES;
  if (bestCache.size > 400) bestCache.clear();
  bestCache.set(day, n);
  return n;
}

export interface ChakraToday { day: string; mine: null | { moves: number; score: number; tries: number }; fewest: number | null; players: number }

export async function getChakraToday(userId: string, nowMs = Date.now()): Promise<ChakraToday> {
  const day = istDay(nowMs);
  const row = (await pool.query<{ moves: number; tries: number }>(`SELECT moves, tries FROM dharma_chakra_daily WHERE user_id = $1 AND day = $2`, [userId, day])).rows[0];
  const players = Number((await pool.query<{ n: string }>(`SELECT COUNT(*)::text AS n FROM dharma_chakra_daily WHERE day = $1`, [day])).rows[0]?.n ?? 0);
  const fewest = fewestFor(day);
  // the fewest possible moves is shown only after you have broken in yourself
  return { day, mine: row ? { moves: row.moves, score: chakraScore(row.moves, fewest), tries: row.tries } : null, fewest: row ? fewest : null, players };
}

export async function submitChakra(userId: string, day: string, path: string, nowMs = Date.now()) {
  const today = istDay(nowMs);
  if (day !== today) throw new ChakraError(409, "A new formation is waiting. Open today's Chakravyuha again.");
  if (!/^[ilrw]{1,200}$/.test(path)) throw new ChakraError(400, "Those moves can't be read.");
  const r = run(formationFor(today), path);
  if (!r.ok) throw new ChakraError(422, "Those moves don't reach the middle of today's formation.");
  const fewest = fewestFor(today);
  const before = (await pool.query<{ moves: number }>(`SELECT moves FROM dharma_chakra_daily WHERE user_id = $1 AND day = $2`, [userId, today])).rows[0];
  const used = path.slice(0, path.length); // the path that reached the middle
  await pool.query(
    `INSERT INTO dharma_chakra_daily (user_id, day, moves, path) VALUES ($1, $2, $3, $4)
       ON CONFLICT (user_id, day) DO UPDATE SET tries = dharma_chakra_daily.tries + 1,
         moves = LEAST(dharma_chakra_daily.moves, EXCLUDED.moves),
         path = CASE WHEN EXCLUDED.moves < dharma_chakra_daily.moves THEN EXCLUDED.path ELSE dharma_chakra_daily.path END,
         best_at = CASE WHEN EXCLUDED.moves < dharma_chakra_daily.moves THEN now() ELSE dharma_chakra_daily.best_at END`,
    [userId, today, r.moves, used]);
  const improved = !before || r.moves < before.moves;
  if (improved) {
    // one board row per day: replaced when the player does better
    await pool.query(`DELETE FROM game_scores WHERE session_token = $1`, [`dharma-chakra:${userId}:${today}`]);
    await pool.query(
      `INSERT INTO game_scores (user_id, game_type, score, session_token) VALUES ($1, 'dharma_chakra', $2, $3)
         ON CONFLICT (session_token) DO NOTHING`, [userId, chakraScore(r.moves, fewest), `dharma-chakra:${userId}:${today}`]);
  }
  let coinsAwarded = 0, limitReached = false;
  if (!before) {
    coinsAwarded = config.gamesReward.dharmaChakraCoins;
    const spent = await pool.query<{ total: string | null }>(
      `SELECT COALESCE(SUM(amount), 0) AS total FROM coin_transactions
        WHERE user_id = $1 AND reason LIKE 'game_score_reward_dharma%'
          AND created_at >= (date_trunc('day', now() AT TIME ZONE 'Asia/Kolkata') AT TIME ZONE 'Asia/Kolkata')`, [userId]);
    const left = Math.max(0, config.gamesReward.dharmaDailyCoinLimit - Number(spent.rows[0]?.total ?? 0));
    if (coinsAwarded > left) { coinsAwarded = left; limitReached = true; }
  }
  const balance = coinsAwarded > 0 ? await creditCoins(userId, coinsAwarded, "game_score_reward_dharma_chakra") : await getBalance(userId);
  logAudit("dharma_chakra_broken", { actorUserId: userId, day: today, moves: r.moves, improved, coinsAwarded }, true);
  return { ...(await getChakraToday(userId, nowMs)), moves: r.moves, improved, coinsAwarded, limitReached, balance: balance.balance };
}
