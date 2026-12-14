// -----------------------------------------------------------------------------
// src/services/gameLevelsService.ts — level progress for level-based games.
//
// Bubble Shooter, Snake and Lagori each have 10,000 levels generated on the phone
// from the level number. The server only remembers how far each player got and their
// stars, so progress survives a new phone / reinstall. A player can only
// finish the level right after their highest one (no skipping ahead).
// -----------------------------------------------------------------------------
import { pool } from "../db/pool.js";

export const LEVEL_GAMES: Record<string, { maxLevel: number }> = {
  bubbleshooter: { maxLevel: 10_000 },
  snake: { maxLevel: 10_000 },
  lagori: { maxLevel: 10_000 },
  kancha: { maxLevel: 10_000 },
  gilli: { maxLevel: 10_000 },
  wordchain: { maxLevel: 10_000 },
  snakesladders: { maxLevel: 10_000 },
  ludo: { maxLevel: 10_000 },
  tictactoe: { maxLevel: 10_000 },
  quiz: { maxLevel: 10_000 },
  emoji_guess: { maxLevel: 10_000 },
  bluff: { maxLevel: 10_000 },
  truthdare: { maxLevel: 10_000 },
};

export class LevelError extends Error {
  constructor(public status: number, message: string) { super(message); }
}

export interface LevelProgress { gameType: string; highestLevel: number; stars: string; totalStars: number; bestScore: number; maxLevel: number }

function view(gameType: string, row?: { highest_level: number; stars: string; total_stars: number; best_score: number }): LevelProgress {
  return {
    gameType, maxLevel: LEVEL_GAMES[gameType].maxLevel,
    highestLevel: row?.highest_level ?? 0, stars: row?.stars ?? "", totalStars: row?.total_stars ?? 0, bestScore: row?.best_score ?? 0,
  };
}

export async function getProgress(userId: string, gameType: string): Promise<LevelProgress> {
  const r = await pool.query(`SELECT highest_level, stars, total_stars, best_score FROM game_level_progress WHERE user_id=$1 AND game_type=$2`, [userId, gameType]);
  return view(gameType, r.rows[0]);
}

/** Record a finished level. Stars only ever go up; highest level only ever goes up. */
export async function completeLevel(userId: string, gameType: string, level: number, stars: number, score: number): Promise<LevelProgress> {
  const game = LEVEL_GAMES[gameType];
  if (!game) throw new LevelError(404, "Unknown game.");
  if (!Number.isInteger(level) || level < 1 || level > game.maxLevel) throw new LevelError(400, "Invalid level.");
  if (![1, 2, 3].includes(stars)) throw new LevelError(400, "Invalid stars.");
  const client = await pool.connect();
  try {
    await client.query("BEGIN");
    await client.query(`INSERT INTO game_level_progress (user_id, game_type) VALUES ($1,$2) ON CONFLICT DO NOTHING`, [userId, gameType]);
    const cur = (await client.query(`SELECT highest_level, stars, best_score FROM game_level_progress WHERE user_id=$1 AND game_type=$2 FOR UPDATE`, [userId, gameType])).rows[0];
    if (level > cur.highest_level + 1) {
      await client.query("ROLLBACK");
      throw new LevelError(409, `Finish level ${cur.highest_level + 1} first.`);
    }
    const s = (cur.stars as string).padEnd(level, "0").split("");
    s[level - 1] = String(Math.max(Number(s[level - 1]) || 0, stars));
    const packed = s.join("");
    const total = s.reduce((t, ch) => t + Number(ch), 0);
    const r = await client.query(
      `UPDATE game_level_progress SET highest_level=GREATEST(highest_level,$3), stars=$4, total_stars=$5,
         best_score=GREATEST(best_score,$6), updated_at=now()
       WHERE user_id=$1 AND game_type=$2 RETURNING highest_level, stars, total_stars, best_score`,
      [userId, gameType, level, packed, total, Math.max(0, Math.min(10_000_000, Math.floor(score || 0)))]);
    await client.query("COMMIT");
    return view(gameType, r.rows[0]);
  } catch (e) {
    await client.query("ROLLBACK").catch(() => {});
    throw e;
  } finally {
    client.release();
  }
}

// ---------------------------------------------------------------------------
// A half-played level (continue later on any phone). The state is the phone's
// own JSON; the server only checks it is a small JSON object and that the
// level is one the player has unlocked.
// ---------------------------------------------------------------------------
export const MAX_SAVE_CHARS = 8_000;
export interface LevelSave { level: number; state: unknown; updatedAt: string }

export async function getSave(userId: string, gameType: string): Promise<LevelSave | null> {
  const r = await pool.query(`SELECT level, state, updated_at FROM game_level_saves WHERE user_id=$1 AND game_type=$2`, [userId, gameType]);
  const row = r.rows[0];
  if (!row) return null;
  let state: unknown = null;
  try { state = JSON.parse(row.state); } catch { return null; }
  return { level: row.level, state, updatedAt: new Date(row.updated_at).toISOString() };
}

export async function putSave(userId: string, gameType: string, level: number, state: unknown): Promise<void> {
  const game = LEVEL_GAMES[gameType];
  if (!game) throw new LevelError(404, "Unknown game.");
  if (!Number.isInteger(level) || level < 1 || level > game.maxLevel) throw new LevelError(400, "Invalid level.");
  if (!state || typeof state !== "object" || Array.isArray(state)) throw new LevelError(400, "Invalid state.");
  const text = JSON.stringify(state);
  if (text.length > MAX_SAVE_CHARS) throw new LevelError(413, "Saved game is too big.");
  const p = await getProgress(userId, gameType);
  if (level > p.highestLevel + 1) throw new LevelError(409, `Finish level ${p.highestLevel + 1} first.`);
  await pool.query(
    `INSERT INTO game_level_saves (user_id, game_type, level, state, updated_at) VALUES ($1,$2,$3,$4,now())
     ON CONFLICT (user_id, game_type) DO UPDATE SET level=EXCLUDED.level, state=EXCLUDED.state, updated_at=now()`,
    [userId, gameType, level, text]);
}

export async function clearSave(userId: string, gameType: string): Promise<void> {
  await pool.query(`DELETE FROM game_level_saves WHERE user_id=$1 AND game_type=$2`, [userId, gameType]);
}
