// -----------------------------------------------------------------------------
// Sanjeevani: the daily outbreak, checked on the server.
//
// Everyone in India gets the same mission on the same outbreak day (it
// changes at 6 AM IST). The app records every press while playing; the
// server replays them with the same rules as the app (src/data/sanj/) and
// keeps each player's best won run of the day. Only a better run changes the
// record and the board row. The first win of the day pays coins within
// Sanjeevani's daily limit.
// -----------------------------------------------------------------------------
import { pool } from "../db/pool.js";
import { config } from "../config.js";
import { creditCoins, getBalance } from "./coinsService.js";
import { logAudit } from "../logger.js";
import { MADE_REGIONS } from "../data/sanj/levels.js";
import { decode, outbreakDay, outbreakFor, replay } from "../data/sanj/outbreak.js";

export class OutbreakError extends Error { constructor(public status: number, message: string) { super(message); } }
/** A run that started before 6 AM may still be sent for a few minutes after the new outbreak begins. */
const GRACE_MS = 15 * 60_000;

export interface OutbreakToday { day: string; mine: null | { score: number; stars: number; rescued: number; tries: number }; players: number; rank: number | null }

export async function getOutbreakToday(userId: string, nowMs = Date.now()): Promise<OutbreakToday> {
  const day = outbreakDay(nowMs);
  const row = (await pool.query<{ score: number; stars: number; rescued: number; tries: number }>(
    `SELECT score, stars, rescued, tries FROM sanj_outbreak_daily WHERE user_id = $1 AND day = $2`, [userId, day])).rows[0];
  const players = Number((await pool.query<{ n: string }>(`SELECT COUNT(*)::text AS n FROM sanj_outbreak_daily WHERE day = $1`, [day])).rows[0]?.n ?? 0);
  let rank: number | null = null;
  if (row) rank = 1 + Number((await pool.query<{ n: string }>(`SELECT COUNT(*)::text AS n FROM sanj_outbreak_daily WHERE day = $1 AND score > $2`, [day, row.score])).rows[0]?.n ?? 0);
  return { day, mine: row ? { score: row.score, stars: row.stars, rescued: row.rescued, tries: row.tries } : null, players, rank };
}

export async function submitOutbreak(userId: string, day: string, inputs: string, nowMs = Date.now()) {
  const today = outbreakDay(nowMs);
  if (day !== today && day !== outbreakDay(nowMs - GRACE_MS)) throw new OutbreakError(409, "A new outbreak has started. Open today's outbreak again.");
  const codes = decode(inputs);
  if (!codes) throw new OutbreakError(400, "That run can't be read.");
  const r = replay(outbreakFor(day, MADE_REGIONS), codes);
  if (!r.won) {
    // a run that didn't finish the mission counts as a try, nothing more
    await pool.query(`UPDATE sanj_outbreak_daily SET tries = tries + 1 WHERE user_id = $1 AND day = $2`, [userId, day]);
    return { ...(await getOutbreakToday(userId, nowMs)), won: false, score: 0, improved: false, coinsAwarded: 0, limitReached: false, balance: (await getBalance(userId)).balance };
  }
  const before = (await pool.query<{ score: number }>(`SELECT score FROM sanj_outbreak_daily WHERE user_id = $1 AND day = $2`, [userId, day])).rows[0];
  await pool.query(
    `INSERT INTO sanj_outbreak_daily (user_id, day, score, stars, rescued) VALUES ($1, $2, $3, $4, $5)
       ON CONFLICT (user_id, day) DO UPDATE SET tries = sanj_outbreak_daily.tries + 1,
         stars = CASE WHEN EXCLUDED.score > sanj_outbreak_daily.score THEN EXCLUDED.stars ELSE sanj_outbreak_daily.stars END,
         rescued = CASE WHEN EXCLUDED.score > sanj_outbreak_daily.score THEN EXCLUDED.rescued ELSE sanj_outbreak_daily.rescued END,
         best_at = CASE WHEN EXCLUDED.score > sanj_outbreak_daily.score THEN now() ELSE sanj_outbreak_daily.best_at END,
         score = GREATEST(sanj_outbreak_daily.score, EXCLUDED.score)`,
    [userId, day, r.score, r.stars, r.rescued]);
  const improved = !before || r.score > before.score;
  if (improved) {
    // one board row per day, replaced when the player does better
    const token = `sanj-outbreak:${userId}:${day}`;
    await pool.query(`DELETE FROM game_scores WHERE session_token = $1`, [token]);
    await pool.query(`INSERT INTO game_scores (user_id, game_type, score, session_token) VALUES ($1, 'sanj_daily', $2, $3) ON CONFLICT (session_token) DO NOTHING`, [userId, r.score, token]);
  }
  let coinsAwarded = 0, limitReached = false;
  if (!before) {
    coinsAwarded = config.gamesReward.sanjOutbreakCoins;
    const spent = await pool.query<{ total: string | null }>(
      `SELECT COALESCE(SUM(amount), 0) AS total FROM coin_transactions
        WHERE user_id = $1 AND reason LIKE 'game_score_reward_sanj%'
          AND created_at >= (date_trunc('day', now() AT TIME ZONE 'Asia/Kolkata') AT TIME ZONE 'Asia/Kolkata')`, [userId]);
    const left = Math.max(0, config.gamesReward.sanjDailyCoinLimit - Number(spent.rows[0]?.total ?? 0));
    if (coinsAwarded > left) { coinsAwarded = left; limitReached = true; }
  }
  const balance = coinsAwarded > 0 ? await creditCoins(userId, coinsAwarded, "game_score_reward_sanj_outbreak") : await getBalance(userId);
  logAudit("sanj_outbreak_won", { actorUserId: userId, day, score: r.score, improved, coinsAwarded }, true);
  return { ...(await getOutbreakToday(userId, nowMs)), won: true, score: r.score, improved, coinsAwarded, limitReached, balance: balance.balance };
}
