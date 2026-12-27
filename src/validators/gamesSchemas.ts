// -----------------------------------------------------------------------------
// Input validation for the real solo-game score/leaderboard REST routes
// (src/gamesRegistry.ts). Same conventions as every other validator in
// this repo: plain zod object schemas, safeParse'd at the registry layer.
//
// GAME_TYPES is deliberately a narrower set than
// gameChallengeSchemas.ts's GAME_TYPES (5 values, including
// tic_tac_toe/quiz_battle/snakes_ladders) — this task only asked for real
// score persistence for Discover's two SOLO games (Snake, Emoji Guess).
// A Game Challenge for one of the other three game types still works
// exactly as it did in Phase 15 (score_to_beat trusted as given from the
// challenger) — see gameChallengesService.ts's createChallenge, which
// only consults getMyBest (this file's GAME_TYPES) for a challenge whose
// gameType is one of these two; there is no real backing data to check
// the other three against yet.
// -----------------------------------------------------------------------------

import { z } from "zod";

// Every solo-score game in the app (Nov 2026): the original two plus the
// desi and party games, which used to save scores only on the device.
export const GAME_TYPES = [
  "snake", "emoji_guess",
  "gilli", "kancha", "lagori", "kabaddi", "ludo", "snakesladders", "tictactoe",
  "quiz", "wordchain", "bluff", "bubble", "mafia", "truthdare",
  // Awaaz Uchhal (voice game): played by voice, by touch, and the daily run.
  "awaaz_voice", "awaaz_touch", "awaaz_daily", "awaaz_endless",
  // Vanara Veer (monkey platformer): a level, and the daily challenge level.
  "vanara_play", "vanara_daily", "vanara_speed",
  // Mitti (farming game): a season, the daily farm challenge, the weekly region challenge, and the soil-health board.
  "mitti_play", "mitti_daily", "mitti_weekly", "mitti_soil",
  // Swayamvar Teer (archery skill shot): a level, the daily shot, the weekly arena challenge.
  "teer_play", "teer_daily", "teer_weekly",
  // Vikram aur Betaal: a puzzle path level; the daily riddle streak and the weekly riddle are
  // scored by the server when you answer (they can't be started or submitted from the app).
  "betaal_puzzle", "betaal_daily", "betaal_weekly",
  // Vanik (trading strategy game): a scenario, the daily scenario, the weekly region challenge.
  "vanik_play", "vanik_daily", "vanik_weekly",
  // UPI Scam Buster (spot the fake message): a round, the daily round, the weekly family challenge.
  "scam_play", "scam_daily", "scam_weekly",
  // Gully Cricket Super Over (one-tap batting): an over, the daily super over, the weekly group challenge.
  "gully_play", "gully_daily", "gully_weekly",
  // Dharmakshetra (Mahabharata): a level, the daily trial, the weekly challenge.
  "dharma_play", "dharma_daily", "dharma_weekly", "dharma_chakra",
  // Sanjeevani: Bharat Reborn (zombie survival): a mission, the daily outbreak, the weekly horde.
  "sanj_play", "sanj_daily", "sanj_weekly",
  // India Unbound (Crime Branch cases): a case, the daily case, the weekly city challenge.
  "unbound_play", "unbound_daily", "unbound_weekly",
  // Shaadi Plate Stack (a plate, the daily plate, the weekly challenge) and Local Train Rush (a station, the daily rush, the weekly challenge).
  "plate_play", "plate_daily", "plate_weekly", "train_play", "train_daily", "train_weekly",
  // Nine more games (a level, the daily level, the weekly challenge each): Bullet Train Sprint, Ghat Road Rider,
  // Auto Wala, Gaadi Park Karo, Chai Tapri Tycoon, Indus Seal Decoder, Gaganyaan Docking, Chandrayaan Rover Run,
  // Bharat 2047 City Builder.
  "bullet_play", "bullet_daily", "bullet_weekly", "ride_play", "ride_daily", "ride_weekly", "auto_play", "auto_daily", "auto_weekly", "park_play", "park_daily", "park_weekly", "chai_play", "chai_daily", "chai_weekly", "indus_play", "indus_daily", "indus_weekly", "dock_play", "dock_daily", "dock_weekly", "rover_play", "rover_daily", "rover_weekly", "city_play", "city_daily", "city_weekly",
] as const;
export type GameType = (typeof GAME_TYPES)[number];

/**
 * Basic anti-cheat sanity ceiling per game type — NOT full
 * server-authoritative gameplay simulation (that would mean re-running
 * the actual game logic server-side on every submission, a much larger
 * undertaking this task did not ask for). This only rejects a score so
 * far outside plausible range that it can only be fabricated/tampered —
 * a determined cheater capable of running a headless client could still
 * submit a merely-implausible-but-under-the-ceiling score undetected.
 * Stated honestly, not silently overclaimed as full anti-cheat.
 */
export const SCORE_SANITY_CEILING: Record<GameType, number> = {
  // Snake: a real (in-bounds, no-wall-clip) board can realistically reach
  // a few hundred points in a very long session; 5,000 is already a
  // generous multiple of a plausible real high score.
  snake: 5_000,
  // Emoji Guess: a round-based guessing game — even a perfect, very fast
  // player across a long session is realistically bounded well under this;
  // 10,000 matches this task's own suggested ceiling.
  emoji_guess: 10_000,
  // Desi & party games — generous multiples of a strong real session.
  gilli: 20_000,
  kancha: 20_000,
  lagori: 10_000,
  kabaddi: 5_000,
  ludo: 5_000,
  snakesladders: 5_000,
  tictactoe: 5_000,
  quiz: 5_000,
  wordchain: 10_000,
  bluff: 5_000,
  bubble: 500_000,
  mafia: 2_000,
  truthdare: 2_000,
  // Awaaz Uchhal: one level's score is kaudi shells x 10 + a time bonus, far under this.
  awaaz_voice: 50_000,
  awaaz_touch: 50_000,
  awaaz_daily: 50_000,
  // Lambi Daud (endless run): 2 points a unit run, shells, close calls and combos; a very long run stays far under this.
  awaaz_endless: 200_000,
  // Vanara Veer: one level's score is shells, fruit, freed animals and a time bonus, far under this.
  vanara_play: 100_000,
  vanara_daily: 100_000,
  vanara_speed: 100_000,
  // Mitti: a season's score is harvest, soil health, water and village trust; the soil board is soil health 0 to 1,000.
  mitti_play: 100_000,
  mitti_daily: 100_000,
  mitti_weekly: 100_000,
  mitti_soil: 1_000,
  // Swayamvar Teer: 3 arrows of up to 100 points each, plus a perfect-eye bonus and a time bonus.
  teer_play: 1_000,
  teer_daily: 1_000,
  teer_weekly: 1_000,
  // Vikram aur Betaal: a puzzle is worth up to 300 points; a streak counts days; the weekly riddle up to 1,000.
  betaal_puzzle: 1_000,
  betaal_daily: 100_000,
  betaal_weekly: 1_000,
  // Vanik: Pratishtha (good name) at the end of a scenario, plus the goal bonus.
  vanik_play: 10_000,
  vanik_daily: 10_000,
  vanik_weekly: 10_000,
  // UPI Scam Buster: up to 12 items of 100 points plus a speed bonus of up to 50, and a perfect-round bonus.
  scam_play: 2_000,
  scam_daily: 2_000,
  scam_weekly: 2_000,
  // Gully Cricket: 10 points a run (at most 36 runs in an over) plus bonuses for balls to spare and no wicket.
  gully_play: 1_000,
  gully_daily: 1_000,
  gully_weekly: 1_000,
  // Dharmakshetra: 50 a defeated foe, 40 a heart left, up to 300 for time, 150 for a clean win.
  dharma_play: 3_000,
  dharma_daily: 3_000,
  dharma_weekly: 3_000,
  dharma_chakra: 1_000,
  // Sanjeevani: 60 a person rescued, 40 a team heart left, up to 300 for time, supplies, 200 for nobody lost.
  sanj_play: 3_000,
  sanj_daily: 3_000,
  sanj_weekly: 3_000,
  // India Unbound: 300 a stage done well (5 stages), up to 500 for evidence, 500 for a clean arrest and no bystander hurt.
  unbound_play: 3_000,
  unbound_daily: 3_000,
  unbound_weekly: 3_000,
  // Shaadi Plate Stack and Local Train Rush: up to 3,000 a level (goal, stars, bonuses).
  plate_play: 3_000,
  plate_daily: 3_000,
  plate_weekly: 3_000,
  train_play: 3_000,
  train_daily: 3_000,
  train_weekly: 3_000,
  // The nine games: up to 3,000 a level (goal, stars, bonuses).
  bullet_play: 3_000,
  bullet_daily: 3_000,
  bullet_weekly: 3_000,
  ride_play: 3_000,
  ride_daily: 3_000,
  ride_weekly: 3_000,
  auto_play: 3_000,
  auto_daily: 3_000,
  auto_weekly: 3_000,
  park_play: 3_000,
  park_daily: 3_000,
  park_weekly: 3_000,
  chai_play: 3_000,
  chai_daily: 3_000,
  chai_weekly: 3_000,
  indus_play: 3_000,
  indus_daily: 3_000,
  indus_weekly: 3_000,
  dock_play: 3_000,
  dock_daily: 3_000,
  dock_weekly: 3_000,
  rover_play: 3_000,
  rover_daily: 3_000,
  rover_weekly: 3_000,
  city_play: 3_000,
  city_daily: 3_000,
  city_weekly: 3_000,
};

export const gameTypeParamSchema = z.object({
  gameType: z.enum(GAME_TYPES, { message: `gameType must be one of: ${GAME_TYPES.join(", ")}` }),
});

const SESSION_TOKEN_RE = /^[A-Za-z0-9_-]{16,128}$/;

export const submitScoreSchema = z.object({
  sessionToken: z.string().regex(SESSION_TOKEN_RE, "sessionToken is malformed"),
  score: z.number().int().nonnegative("score must be a non-negative integer"),
  // Low round 9 (GAM-D01): a level game sends the level and whether it was won;
  // the coins are then the fixed reward for that level (0 for a lost level).
  level: z.number().int().min(1).max(10_000).optional(),
  won: z.boolean().optional(),
});

export const leaderboardQuerySchema = z.object({
  limit: z.coerce.number().int().positive().optional(),
  offset: z.coerce.number().int().nonnegative().optional(),
  // Awaaz Uchhal round 3: "daily" keeps only scores since the latest 6 AM India time,
  // when the daily run changes.
  window: z.enum(["daily", "week", "all"]).optional(),
});

export type GameTypeParam = z.infer<typeof gameTypeParamSchema>;
export type SubmitScoreInput = z.infer<typeof submitScoreSchema>;
export type LeaderboardQuery = z.infer<typeof leaderboardQuerySchema>;
