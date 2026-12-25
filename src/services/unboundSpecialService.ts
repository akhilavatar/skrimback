// -----------------------------------------------------------------------------
// India Unbound: the daily case and the weekly city challenge, checked on the
// server (round 19).
//
// Everyone gets the same daily case (new at 6 AM IST) and the same weekly
// boss case (new on Monday at 6 AM IST). Opening one records the time on the
// server; closing it sends the actions the player took, which the server
// replays with the same rules as the app (src/data/unbound/). The case is
// timed by the server's own clock, from opening to closing. Each player's
// best closed case of the day (or week) is kept, with one board row. The
// first closed case of the day (or week) pays coins within India Unbound's
// daily limit.
// -----------------------------------------------------------------------------
import { pool } from "../db/pool.js";
import { config } from "../config.js";
import { creditCoins, getBalance } from "./coinsService.js";
import { logAudit } from "../logger.js";
import { caseDay, caseFor, caseWeek, dailyCaseNo, decodeActs, fastest, replayRun, weeklyCaseNo } from "../data/unbound/special.js";

export class SpecialError extends Error { constructor(public status: number, message: string) { super(message); } }
export type SpecialKind = "daily" | "weekly";
/** A case opened before 6 AM may still be closed for a while after the new one begins. */
const GRACE_MS = 2 * 3_600_000;

const periodOf = (kind: SpecialKind, nowMs: number) => (kind === "daily" ? caseDay(nowMs) : caseWeek(nowMs));
const caseNoOf = (kind: SpecialKind, period: string) => (kind === "daily" ? dailyCaseNo(period) : weeklyCaseNo(period));

export interface SpecialToday { kind: SpecialKind; period: string; caseNo: number; opened: boolean; mine: null | { score: number; stars: number; seconds: number; tries: number }; players: number; rank: number | null }

async function today(userId: string, kind: SpecialKind, period: string): Promise<SpecialToday> {
  const row = (await pool.query<{ score: number; stars: number; seconds: number | null; tries: number }>(
    `SELECT score, stars, seconds, tries FROM unbound_special WHERE user_id = $1 AND kind = $2 AND period = $3`, [userId, kind, period])).rows[0];
  const players = Number((await pool.query<{ n: string }>(`SELECT COUNT(*)::text AS n FROM unbound_special WHERE kind = $1 AND period = $2 AND seconds IS NOT NULL`, [kind, period])).rows[0]?.n ?? 0);
  const closed = row && row.seconds !== null;
  let rank: number | null = null;
  if (closed) rank = 1 + Number((await pool.query<{ n: string }>(`SELECT COUNT(*)::text AS n FROM unbound_special WHERE kind = $1 AND period = $2 AND seconds IS NOT NULL AND score > $3`, [kind, period, row.score])).rows[0]?.n ?? 0);
  return { kind, period, caseNo: caseNoOf(kind, period), opened: !!row, mine: closed ? { score: row.score, stars: row.stars, seconds: row.seconds!, tries: row.tries } : null, players, rank };
}

export async function getSpecialToday(userId: string, nowMs = Date.now()) {
  return { daily: await today(userId, "daily", caseDay(nowMs)), weekly: await today(userId, "weekly", caseWeek(nowMs)) };
}

/** Opening the case starts the server's clock (only the first opening counts). */
export async function openSpecial(userId: string, kind: SpecialKind, nowMs = Date.now()) {
  const period = periodOf(kind, nowMs);
  await pool.query(`INSERT INTO unbound_special (user_id, kind, period) VALUES ($1, $2, $3) ON CONFLICT DO NOTHING`, [userId, kind, period]);
  return today(userId, kind, period);
}

export async function closeSpecial(userId: string, kind: SpecialKind, period: string, rawActs: string, nowMs = Date.now()) {
  if (period !== periodOf(kind, nowMs) && period !== periodOf(kind, nowMs - GRACE_MS)) throw new SpecialError(409, kind === "daily" ? "A new daily case has started. Open today's case again." : "A new weekly challenge has started. Open this week's challenge again.");
  const acts = decodeActs(rawActs);
  if (!acts) throw new SpecialError(400, "That case can't be read.");
  const row = (await pool.query<{ started_at: Date; score: number; seconds: number | null }>(
    `SELECT started_at, score, seconds FROM unbound_special WHERE user_id = $1 AND kind = $2 AND period = $3`, [userId, kind, period])).rows[0];
  if (!row) throw new SpecialError(409, "Open the case first.");
  const def = caseFor(caseNoOf(kind, period));
  const seconds = Math.max(0, (nowMs - new Date(row.started_at).getTime()) / 1000);
  const r = replayRun(def, acts, seconds);
  if (!r.done) {
    await pool.query(`UPDATE unbound_special SET tries = tries + 1 WHERE user_id = $1 AND kind = $2 AND period = $3`, [userId, kind, period]);
    return { ...(await today(userId, kind, period)), closed: false, score: 0, improved: false, coinsAwarded: 0, limitReached: false, balance: (await getBalance(userId)).balance };
  }
  if (r.seconds < fastest(def)) throw new SpecialError(422, "That case was closed faster than it can be played.");
  const first = row.seconds === null;
  const improved = first || r.score > row.score;
  await pool.query(
    `UPDATE unbound_special SET tries = tries + 1,
       score = CASE WHEN $4 THEN $5 ELSE score END, stars = CASE WHEN $4 THEN $6 ELSE stars END,
       seconds = CASE WHEN $4 THEN $7 ELSE seconds END, best_at = CASE WHEN $4 THEN now() ELSE best_at END
     WHERE user_id = $1 AND kind = $2 AND period = $3`,
    [userId, kind, period, improved, r.score, r.stars, r.seconds]);
  if (improved) {
    // one board row per day (or week), replaced when the player does better
    const token = `unbound-${kind}:${userId}:${period}`;
    await pool.query(`DELETE FROM game_scores WHERE session_token = $1`, [token]);
    await pool.query(`INSERT INTO game_scores (user_id, game_type, score, session_token) VALUES ($1, $2, $3, $4) ON CONFLICT (session_token) DO NOTHING`, [userId, `unbound_${kind}`, r.score, token]);
  }
  let coinsAwarded = 0, limitReached = false;
  if (first) {
    coinsAwarded = kind === "daily" ? config.gamesReward.unboundDailyCaseCoins : config.gamesReward.unboundWeeklyCoins;
    const spent = await pool.query<{ total: string | null }>(
      `SELECT COALESCE(SUM(amount), 0) AS total FROM coin_transactions
        WHERE user_id = $1 AND reason LIKE 'game_score_reward_unbound%'
          AND created_at >= (date_trunc('day', now() AT TIME ZONE 'Asia/Kolkata') AT TIME ZONE 'Asia/Kolkata')`, [userId]);
    const left = Math.max(0, config.gamesReward.unboundDailyCoinLimit - Number(spent.rows[0]?.total ?? 0));
    if (coinsAwarded > left) { coinsAwarded = left; limitReached = true; }
  }
  const balance = coinsAwarded > 0 ? await creditCoins(userId, coinsAwarded, `game_score_reward_unbound_${kind}`) : await getBalance(userId);
  logAudit("unbound_special_closed", { actorUserId: userId, kind, period, score: r.score, seconds: r.seconds, improved, coinsAwarded }, true);
  return { ...(await today(userId, kind, period)), closed: true, score: r.score, stars: r.stars, seconds: r.seconds, improved, coinsAwarded, limitReached, balance: balance.balance };
}
