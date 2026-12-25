// -----------------------------------------------------------------------------
// The daily plate (Shaadi Plate Stack), the daily rush (Local Train Rush) and
// the nine arcade games' daily levels (Bullet Train Sprint's daily line first),
// checked on the server.
//
// Everyone in India gets the same level on the same day (it changes at 6 AM
// IST). The app records every tap while playing; the server replays them
// with the same rules as the app (src/data/plate/, src/data/train/) and keeps
// each player's best won run of the day. Only a better run changes the record
// and the board row. The first win of the day pays coins within the game's
// daily limit.
// -----------------------------------------------------------------------------
import { pool } from "../db/pool.js";
import { config } from "../config.js";
import { creditCoins, getBalance } from "./coinsService.js";
import { logAudit } from "../logger.js";
import { WEDDINGS_MADE } from "../data/plate/made.js";
import { dailyPlate, decode as decodePlate, plateDay } from "../data/plate/daily.js";
import { replay as replayPlate, result as plateResult } from "../data/plate/sim.js";
import { LINES_MADE } from "../data/train/made.js";
import { dailyStation, decode as decodeTrain, trainDay } from "../data/train/daily.js";
import { replay as replayTrain, result as trainResult } from "../data/train/sim.js";
import { arcadeDay } from "../data/arcade/days.js";
import { LINES_MADE as BULLET_MADE } from "../data/bullet/made.js";
import { dailyLine as bulletDaily, decode as decodeBullet } from "../data/bullet/daily.js";
import { replay as replayBullet, result as bulletResult } from "../data/bullet/sim.js";
import { ROUTES_MADE as RIDE_MADE } from "../data/ride/made.js";
import { dailyRide, decode as decodeRide } from "../data/ride/daily.js";
import { replay as replayRide, result as rideResult } from "../data/road/sim.js";
import { CITIES_MADE as AUTO_MADE } from "../data/auto/made.js";
import { dailyShift, decode as decodeAuto } from "../data/auto/daily.js";
import { replay as replayAuto, result as autoResult } from "../data/auto/sim.js";
import { PLACES_MADE as PARK_MADE } from "../data/park/made.js";
import { dailySpot, decode as decodePark } from "../data/park/daily.js";
import { replay as replayPark, result as parkResult } from "../data/park/sim.js";
import { PLACES_MADE as CHAI_MADE } from "../data/chai/made.js";
import { dailyRush, decode as decodeChai } from "../data/chai/daily.js";
import { replay as replayChai, result as chaiResult } from "../data/chai/sim.js";
import { PLACES_MADE as INDUS_MADE } from "../data/indus/made.js";
import { dailyPuzzle, decode as decodeIndus } from "../data/indus/daily.js";
import { replay as replayIndus, result as indusResult } from "../data/indus/sim.js";
import { PLACES_MADE as DOCK_MADE } from "../data/dock/made.js";
import { dailyDocking, decode as decodeDock } from "../data/dock/daily.js";
import { replay as replayDock, result as dockResult } from "../data/dock/sim.js";
import { PLACES_MADE as ROVER_MADE } from "../data/rover/made.js";
import { dailyDrive, decode as decodeRover } from "../data/rover/daily.js";
import { replay as replayRover, result as roverResult } from "../data/rover/sim.js";
import { PLACES_MADE as CITY_MADE } from "../data/city/made.js";
import { dailyCity, decode as decodeCity } from "../data/city/daily.js";
import { replay as replayCity, result as cityResult } from "../data/city/sim.js";

export class ReplayDailyError extends Error { constructor(public status: number, message: string) { super(message); } }
/** A run that started before 6 AM may still be sent for a few minutes after the new day begins. */
const GRACE_MS = 15 * 60_000;

interface ReplayGame {
  /** the day key (YYYY-MM-DD, 6 AM IST) */
  day(nowMs: number): string;
  /** replays the recorded taps; null when they can't be read */
  check(day: string, inputs: string): { won: boolean; score: number; stars: number } | null;
  scoreType: string;
  coins(): number;
  limit(): number;
  /** coin_transactions reason prefix shared with the game's solo levels */
  reason: string;
}

export const REPLAY_GAMES: Record<string, ReplayGame> = {
  plate: {
    day: plateDay,
    check(day, inputs) {
      const codes = decodePlate(inputs);
      if (!codes) return null;
      const p = dailyPlate(day, WEDDINGS_MADE);
      const r = plateResult(p, replayPlate(p, codes));
      return { won: r.won, score: r.score, stars: r.stars };
    },
    scoreType: "plate_daily",
    coins: () => config.gamesReward.plateDailyPlateCoins,
    limit: () => config.gamesReward.plateDailyCoinLimit,
    reason: "game_score_reward_plate",
  },
  train: {
    day: trainDay,
    check(day, inputs) {
      const codes = decodeTrain(inputs);
      if (!codes) return null;
      const s = dailyStation(day, LINES_MADE);
      const r = trainResult(s, replayTrain(s, codes));
      return { won: r.won, score: r.score, stars: r.stars };
    },
    scoreType: "train_daily",
    coins: () => config.gamesReward.trainDailyRushCoins,
    limit: () => config.gamesReward.trainDailyCoinLimit,
    reason: "game_score_reward_train",
  },
  // the nine games on the arcade kit share the day (6 AM IST) and the recording format
  bullet: {
    day: arcadeDay,
    check(day, inputs) {
      const codes = decodeBullet(inputs);
      if (!codes) return null;
      const l = bulletDaily(day, BULLET_MADE);
      const r = bulletResult(l, replayBullet(l, codes));
      return { won: r.won, score: r.score, stars: r.stars };
    },
    scoreType: "bullet_daily",
    coins: () => config.gamesReward.bulletDailyLineCoins,
    limit: () => config.gamesReward.bulletDailyCoinLimit,
    reason: "game_score_reward_bullet",
  },
  ride: {
    day: arcadeDay,
    check(day, inputs) {
      const codes = decodeRide(inputs);
      if (!codes) return null;
      const l = dailyRide(day, RIDE_MADE);
      const r = rideResult(l, replayRide(l, codes));
      return { won: r.won, score: r.score, stars: r.stars };
    },
    scoreType: "ride_daily",
    coins: () => config.gamesReward.rideDailyRideCoins,
    limit: () => config.gamesReward.rideDailyCoinLimit,
    reason: "game_score_reward_ride",
  },
  auto: {
    day: arcadeDay,
    check(day, inputs) {
      const codes = decodeAuto(inputs);
      if (!codes) return null;
      const l = dailyShift(day, AUTO_MADE);
      const r = autoResult(l, replayAuto(l, codes));
      return { won: r.won, score: r.score, stars: r.stars };
    },
    scoreType: "auto_daily",
    coins: () => config.gamesReward.autoDailyShiftCoins,
    limit: () => config.gamesReward.autoDailyCoinLimit,
    reason: "game_score_reward_auto",
  },
  park: {
    day: arcadeDay,
    check(day, inputs) {
      const codes = decodePark(inputs);
      if (!codes) return null;
      const l = dailySpot(day, PARK_MADE);
      const r = parkResult(l, replayPark(l, codes));
      return { won: r.won, score: r.score, stars: r.stars };
    },
    scoreType: "park_daily",
    coins: () => config.gamesReward.parkDailySpotCoins,
    limit: () => config.gamesReward.parkDailyCoinLimit,
    reason: "game_score_reward_park",
  },
  chai: {
    day: arcadeDay,
    check(day, inputs) {
      const codes = decodeChai(inputs);
      if (!codes) return null;
      const l = dailyRush(day, CHAI_MADE);
      const r = chaiResult(l, replayChai(l, codes));
      return { won: r.won, score: r.score, stars: r.stars };
    },
    scoreType: "chai_daily",
    coins: () => config.gamesReward.chaiDailyRushCoins,
    limit: () => config.gamesReward.chaiDailyCoinLimit,
    reason: "game_score_reward_chai",
  },
  indus: {
    day: arcadeDay,
    check(day, inputs) {
      const codes = decodeIndus(inputs);
      if (!codes) return null;
      const l = dailyPuzzle(day, INDUS_MADE);
      const r = indusResult(l, replayIndus(l, codes));
      return { won: r.won, score: r.score, stars: r.stars };
    },
    scoreType: "indus_daily",
    coins: () => config.gamesReward.indusDailyPuzzleCoins,
    limit: () => config.gamesReward.indusDailyCoinLimit,
    reason: "game_score_reward_indus",
  },
  dock: {
    day: arcadeDay,
    check(day, inputs) {
      const codes = decodeDock(inputs);
      if (!codes) return null;
      const l = dailyDocking(day, DOCK_MADE);
      const r = dockResult(l, replayDock(l, codes));
      return { won: r.won, score: r.score, stars: r.stars };
    },
    scoreType: "dock_daily",
    coins: () => config.gamesReward.dockDailyDockingCoins,
    limit: () => config.gamesReward.dockDailyCoinLimit,
    reason: "game_score_reward_dock",
  },
  rover: {
    day: arcadeDay,
    check(day, inputs) {
      const codes = decodeRover(inputs);
      if (!codes) return null;
      const l = dailyDrive(day, ROVER_MADE);
      const r = roverResult(l, replayRover(l, codes));
      return { won: r.won, score: r.score, stars: r.stars };
    },
    scoreType: "rover_daily",
    coins: () => config.gamesReward.roverDailyDriveCoins,
    limit: () => config.gamesReward.roverDailyCoinLimit,
    reason: "game_score_reward_rover",
  },
  city: {
    day: arcadeDay,
    check(day, inputs) {
      const codes = decodeCity(inputs);
      if (!codes) return null;
      const l = dailyCity(day, CITY_MADE);
      const r = cityResult(l, replayCity(l, codes));
      return { won: r.won, score: r.score, stars: r.stars };
    },
    scoreType: "city_daily",
    coins: () => config.gamesReward.cityDailyCityCoins,
    limit: () => config.gamesReward.cityDailyCoinLimit,
    reason: "game_score_reward_city",
  },
};

export interface DailyToday { day: string; mine: null | { score: number; stars: number; tries: number }; players: number; rank: number | null }

function gameOf(name: string): ReplayGame {
  const g = REPLAY_GAMES[name];
  if (!g) throw new ReplayDailyError(404, "No such daily game.");
  return g;
}

export async function getDailyToday(game: string, userId: string, nowMs = Date.now()): Promise<DailyToday> {
  const day = gameOf(game).day(nowMs);
  const row = (await pool.query<{ score: number; stars: number; tries: number }>(
    `SELECT score, stars, tries FROM replay_daily WHERE game = $1 AND user_id = $2 AND day = $3`, [game, userId, day])).rows[0];
  const players = Number((await pool.query<{ n: string }>(`SELECT COUNT(*)::text AS n FROM replay_daily WHERE game = $1 AND day = $2`, [game, day])).rows[0]?.n ?? 0);
  let rank: number | null = null;
  if (row) rank = 1 + Number((await pool.query<{ n: string }>(`SELECT COUNT(*)::text AS n FROM replay_daily WHERE game = $1 AND day = $2 AND score > $3`, [game, day, row.score])).rows[0]?.n ?? 0);
  return { day, mine: row ? { score: row.score, stars: row.stars, tries: row.tries } : null, players, rank };
}

export async function submitDaily(game: string, userId: string, day: string, inputs: string, nowMs = Date.now()) {
  const g = gameOf(game);
  if (day !== g.day(nowMs) && day !== g.day(nowMs - GRACE_MS)) throw new ReplayDailyError(409, "A new day has started. Open today's level again.");
  const r = g.check(day, inputs);
  if (!r) throw new ReplayDailyError(400, "That run can't be read.");
  if (!r.won) {
    // a run that didn't finish counts as a try, nothing more
    await pool.query(`UPDATE replay_daily SET tries = tries + 1 WHERE game = $1 AND user_id = $2 AND day = $3`, [game, userId, day]);
    return { ...(await getDailyToday(game, userId, nowMs)), won: false, score: 0, improved: false, coinsAwarded: 0, limitReached: false, balance: (await getBalance(userId)).balance };
  }
  const before = (await pool.query<{ score: number }>(`SELECT score FROM replay_daily WHERE game = $1 AND user_id = $2 AND day = $3`, [game, userId, day])).rows[0];
  await pool.query(
    `INSERT INTO replay_daily (game, user_id, day, score, stars) VALUES ($1, $2, $3, $4, $5)
       ON CONFLICT (game, user_id, day) DO UPDATE SET tries = replay_daily.tries + 1,
         stars = CASE WHEN EXCLUDED.score > replay_daily.score THEN EXCLUDED.stars ELSE replay_daily.stars END,
         best_at = CASE WHEN EXCLUDED.score > replay_daily.score THEN now() ELSE replay_daily.best_at END,
         score = GREATEST(replay_daily.score, EXCLUDED.score)`,
    [game, userId, day, r.score, r.stars]);
  const improved = !before || r.score > before.score;
  if (improved) {
    // one board row per day, replaced when the player does better
    const token = `${game}-daily:${userId}:${day}`;
    await pool.query(`DELETE FROM game_scores WHERE session_token = $1`, [token]);
    await pool.query(`INSERT INTO game_scores (user_id, game_type, score, session_token) VALUES ($1, $2, $3, $4) ON CONFLICT (session_token) DO NOTHING`, [userId, g.scoreType, r.score, token]);
  }
  let coinsAwarded = 0, limitReached = false;
  if (!before) {
    coinsAwarded = g.coins();
    const spent = await pool.query<{ total: string | null }>(
      `SELECT COALESCE(SUM(amount), 0) AS total FROM coin_transactions
        WHERE user_id = $1 AND reason LIKE $2
          AND created_at >= (date_trunc('day', now() AT TIME ZONE 'Asia/Kolkata') AT TIME ZONE 'Asia/Kolkata')`, [userId, `${g.reason}%`]);
    const left = Math.max(0, g.limit() - Number(spent.rows[0]?.total ?? 0));
    if (coinsAwarded > left) { coinsAwarded = left; limitReached = true; }
  }
  const balance = coinsAwarded > 0 ? await creditCoins(userId, coinsAwarded, `${g.reason}_daily`) : await getBalance(userId);
  logAudit(`${game}_daily_won`, { actorUserId: userId, day, score: r.score, improved, coinsAwarded }, true);
  return { ...(await getDailyToday(game, userId, nowMs)), won: true, score: r.score, improved, coinsAwarded, limitReached, balance: balance.balance };
}
