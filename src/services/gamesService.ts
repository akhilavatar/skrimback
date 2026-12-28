// -----------------------------------------------------------------------------
// src/services/gamesService.ts
//
// Real score persistence + minimal server-side validation for Discover's
// solo games (Snake, Emoji Guess). Root cause: both games run entirely
// client-side today — a score is whatever the client claims it is,
// including in Phase 15's Game Challenges, where `score_to_beat` is
// "trusted as given from the challenger" by that feature's own explicit
// design note. This file is what gives this repo a real, persisted score
// record for the first time, plus a real coin/Pulse Score reward for
// genuine gameplay (replacing the fake "500-50,000 coins per game"
// promise that had no real payout behind it — see GamesRewardConfig's
// doc comment, src/config.ts).
//
// HONEST SCOPING NOTE, same posture as gameChallengesService.ts's own:
// the anti-cheat here is a basic sanity ceiling per game type
// (gamesSchemas.ts's SCORE_SANITY_CEILING), NOT full server-authoritative
// gameplay simulation — this repo does not re-run either game's actual
// logic server-side to verify a submitted score is achievable move-by-
// move. A determined cheater capable of running a headless client could
// still submit a merely-implausible-but-under-the-ceiling score
// undetected. What IS real and load-bearing: a score can only be
// submitted once per session (a fresh POST /games/:gameType/start is
// required before every submission, and that session token is consumed
// exactly once — see claimSession below), so there is no unlimited/free
// replay of the same "proof of play."
// -----------------------------------------------------------------------------

import { randomBytes } from "node:crypto";
import { pool } from "../db/pool.js";
import { config } from "../config.js";
import { logAudit, logError } from "../logger.js";
import { pushToUser } from "../redis/userNotify.js";
import { getBalance, creditCoins } from "./coinsService.js";
import type { CoinBalance } from "./coinsService.js";
import { awardPulseScore } from "./userStatsService.js";
import { SCORE_SANITY_CEILING } from "../validators/gamesSchemas.js";
import { awaazWorldOf, betaalTreeOf, dharmaPartOf, gullyOf, mittiRegionOf, sanjRegionOf, unboundDistrictOf, plateWeddingOf, trainLineOf, ninePartOf, NINE_GAMES, scamWorldOf, teerArenaOf, vanaraKingdomOf, vanikRegionOf } from "./gameLevelsService.js";
import type { GameType } from "../validators/gamesSchemas.js";

// -----------------------------------------------------------------------------
// POST /games/:gameType/start
// -----------------------------------------------------------------------------

export interface GameSession {
  sessionToken: string;
  gameType: GameType;
  startedAt: string;
  expiresAt: string;
}

interface GameSessionStartDbRow {
  session_token: string;
  started_at: string;
  expires_at: string;
}

/** session_token is a real, high-entropy, server-generated random value (same generation convention as src/redis/qrPairing.ts's pairingToken) — a client can't simply invent one and skip the "did you actually start a session" check. */
export async function startGameSession(userId: string, gameType: GameType): Promise<GameSession> {
  const sessionToken = randomBytes(32).toString("base64url");
  const result = await pool.query<GameSessionStartDbRow>(
    `INSERT INTO game_sessions (user_id, game_type, session_token, expires_at)
     VALUES ($1, $2, $3, now() + ($4 || ' seconds')::interval)
     RETURNING session_token, started_at, expires_at`,
    [userId, gameType, sessionToken, sessionTtlFor(gameType)],
  );
  const row = result.rows[0];
  return { sessionToken: row.session_token, gameType, startedAt: row.started_at, expiresAt: row.expires_at };
}

// -----------------------------------------------------------------------------
// POST /games/:gameType/submit-score
// -----------------------------------------------------------------------------

type ClaimResult =
  | { claimed: true }
  | { claimed: false; reason: "not_found" | "forbidden" | "wrong_game_type" | "already_consumed" | "expired" };

/**
 * The actual anti-replay gate: a single atomic guarded UPDATE
 * (`WHERE ... AND consumed = false AND expires_at > now()`), never a
 * read-then-write — same "atomic, not read-then-write" discipline this
 * repo already applies to coin-wallet balance mutations
 * (coinsService.ts) and poll-vote counting (server.ts's
 * CAST_VOTE_SCRIPT). Two concurrent submissions for the same session
 * token can never both succeed: exactly one UPDATE wins, the other sees
 * `rowCount === 0` and falls through to the diagnostic-only read below
 * (which does NOT retry the claim — it only exists to report a specific,
 * honest reason for the rejection).
 */
async function claimSession(sessionToken: string, userId: string, gameType: GameType): Promise<ClaimResult> {
  const claim = await pool.query(
    `UPDATE game_sessions SET consumed = true
     WHERE session_token = $1 AND user_id = $2 AND game_type = $3 AND consumed = false AND expires_at > now()`,
    [sessionToken, userId, gameType],
  );
  if ((claim.rowCount ?? 0) > 0) return { claimed: true };

  const existing = await pool.query<{ user_id: string; game_type: GameType; consumed: boolean; expires_at: string }>(
    `SELECT user_id, game_type, consumed, expires_at FROM game_sessions WHERE session_token = $1`,
    [sessionToken],
  );
  const row = existing.rows[0];
  if (!row) return { claimed: false, reason: "not_found" };
  if (row.user_id !== userId) return { claimed: false, reason: "forbidden" };
  if (row.game_type !== gameType) return { claimed: false, reason: "wrong_game_type" };
  if (row.consumed) return { claimed: false, reason: "already_consumed" };
  return { claimed: false, reason: "expired" };
}

/**
 * Marks any still-open ('accepted', no winner yet) Game Challenge of this
 * game type as won by `userId`, wherever this real score beats that
 * challenge's `score_to_beat` — the first piece of real challenge-outcome
 * verification (see src/gameChallengesRegistry.ts's module doc comment).
 * Deliberately excludes challenges `userId` themselves created
 * (`challenger_user_id <> $1`) — a challenge is "beat MY score," so only
 * the OTHER party (whoever the challenger challenged) can win it, and
 * scoped to conversations `userId` is actually a member of (real
 * membership, not trusted from the caller). A single real score can win
 * more than one open challenge at once, by design — no reason to cap it
 * to one.
 */
async function markChallengesWonIfBeaten(userId: string, gameType: GameType, score: number): Promise<string[]> {
  const result = await pool.query<{ id: string; challenger_user_id: string }>(
    `UPDATE game_challenges
     SET winner_user_id = $1
     WHERE game_type = $2
       AND status = 'accepted'
       AND winner_user_id IS NULL
       AND challenger_user_id <> $1
       AND score_to_beat IS NOT NULL
       AND score_to_beat < $3
       AND conversation_id IN (SELECT conversation_id FROM conversation_members WHERE user_id = $1)
     RETURNING id, challenger_user_id`,
    [userId, gameType, score],
  );

  for (const row of result.rows) {
    void pushToUser(row.challenger_user_id, { type: "game-challenge-won", challengeId: row.id, winnerUserId: userId }).catch((err: unknown) => {
      logError("Failed to push game-challenge-won", {
        challengerUserId: row.challenger_user_id,
        challengeId: row.id,
        message: err instanceof Error ? err.message : String(err),
      });
    });
  }

  return result.rows.map((row) => row.id);
}

export interface GameScoreRecord {
  id: string;
  userId: string;
  gameType: GameType;
  score: number;
  createdAt: string;
}

interface GameScoreDbRow {
  id: string;
  user_id: string;
  game_type: GameType;
  score: number;
  created_at: string;
}

function mapScoreRow(row: GameScoreDbRow): GameScoreRecord {
  return { id: row.id, userId: row.user_id, gameType: row.game_type, score: row.score, createdAt: row.created_at };
}

export type SubmitScoreOutcome =
  | {
      outcome: "success";
      score: GameScoreRecord;
      coinsAwarded: number;
      balance: CoinBalance;
      pulseScore: number;
      challengesWon: string[];
      /** Improvements round 3 (GAM-I03): the short rule the result screen shows next to the coins. */
      rewardRule: string;
      /** True when the per-game coin limit cut this game's reward. */
      limitReached: boolean;
    }
  | { outcome: "invalid"; reason: string }
  | { outcome: "not_found" }
  | { outcome: "forbidden" }
  | { outcome: "conflict"; reason: "already_consumed" | "expired" };

/**
 * The one entry point every real score submission goes through. Order of
 * operations, deliberately in this sequence:
 *   1. Sanity ceiling check (cheap, no DB write yet — reject obviously
 *      fabricated scores before touching any session state).
 *   2. Atomic session claim (see claimSession above) — the real
 *      anti-replay gate.
 *   3. Persist the score row (game_scores.session_token is UNIQUE — real
 *      defense-in-depth on top of step 2, not a redundant check: even a
 *      hypothetical future bug in claimSession's atomicity would still be
 *      caught here).
 *   4. Real coin reward (creditCoins, Phase 8A) — skipped entirely for a
 *      zero-coin result (creditCoins requires a positive amount).
 *   5. Real Pulse Score award (awardPulseScore, Phase 8B) — gameplay was
 *      always meant to count toward Daily Missions/Pulse Score.
 *   6. Real challenge-outcome verification (markChallengesWonIfBeaten).
 */
/** Low round 9 (GAM-D01): the fixed coin reward for clearing a level, the same number the app shows before playing. */
export function levelCoinReward(level: number): number {
  const { levelRewardBase, levelRewardStep, maxCoinsPerSession } = config.gamesReward;
  const lvl = Math.max(1, Math.floor(level));
  return Math.min(levelRewardBase + levelRewardStep * (lvl - 1), maxCoinsPerSession);
}

/** How long a session token stays valid: Awaaz Uchhal's long levels get longer than other games. */
export function sessionTtlFor(gameType: string): number {
  return isAwaazType(gameType) ? Math.max(config.gamesSessionTtlSeconds, config.gamesAwaazSessionTtlSeconds) : config.gamesSessionTtlSeconds;
}

/** The Awaaz Uchhal score types (voice, touch, daily run, Lambi Daud endless run). */
export function isAwaazType(gameType: string): boolean {
  return gameType === "awaaz_voice" || gameType === "awaaz_touch" || gameType === "awaaz_daily" || gameType === "awaaz_endless";
}

/** The Vanara Veer score types (a level, the daily challenge level). */
export function isVanaraType(gameType: string): boolean {
  return gameType === "vanara_play" || gameType === "vanara_daily" || gameType === "vanara_speed";
}

/** The Mitti score types (a season, the daily farm, the weekly region challenge, the soil-health board). */
export function isMittiType(gameType: string): boolean {
  return gameType === "mitti_play" || gameType === "mitti_daily" || gameType === "mitti_weekly" || gameType === "mitti_soil";
}

/** The Vikram aur Betaal score types (a puzzle, the daily riddle streak, the weekly riddle). */
export function isBetaalType(gameType: string): boolean {
  return gameType === "betaal_puzzle" || gameType === "betaal_daily" || gameType === "betaal_weekly";
}
/** Score types the server scores itself when a riddle is answered: the app can't start or submit them. */
export function isServerScoredType(gameType: string): boolean {
  return gameType === "betaal_daily" || gameType === "betaal_weekly" || gameType === "dharma_chakra" || gameType === "sanj_daily" || gameType === "unbound_daily" || gameType === "unbound_weekly" || gameType === "plate_daily" || gameType === "train_daily"
    // the nine games' daily levels are replayed and written by the server
    || (nineKeyOf(gameType) !== null && gameType.endsWith("_daily"));
}

/** The Vanik score types (a scenario, the daily scenario, the weekly region challenge). */
export function isVanikType(gameType: string): boolean {
  return gameType === "vanik_play" || gameType === "vanik_daily" || gameType === "vanik_weekly";
}

/** The UPI Scam Buster score types (a round, the daily round, the weekly family challenge). */
export function isScamType(gameType: string): boolean {
  return gameType === "scam_play" || gameType === "scam_daily" || gameType === "scam_weekly";
}

/** The Dharmakshetra score types (a level, the daily trial, the weekly challenge). */
export function isDharmaType(gameType: string): boolean {
  return gameType === "dharma_play" || gameType === "dharma_daily" || gameType === "dharma_weekly";
}

/** The Sanjeevani score types (a mission, the daily outbreak, the weekly horde). */
export function isSanjType(gameType: string): boolean {
  return gameType === "sanj_play" || gameType === "sanj_daily" || gameType === "sanj_weekly";
}

/** The Shaadi Plate Stack score types (a plate, the daily plate, the weekly group challenge). */
export function isPlateType(gameType: string): boolean {
  return gameType === "plate_play" || gameType === "plate_daily" || gameType === "plate_weekly";
}
/** The Local Train Rush score types (a station, the daily rush, the weekly group challenge). */
export function isTrainType(gameType: string): boolean {
  return gameType === "train_play" || gameType === "train_daily" || gameType === "train_weekly";
}

/** The nine games: the game's key (bullet, ride, …) when gameType is one of its score types, else null. */
export function nineKeyOf(gameType: string): string | null {
  const m = /^([a-z]+)_(play|daily|weekly)$/.exec(gameType);
  return m && NINE_GAMES.some((g) => g.key === m[1]) ? m[1] : null;
}

/** The India Unbound score types (a case, the daily case, the weekly city challenge). */
export function isUnboundType(gameType: string): boolean {
  return gameType === "unbound_play" || gameType === "unbound_daily" || gameType === "unbound_weekly";
}

/** The Gully Cricket Super Over score types (an over, the daily super over, the weekly group challenge). */
export function isGullyType(gameType: string): boolean {
  return gameType === "gully_play" || gameType === "gully_daily" || gameType === "gully_weekly";
}

/** The Swayamvar Teer score types (a level, the daily shot, the weekly arena challenge). */
export function isTeerType(gameType: string): boolean {
  return gameType === "teer_play" || gameType === "teer_daily" || gameType === "teer_weekly";
}

/** Score game type -> the id its level progress is kept under (gameLevelsService.ts's LEVEL_GAMES). */
const LEVEL_PROGRESS_ID: Partial<Record<GameType, string>> = {
  snake: "snake", emoji_guess: "emoji_guess", gilli: "gilli", kancha: "kancha", lagori: "lagori",
  ludo: "ludo", snakesladders: "snakesladders", tictactoe: "tictactoe", quiz: "quiz",
  wordchain: "wordchain", bluff: "bluff", bubble: "bubbleshooter", truthdare: "truthdare",
};

export async function submitScore(
  userId: string,
  gameType: GameType,
  sessionToken: string,
  score: number,
  levelInfo: { level?: number; won?: boolean } = {},
): Promise<SubmitScoreOutcome> {
  const ceiling = SCORE_SANITY_CEILING[gameType];
  if (score > ceiling) {
    return { outcome: "invalid", reason: `Score exceeds the sanity ceiling for ${gameType} (max ${ceiling}).` };
  }

  const claim = await claimSession(sessionToken, userId, gameType);
  if (!claim.claimed) {
    if (claim.reason === "not_found") return { outcome: "not_found" };
    if (claim.reason === "forbidden") return { outcome: "forbidden" };
    if (claim.reason === "wrong_game_type") return { outcome: "invalid", reason: "This session was issued for a different game type." };
    return { outcome: "conflict", reason: claim.reason };
  }

  const scoreResult = await pool.query<GameScoreDbRow>(
    `INSERT INTO game_scores (user_id, game_type, score, session_token)
     VALUES ($1, $2, $3, $4)
     RETURNING id, user_id, game_type, score, created_at`,
    [userId, gameType, score, sessionToken],
  );
  const scoreRecord = mapScoreRow(scoreResult.rows[0]);
  // Vanara Veer: keep each player's best on each level they clear ("beat your friend")
  if (gameType === "vanara_play" && levelInfo.won === true && levelInfo.level !== undefined) {
    await saveVanaraLevelBest(userId, levelInfo.level, score);
  }

  let coinsAwarded = Math.min(score * config.gamesReward.coinsPerPoint, config.gamesReward.maxCoinsPerSession);
  let limitReached = score * config.gamesReward.coinsPerPoint > config.gamesReward.maxCoinsPerSession;
  let rewardRule = `${config.gamesReward.coinsPerPoint} coins per point, up to ${config.gamesReward.maxCoinsPerSession.toLocaleString("en-IN")} per game.`;
  // Awaaz Uchhal: levels 1 to 10,000 live in worlds of 1,000; each world keeps
  // its own progress row and its level reward starts again from level 1.
  // Vanara Veer works the same way with kingdoms of 1,000 (its daily level has no progress row).
  const awaaz = isAwaazType(gameType) && levelInfo.level !== undefined ? awaazWorldOf(levelInfo.level)
    : gameType === "vanara_play" && levelInfo.level !== undefined ? vanaraKingdomOf(levelInfo.level)
    : gameType === "mitti_play" && levelInfo.level !== undefined ? mittiRegionOf(levelInfo.level)
    : gameType === "teer_play" && levelInfo.level !== undefined ? teerArenaOf(levelInfo.level)
    : gameType === "betaal_puzzle" && levelInfo.level !== undefined ? betaalTreeOf(levelInfo.level)
    : gameType === "vanik_play" && levelInfo.level !== undefined ? vanikRegionOf(levelInfo.level)
    : gameType === "scam_play" && levelInfo.level !== undefined ? scamWorldOf(levelInfo.level)
    : gameType === "gully_play" && levelInfo.level !== undefined ? gullyOf(levelInfo.level)
    : gameType === "dharma_play" && levelInfo.level !== undefined ? dharmaPartOf(levelInfo.level)
    : gameType === "sanj_play" && levelInfo.level !== undefined ? sanjRegionOf(levelInfo.level)
    : gameType === "unbound_play" && levelInfo.level !== undefined ? unboundDistrictOf(levelInfo.level)
    : gameType === "plate_play" && levelInfo.level !== undefined ? plateWeddingOf(levelInfo.level)
    : gameType === "train_play" && levelInfo.level !== undefined ? trainLineOf(levelInfo.level)
    : nineKeyOf(gameType) && gameType.endsWith("_play") && levelInfo.level !== undefined ? ninePartOf(nineKeyOf(gameType)!, levelInfo.level) : null;
  const progressId = awaaz ? awaaz.progressId : LEVEL_PROGRESS_ID[gameType];
  const rewardLevel = awaaz ? awaaz.localLevel : levelInfo.level;
  if (levelInfo.level !== undefined && rewardLevel !== undefined && progressId) {
    // A level the player hasn't reached yet pays nothing (the phone can't skip ahead).
    const prog = await pool.query<{ highest_level: number }>(
      `SELECT highest_level FROM game_level_progress WHERE user_id = $1 AND game_type = $2`,
      [userId, progressId],
    );
    const highest = prog.rows[0]?.highest_level ?? 0;
    coinsAwarded = levelInfo.won === true && rewardLevel <= highest + 1 ? levelCoinReward(rewardLevel) : 0;
    limitReached = false;
    rewardRule = levelInfo.won === true
      ? (rewardLevel <= highest + 1 ? "Each level you clear pays coins, more for higher levels." : "Clear the levels before this one to earn coins here.")
      : "Win the level to earn its coins.";
  }
  // Mitti's soil-health board only ranks farms; seasons pay the coins.
  if (gameType === "mitti_soil") {
    coinsAwarded = 0;
    limitReached = false;
    rewardRule = "The soil board ranks how healthy your farm's soil is. Seasons pay the coins.";
  }
  // Awaaz Uchhal has 10,000 levels, so its coins have a daily limit (India day).
  // Vanara Veer has the same kind of daily limit, counted on its own.
  const daily = isAwaazType(gameType) ? { prefix: "game_score_reward_awaaz%", limit: config.gamesReward.awaazDailyCoinLimit, name: "Awaaz Uchhal" }
    : isVanaraType(gameType) ? { prefix: "game_score_reward_vanara%", limit: config.gamesReward.vanaraDailyCoinLimit, name: "Vanara Veer" }
    : isMittiType(gameType) ? { prefix: "game_score_reward_mitti%", limit: config.gamesReward.mittiDailyCoinLimit, name: "Mitti" }
    : isTeerType(gameType) ? { prefix: "game_score_reward_teer%", limit: config.gamesReward.teerDailyCoinLimit, name: "Swayamvar Teer" }
    : isBetaalType(gameType) ? { prefix: "game_score_reward_betaal%", limit: config.gamesReward.betaalDailyCoinLimit, name: "Vikram aur Betaal" }
    : isVanikType(gameType) ? { prefix: "game_score_reward_vanik%", limit: config.gamesReward.vanikDailyCoinLimit, name: "Vanik" }
    : isScamType(gameType) ? { prefix: "game_score_reward_scam%", limit: config.gamesReward.scamDailyCoinLimit, name: "UPI Scam Buster" }
    : isGullyType(gameType) ? { prefix: "game_score_reward_gully%", limit: config.gamesReward.gullyDailyCoinLimit, name: "Gully Cricket Super Over" }
    : isDharmaType(gameType) ? { prefix: "game_score_reward_dharma%", limit: config.gamesReward.dharmaDailyCoinLimit, name: "Dharmakshetra" }
    : isSanjType(gameType) ? { prefix: "game_score_reward_sanj%", limit: config.gamesReward.sanjDailyCoinLimit, name: "Sanjeevani" }
    : isUnboundType(gameType) ? { prefix: "game_score_reward_unbound%", limit: config.gamesReward.unboundDailyCoinLimit, name: "India Unbound" }
    : isPlateType(gameType) ? { prefix: "game_score_reward_plate%", limit: config.gamesReward.plateDailyCoinLimit, name: "Shaadi Plate Stack" }
    : isTrainType(gameType) ? { prefix: "game_score_reward_train%", limit: config.gamesReward.trainDailyCoinLimit, name: "Local Train Rush" }
    : nineKeyOf(gameType) ? { prefix: `game_score_reward_${nineKeyOf(gameType)}_%`, limit: (config.gamesReward as unknown as Record<string, number>)[`${nineKeyOf(gameType)}DailyCoinLimit`] ?? 2_000, name: NINE_GAMES.find((g) => g.key === nineKeyOf(gameType))!.name } : null;
  if (daily && coinsAwarded > 0) {
    const today = await pool.query<{ total: string | null }>(
      `SELECT COALESCE(SUM(amount), 0) AS total FROM coin_transactions
        WHERE user_id = $1 AND reason LIKE $2
          AND created_at >= (date_trunc('day', now() AT TIME ZONE 'Asia/Kolkata') AT TIME ZONE 'Asia/Kolkata')`,
      [userId, daily.prefix],
    );
    const left = Math.max(0, daily.limit - Number(today.rows[0]?.total ?? 0));
    if (coinsAwarded > left) {
      coinsAwarded = left;
      limitReached = true;
      rewardRule = `${daily.name} pays up to ${daily.limit.toLocaleString("en-IN")} coins a day. More tomorrow!`;
    }
  }
  const balance = coinsAwarded > 0 ? await creditCoins(userId, coinsAwarded, `game_score_reward_${gameType}`) : await getBalance(userId);

  const pulseResult = await awardPulseScore(userId, "game_played", config.gamesReward.pulseScorePoints);

  const challengesWon = await markChallengesWonIfBeaten(userId, gameType, score);

  logAudit("game_score_submitted", { actorUserId: userId, gameType, score, coinsAwarded, challengesWon }, true);

  return {
    outcome: "success",
    score: scoreRecord,
    coinsAwarded,
    balance,
    pulseScore: pulseResult.pulseScore,
    challengesWon,
    rewardRule,
    limitReached,
  };
}

// -----------------------------------------------------------------------------
// GET /games/:gameType/leaderboard
// -----------------------------------------------------------------------------

/**
 * One leaderboard row. Never carries the player's account id (it used to,
 * for the top 50 of every game, to any signed-in user). `isMe` marks the
 * caller's own row; `username` is what the app opens a profile with.
 */
export interface LeaderboardEntry {
  rank: number;
  isMe: boolean;
  hasProfile: boolean;
  displayName: string | null;
  username: string | null;
  avatarUrl: string | null;
  score: number;
  achievedAt: string;
}

interface LeaderboardDbRow {
  user_id: string;
  score: number;
  achieved_at: string;
  profile_user_id: string | null;
  display_name: string | null;
  username: string | null;
  avatar_url: string | null;
}

const DEFAULT_LEADERBOARD_LIMIT = 50;
const MAX_LEADERBOARD_LIMIT = 50;

/**
 * Real top scores — one row per DISTINCT player (that player's own best
 * score for this game type), not a raw list of every submission, so one
 * prolific player can't occupy multiple leaderboard slots. This is what
 * replaces "Beat my score! Fast reflexes" with an actually-real "score to
 * beat."
 */
export async function getLeaderboard(
  gameType: GameType,
  options: { limit?: number; offset?: number; window?: "daily" | "week" | "all" } = {},
  viewerUserId?: string,
): Promise<LeaderboardEntry[]> {
  const limit = Math.min(Math.max(options.limit ?? DEFAULT_LEADERBOARD_LIMIT, 1), MAX_LEADERBOARD_LIMIT);
  const offset = Math.max(options.offset ?? 0, 0);
  // "daily" = since the latest 6 AM India time, when the Awaaz Uchhal daily run changes.
  // "week" = since the latest Monday 6 AM India time, when the Vanara Veer weekly speed run changes.
  const since = options.window === "daily"
    ? "AND created_at >= ((date_trunc('day', (now() AT TIME ZONE 'Asia/Kolkata') - interval '6 hours') + interval '6 hours') AT TIME ZONE 'Asia/Kolkata')"
    : options.window === "week"
      ? "AND created_at >= ((date_trunc('week', (now() AT TIME ZONE 'Asia/Kolkata') - interval '6 hours') + interval '6 hours') AT TIME ZONE 'Asia/Kolkata')"
      : "";

  const result = await pool.query<LeaderboardDbRow>(
    `SELECT best.user_id, best.score, best.achieved_at,
            u.user_id AS profile_user_id, u.display_name, u.username, u.avatar_url
     FROM (
       SELECT DISTINCT ON (user_id) user_id, score, created_at AS achieved_at
       FROM game_scores
       WHERE game_type = $1 ${since}
       ORDER BY user_id, score DESC, created_at DESC
     ) best
     LEFT JOIN users u ON u.user_id = best.user_id
     ORDER BY best.score DESC, best.achieved_at ASC
     LIMIT $2 OFFSET $3`,
    [gameType, limit, offset],
  );

  return result.rows.map((row, i) => ({
    rank: offset + i + 1,
    isMe: viewerUserId !== undefined && row.user_id === viewerUserId,
    hasProfile: row.profile_user_id !== null,
    displayName: row.display_name,
    username: row.username,
    avatarUrl: row.avatar_url,
    score: row.score,
    achievedAt: row.achieved_at,
  }));
}

/**
 * Low round 9 (GAM-B25): the "Overall" board in ONE request. Each player's
 * best score in every game, added up. The app used to fetch all 13 game
 * boards on open to work this out itself. `window` keeps only scores from
 * today (India day) or the last 7 days.
 */
export async function getOverallLeaderboard(
  options: { limit?: number; window?: "today" | "week" | "all" } = {},
  viewerUserId?: string,
): Promise<LeaderboardEntry[]> {
  const limit = Math.min(Math.max(options.limit ?? DEFAULT_LEADERBOARD_LIMIT, 1), MAX_LEADERBOARD_LIMIT);
  const since =
    options.window === "today"
      ? "(date_trunc('day', now() AT TIME ZONE 'Asia/Kolkata') AT TIME ZONE 'Asia/Kolkata')"
      : options.window === "week"
        ? "now() - interval '7 days'"
        : null;
  const result = await pool.query<LeaderboardDbRow>(
    `SELECT t.user_id, t.score, t.achieved_at,
            u.user_id AS profile_user_id, u.display_name, u.username, u.avatar_url
     FROM (
       SELECT user_id, SUM(best)::int AS score, MAX(achieved_at) AS achieved_at
       FROM (
         SELECT DISTINCT ON (user_id, game_type) user_id, game_type, score AS best, created_at AS achieved_at
         FROM game_scores
         ${since ? `WHERE created_at >= ${since}` : ""}
         ORDER BY user_id, game_type, score DESC, created_at DESC
       ) b
       GROUP BY user_id
     ) t
     LEFT JOIN users u ON u.user_id = t.user_id
     ORDER BY t.score DESC, t.achieved_at ASC
     LIMIT $1`,
    [limit],
  );
  return result.rows.map((row, i) => ({
    rank: i + 1,
    isMe: viewerUserId !== undefined && row.user_id === viewerUserId,
    hasProfile: row.profile_user_id !== null,
    displayName: row.display_name,
    username: row.username,
    avatarUrl: row.avatar_url,
    score: row.score,
    achievedAt: row.achieved_at,
  }));
}

// -----------------------------------------------------------------------------
// GET /games/:gameType/my-best
// -----------------------------------------------------------------------------

/** `null` for a user with no real score submission yet — never a fabricated 0 (this repo's established "absence is a valid empty state" posture, e.g. coinsService.ts's getBalance for a fresh user). Also consulted internally by gameChallengesService.ts's createChallenge for the real, non-trusted score_to_beat. */
/** Every game's personal best for one user in one query: {gameType: best}. Games never played are omitted. */
export async function getMyBests(userId: string): Promise<Record<string, number>> {
  const result = await pool.query<{ game_type: string; best: number }>(
    `SELECT game_type, MAX(score) AS best FROM game_scores WHERE user_id = $1 GROUP BY game_type`,
    [userId],
  );
  const out: Record<string, number> = {};
  for (const row of result.rows) if (row.best !== null && row.best !== undefined) out[row.game_type] = Number(row.best);
  return out;
}

export async function getMyBest(userId: string, gameType: GameType): Promise<number | null> {
  const result = await pool.query<{ best: number | null }>(`SELECT MAX(score) AS best FROM game_scores WHERE user_id = $1 AND game_type = $2`, [
    userId,
    gameType,
  ]);
  const best = result.rows[0]?.best;
  return best === null || best === undefined ? null : Number(best);
}

/** Vanara Veer: the highest level number a best can be kept for (10 kingdoms x 1,000). */
export const VANARA_MAX_LEVEL = 10_000;

/** Keeps a player's best score on a Vanara Veer level (only a higher score replaces it). */
export async function saveVanaraLevelBest(userId: string, level: number, score: number): Promise<void> {
  const lvl = Math.floor(level);
  if (!(lvl >= 1 && lvl <= VANARA_MAX_LEVEL) || !(score >= 0)) return;
  await pool.query(
    `INSERT INTO vanara_level_bests (user_id, level, score) VALUES ($1, $2, $3)
     ON CONFLICT (user_id, level) DO UPDATE SET score = GREATEST(vanara_level_bests.score, EXCLUDED.score),
       updated_at = CASE WHEN EXCLUDED.score > vanara_level_bests.score THEN now() ELSE vanara_level_bests.updated_at END`,
    [userId, lvl, Math.floor(score)],
  );
}

export interface FriendLevelEntry { rank: number; isMe: boolean; displayName: string | null; username: string | null; avatarUrl: string | null; score: number }

/**
 * How you and the people you follow did on one Vanara Veer level: each
 * person's best, highest first (you included even if you follow nobody).
 * Only people you follow are shown, so nobody else's play is listed.
 */
export async function getVanaraLevelFriends(viewerUserId: string, level: number, limit = 20): Promise<FriendLevelEntry[]> {
  const result = await pool.query<{ user_id: string; score: number; display_name: string | null; username: string | null; avatar_url: string | null }>(
    `SELECT b.user_id, b.score, u.display_name, u.username, u.avatar_url
       FROM vanara_level_bests b
       LEFT JOIN users u ON u.user_id = b.user_id
      WHERE b.level = $2
        AND (b.user_id = $1 OR b.user_id IN (SELECT followee_id FROM follows WHERE follower_id = $1))
      ORDER BY b.score DESC, b.updated_at ASC
      LIMIT $3`,
    [viewerUserId, Math.floor(level), Math.min(Math.max(limit, 1), 50)],
  );
  return result.rows.map((r, i) => ({ rank: i + 1, isMe: r.user_id === viewerUserId, displayName: r.display_name, username: r.username, avatarUrl: r.avatar_url, score: r.score }));
}
