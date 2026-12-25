// -----------------------------------------------------------------------------
// src/services/gameLevelsService.ts — level progress for level-based games.
//
// Bubble Shooter, Snake and Lagori each have 10,000 levels generated on the phone
// from the level number. The server only remembers how far each player got and their
// stars, so progress survives a new phone / reinstall. A player can only
// finish the level right after their highest one (no skipping ahead).
// -----------------------------------------------------------------------------
import { pool } from "../db/pool.js";
import { logAudit } from "../logger.js";

/** The most a single level's score can count for; a higher score is kept out of "best score". */
export const LEVEL_SCORE_CEILING = 1_000_000;
/** A new level finished this soon after the last one, with a score, is treated as suspicious (score not counted). */
export const MIN_SECONDS_BETWEEN_NEW_LEVELS = 3;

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
  // Awaaz Uchhal: 10 worlds of 1,000 levels, one progress row per world.
  ...Object.fromEntries(Array.from({ length: 10 }, (_, i) => [`awaaz_w${i + 1}`, { maxLevel: 1_000 }])),
  // Vanara Veer: 10 kingdoms of 1,000 levels, one progress row per kingdom.
  ...Object.fromEntries(Array.from({ length: 10 }, (_, i) => [`vanara_k${i + 1}`, { maxLevel: 1_000 }])),
  // Mitti: 10 regions of 1,000 seasons, one progress row per region.
  ...Object.fromEntries(Array.from({ length: 10 }, (_, i) => [`mitti_r${i + 1}`, { maxLevel: 1_000 }])),
  // Swayamvar Teer: 10 arenas of 1,000 levels, one progress row per arena.
  ...Object.fromEntries(Array.from({ length: 10 }, (_, i) => [`teer_a${i + 1}`, { maxLevel: 1_000 }])),
  // Vikram aur Betaal: 10 trees of 1,000 puzzles, one progress row per tree.
  ...Object.fromEntries(Array.from({ length: 10 }, (_, i) => [`betaal_t${i + 1}`, { maxLevel: 1_000 }])),
  // Vanik: 10 regions of 1,000 scenarios, one progress row per region.
  ...Object.fromEntries(Array.from({ length: 10 }, (_, i) => [`vanik_r${i + 1}`, { maxLevel: 1_000 }])),
  // UPI Scam Buster: 10 worlds of 1,000 rounds, one progress row per world.
  ...Object.fromEntries(Array.from({ length: 10 }, (_, i) => [`scam_w${i + 1}`, { maxLevel: 1_000 }])),
  // Gully Cricket Super Over: 10 gullies of 1,000 overs, one progress row per gully.
  ...Object.fromEntries(Array.from({ length: 10 }, (_, i) => [`gully_g${i + 1}`, { maxLevel: 1_000 }])),
  // Dharmakshetra (Mahabharata): 10 parts of 1,000 levels, one progress row per part.
  ...Object.fromEntries(Array.from({ length: 10 }, (_, i) => [`dharma_p${i + 1}`, { maxLevel: 1_000 }])),
  // Sanjeevani: Bharat Reborn: 10 regions of 1,000 missions, one progress row per region.
  ...Object.fromEntries(Array.from({ length: 10 }, (_, i) => [`sanj_r${i + 1}`, { maxLevel: 1_000 }])),
  // India Unbound: 10 districts of 1,000 cases, one progress row (and one mid-case save) per district.
  ...Object.fromEntries(Array.from({ length: 10 }, (_, i) => [`unbound_d${i + 1}`, { maxLevel: 1_000 }])),
  // Shaadi Plate Stack: 10 weddings of 1,000 plates; Local Train Rush: 10 lines of 1,000 stations.
  ...Object.fromEntries(Array.from({ length: 10 }, (_, i) => [`plate_w${i + 1}`, { maxLevel: 1_000 }])),
  ...Object.fromEntries(Array.from({ length: 10 }, (_, i) => [`train_l${i + 1}`, { maxLevel: 1_000 }])),
  // The nine games: 10 parts of 1,000 levels each, one progress row per part.
  ...Object.fromEntries(Array.from({ length: 10 }, (_, i) => [`bullet_l${i + 1}`, { maxLevel: 1_000 }])),
  ...Object.fromEntries(Array.from({ length: 10 }, (_, i) => [`ride_r${i + 1}`, { maxLevel: 1_000 }])),
  ...Object.fromEntries(Array.from({ length: 10 }, (_, i) => [`auto_c${i + 1}`, { maxLevel: 1_000 }])),
  ...Object.fromEntries(Array.from({ length: 10 }, (_, i) => [`park_p${i + 1}`, { maxLevel: 1_000 }])),
  ...Object.fromEntries(Array.from({ length: 10 }, (_, i) => [`chai_c${i + 1}`, { maxLevel: 1_000 }])),
  ...Object.fromEntries(Array.from({ length: 10 }, (_, i) => [`indus_w${i + 1}`, { maxLevel: 1_000 }])),
  ...Object.fromEntries(Array.from({ length: 10 }, (_, i) => [`dock_m${i + 1}`, { maxLevel: 1_000 }])),
  ...Object.fromEntries(Array.from({ length: 10 }, (_, i) => [`rover_r${i + 1}`, { maxLevel: 1_000 }])),
  ...Object.fromEntries(Array.from({ length: 10 }, (_, i) => [`city_r${i + 1}`, { maxLevel: 1_000 }])),
  // Bharat 2047 City Builder round 4: your free city, kept as a save (level 1) so it follows you to a new phone. No score, no coins.
  city_free: { maxLevel: 1 },
};

/** Awaaz Uchhal: levels 1 to 10,000 in worlds of 1,000. */
export const AWAAZ_WORLD_SIZE = 1_000;
export const AWAAZ_WORLDS = 10;
/** A world opens once the player has cleared this many levels of the world before it. */
export const AWAAZ_UNLOCK_AFTER = 100;
/** Overall level (1 to 10,000) -> its world's progress id and the level inside that world. */
export function awaazWorldOf(level: number): { progressId: string; world: number; localLevel: number } {
  const world = Math.min(AWAAZ_WORLDS, Math.max(1, Math.ceil(level / AWAAZ_WORLD_SIZE)));
  return { progressId: `awaaz_w${world}`, world, localLevel: level - (world - 1) * AWAAZ_WORLD_SIZE };
}
/** Awaaz Uchhal world number of a progress id, or 0 when it isn't one. */
function awaazWorldNumber(gameType: string): number {
  const m = /^awaaz_w(\d+)$/.exec(gameType);
  return m ? Number(m[1]) : 0;
}

/** Vanara Veer: levels 1 to 10,000 in kingdoms of 1,000; a kingdom opens after level 100 of the one before. */
export const VANARA_KINGDOM_SIZE = 1_000;
export const VANARA_KINGDOMS = 10;
export const VANARA_UNLOCK_AFTER = 100;
/** Overall level (1 to 10,000) -> its kingdom's progress id and the level inside that kingdom. */
export function vanaraKingdomOf(level: number): { progressId: string; kingdom: number; localLevel: number } {
  const kingdom = Math.min(VANARA_KINGDOMS, Math.max(1, Math.ceil(level / VANARA_KINGDOM_SIZE)));
  return { progressId: `vanara_k${kingdom}`, kingdom, localLevel: level - (kingdom - 1) * VANARA_KINGDOM_SIZE };
}
function vanaraKingdomNumber(gameType: string): number {
  const m = /^vanara_k(\d+)$/.exec(gameType);
  return m ? Number(m[1]) : 0;
}

/** Mitti: seasons 1 to 10,000 in regions of 1,000; a region opens after season 100 of the one before. */
export const MITTI_REGION_SIZE = 1_000;
export const MITTI_REGIONS = 10;
export const MITTI_UNLOCK_AFTER = 100;
/** Overall season (1 to 10,000) -> its region's progress id and the season inside that region. */
export function mittiRegionOf(level: number): { progressId: string; region: number; localLevel: number } {
  const region = Math.min(MITTI_REGIONS, Math.max(1, Math.ceil(level / MITTI_REGION_SIZE)));
  return { progressId: `mitti_r${region}`, region, localLevel: level - (region - 1) * MITTI_REGION_SIZE };
}
function mittiRegionNumber(gameType: string): number {
  const m = /^mitti_r(\d+)$/.exec(gameType);
  return m ? Number(m[1]) : 0;
}

/** Swayamvar Teer: levels 1 to 10,000 in arenas of 1,000; an arena opens after level 100 of the one before. */
export const TEER_ARENA_SIZE = 1_000;
export const TEER_ARENAS = 10;
export const TEER_UNLOCK_AFTER = 100;
/** Overall level (1 to 10,000) -> its arena's progress id and the level inside that arena. */
export function teerArenaOf(level: number): { progressId: string; arena: number; localLevel: number } {
  const arena = Math.min(TEER_ARENAS, Math.max(1, Math.ceil(level / TEER_ARENA_SIZE)));
  return { progressId: `teer_a${arena}`, arena, localLevel: level - (arena - 1) * TEER_ARENA_SIZE };
}
/** Vikram aur Betaal: puzzles 1 to 10,000 in trees of 1,000; a tree opens after puzzle 100 of the one before. */
export const BETAAL_TREE_SIZE = 1_000;
export const BETAAL_TREES = 10;
export const BETAAL_UNLOCK_AFTER = 100;
/** Overall puzzle (1 to 10,000) -> its tree's progress id and the puzzle inside that tree. */
export function betaalTreeOf(level: number): { progressId: string; tree: number; localLevel: number } {
  const tree = Math.min(BETAAL_TREES, Math.max(1, Math.ceil(level / BETAAL_TREE_SIZE)));
  return { progressId: `betaal_t${tree}`, tree, localLevel: level - (tree - 1) * BETAAL_TREE_SIZE };
}
function betaalTreeNumber(gameType: string): number {
  const m = /^betaal_t(\d+)$/.exec(gameType);
  return m ? Number(m[1]) : 0;
}

/** Vanik: scenarios 1 to 10,000 in regions of 1,000; a region opens after scenario 100 of the one before. */
export const VANIK_REGION_SIZE = 1_000;
export const VANIK_REGIONS = 10;
export const VANIK_UNLOCK_AFTER = 100;
/** Overall scenario (1 to 10,000) -> its region's progress id and the scenario inside that region. */
export function vanikRegionOf(level: number): { progressId: string; region: number; localLevel: number } {
  const region = Math.min(VANIK_REGIONS, Math.max(1, Math.ceil(level / VANIK_REGION_SIZE)));
  return { progressId: `vanik_r${region}`, region, localLevel: level - (region - 1) * VANIK_REGION_SIZE };
}
function vanikRegionNumber(gameType: string): number {
  const m = /^vanik_r(\d+)$/.exec(gameType);
  return m ? Number(m[1]) : 0;
}

/** UPI Scam Buster: rounds 1 to 10,000 in worlds of 1,000; a world opens after round 100 of the one before. */
export const SCAM_WORLD_SIZE = 1_000;
export const SCAM_WORLDS = 10;
export const SCAM_UNLOCK_AFTER = 100;
/** Overall round (1 to 10,000) -> its world's progress id and the round inside that world. */
export function scamWorldOf(level: number): { progressId: string; world: number; localLevel: number } {
  const world = Math.min(SCAM_WORLDS, Math.max(1, Math.ceil(level / SCAM_WORLD_SIZE)));
  return { progressId: `scam_w${world}`, world, localLevel: level - (world - 1) * SCAM_WORLD_SIZE };
}
function scamWorldNumber(gameType: string): number {
  const m = /^scam_w(\d+)$/.exec(gameType);
  return m ? Number(m[1]) : 0;
}

/** Gully Cricket: overs 1 to 10,000 in gullies of 1,000; a gully opens after over 100 of the one before. */
export const GULLY_SIZE = 1_000;
export const GULLIES = 10;
export const GULLY_UNLOCK_AFTER = 100;
/** Overall over (1 to 10,000) -> its gully's progress id and the over inside that gully. */
export function gullyOf(level: number): { progressId: string; gully: number; localLevel: number } {
  const gully = Math.min(GULLIES, Math.max(1, Math.ceil(level / GULLY_SIZE)));
  return { progressId: `gully_g${gully}`, gully, localLevel: level - (gully - 1) * GULLY_SIZE };
}
function gullyNumber(gameType: string): number {
  const m = /^gully_g(\d+)$/.exec(gameType);
  return m ? Number(m[1]) : 0;
}

/** Dharmakshetra: levels 1 to 10,000 in parts of 1,000; a part opens after level 100 of the one before. */
export const DHARMA_PART_SIZE = 1_000;
export const DHARMA_PARTS = 10;
export const DHARMA_UNLOCK_AFTER = 100;
/** Overall level (1 to 10,000) -> its part's progress id and the level inside that part. */
export function dharmaPartOf(level: number): { progressId: string; part: number; localLevel: number } {
  const part = Math.min(DHARMA_PARTS, Math.max(1, Math.ceil(level / DHARMA_PART_SIZE)));
  return { progressId: `dharma_p${part}`, part, localLevel: level - (part - 1) * DHARMA_PART_SIZE };
}
function dharmaPartNumber(gameType: string): number {
  const m = /^dharma_p(\d+)$/.exec(gameType);
  return m ? Number(m[1]) : 0;
}

/** Sanjeevani: missions 1 to 10,000 in regions of 1,000; a region opens after mission 100 of the one before. */
export const SANJ_REGION_SIZE = 1_000;
export const SANJ_REGIONS = 10;
export const SANJ_UNLOCK_AFTER = 100;
/** Overall mission (1 to 10,000) -> its region's progress id and the mission inside that region. */
export function sanjRegionOf(level: number): { progressId: string; region: number; localLevel: number } {
  const region = Math.min(SANJ_REGIONS, Math.max(1, Math.ceil(level / SANJ_REGION_SIZE)));
  return { progressId: `sanj_r${region}`, region, localLevel: level - (region - 1) * SANJ_REGION_SIZE };
}
function sanjRegionNumber(gameType: string): number {
  const m = /^sanj_r(\d+)$/.exec(gameType);
  return m ? Number(m[1]) : 0;
}

/** India Unbound: cases 1 to 10,000 in districts of 1,000; a district opens after case 20 of the one before (cases take 15 to 30 minutes). */
export const UNBOUND_DISTRICT_SIZE = 1_000;
export const UNBOUND_DISTRICTS = 10;
export const UNBOUND_UNLOCK_AFTER = 20;
/** Overall case (1 to 10,000) -> its district's progress id and the case inside that district. */
export function unboundDistrictOf(level: number): { progressId: string; district: number; localLevel: number } {
  const district = Math.min(UNBOUND_DISTRICTS, Math.max(1, Math.ceil(level / UNBOUND_DISTRICT_SIZE)));
  return { progressId: `unbound_d${district}`, district, localLevel: level - (district - 1) * UNBOUND_DISTRICT_SIZE };
}
function unboundDistrictNumber(gameType: string): number {
  const m = /^unbound_d(\d+)$/.exec(gameType);
  return m ? Number(m[1]) : 0;
}

/** Shaadi Plate Stack: plates 1 to 10,000 in weddings of 1,000; a wedding opens after plate 100 of the one before. */
export const PLATE_SIZE = 1_000;
export const PLATE_UNLOCK_AFTER = 100;
export function plateWeddingOf(level: number): { progressId: string; wedding: number; localLevel: number } {
  const wedding = Math.min(10, Math.max(1, Math.ceil(level / PLATE_SIZE)));
  return { progressId: `plate_w${wedding}`, wedding, localLevel: level - (wedding - 1) * PLATE_SIZE };
}
/** Local Train Rush: stations 1 to 10,000 in lines of 1,000; a line opens after station 100 of the one before. */
export const TRAIN_SIZE = 1_000;
export const TRAIN_UNLOCK_AFTER = 100;
export function trainLineOf(level: number): { progressId: string; line: number; localLevel: number } {
  const line = Math.min(10, Math.max(1, Math.ceil(level / TRAIN_SIZE)));
  return { progressId: `train_l${line}`, line, localLevel: level - (line - 1) * TRAIN_SIZE };
}
/**
 * The nine games: each has 10 parts (lines, routes, cities, places, worlds,
 * missions, regions) of 1,000 levels, and a part opens after level 100 of the
 * one before. key is the score type's start (bullet_play), part the progress
 * row's start (bullet_l1 … bullet_l10).
 */
export const NINE_GAMES = [
  { key: "bullet", part: "bullet_l", name: "Bullet Train Sprint", word: "station" },
  { key: "ride", part: "ride_r", name: "Ghat Road Rider", word: "ride" },
  { key: "auto", part: "auto_c", name: "Auto Wala", word: "trip" },
  { key: "park", part: "park_p", name: "Gaadi Park Karo", word: "parking spot" },
  { key: "chai", part: "chai_c", name: "Chai Tapri Tycoon", word: "rush hour" },
  { key: "indus", part: "indus_w", name: "Indus Seal Decoder", word: "puzzle" },
  { key: "dock", part: "dock_m", name: "Gaganyaan Docking", word: "docking" },
  { key: "rover", part: "rover_r", name: "Chandrayaan Rover Run", word: "drive" },
  { key: "city", part: "city_r", name: "Bharat 2047 City Builder", word: "city puzzle" },
] as const;
export const NINE_SIZE = 1_000;
export const NINE_UNLOCK_AFTER = 100;
export function ninePartOf(key: string, level: number): { progressId: string; part: number; localLevel: number } | null {
  const g = NINE_GAMES.find((x) => x.key === key);
  if (!g) return null;
  const part = Math.min(10, Math.max(1, Math.ceil(level / NINE_SIZE)));
  return { progressId: `${g.part}${part}`, part, localLevel: level - (part - 1) * NINE_SIZE };
}
function partNumber(gameType: string, prefix: string): number {
  const m = new RegExp(`^${prefix}(\\d+)$`).exec(gameType);
  return m ? Number(m[1]) : 0;
}

function teerArenaNumber(gameType: string): number {
  const m = /^teer_a(\d+)$/.exec(gameType);
  return m ? Number(m[1]) : 0;
}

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
  // Awaaz Uchhal: world 2 and later open only after level 100 of the world before.
  const world = awaazWorldNumber(gameType);
  if (world > 1) {
    const before = await getProgress(userId, `awaaz_w${world - 1}`);
    if (before.highestLevel < AWAAZ_UNLOCK_AFTER) throw new LevelError(409, `Clear level ${AWAAZ_UNLOCK_AFTER} of the world before to open this one.`);
  }
  // Vanara Veer: kingdom 2 and later open only after level 100 of the kingdom before.
  const kingdom = vanaraKingdomNumber(gameType);
  if (kingdom > 1) {
    const before = await getProgress(userId, `vanara_k${kingdom - 1}`);
    if (before.highestLevel < VANARA_UNLOCK_AFTER) throw new LevelError(409, `Clear level ${VANARA_UNLOCK_AFTER} of the kingdom before to open this one.`);
  }
  // Mitti: region 2 and later open only after season 100 of the region before.
  const region = mittiRegionNumber(gameType);
  if (region > 1) {
    const before = await getProgress(userId, `mitti_r${region - 1}`);
    if (before.highestLevel < MITTI_UNLOCK_AFTER) throw new LevelError(409, `Finish season ${MITTI_UNLOCK_AFTER} of the region before to open this one.`);
  }
  // Swayamvar Teer: arena 2 and later open only after level 100 of the arena before.
  const arena = teerArenaNumber(gameType);
  if (arena > 1) {
    const before = await getProgress(userId, `teer_a${arena - 1}`);
    if (before.highestLevel < TEER_UNLOCK_AFTER) throw new LevelError(409, `Clear level ${TEER_UNLOCK_AFTER} of the arena before to open this one.`);
  }
  // Vikram aur Betaal: tree 2 and later open only after puzzle 100 of the tree before.
  const tree = betaalTreeNumber(gameType);
  if (tree > 1) {
    const before = await getProgress(userId, `betaal_t${tree - 1}`);
    if (before.highestLevel < BETAAL_UNLOCK_AFTER) throw new LevelError(409, `Solve puzzle ${BETAAL_UNLOCK_AFTER} of the tree before to open this one.`);
  }
  // Vanik: region 2 and later open only after scenario 100 of the region before.
  const vregion = vanikRegionNumber(gameType);
  if (vregion > 1) {
    const before = await getProgress(userId, `vanik_r${vregion - 1}`);
    if (before.highestLevel < VANIK_UNLOCK_AFTER) throw new LevelError(409, `Finish scenario ${VANIK_UNLOCK_AFTER} of the region before to open this one.`);
  }
  // UPI Scam Buster: world 2 and later open only after round 100 of the world before.
  const sworld = scamWorldNumber(gameType);
  if (sworld > 1) {
    const before = await getProgress(userId, `scam_w${sworld - 1}`);
    if (before.highestLevel < SCAM_UNLOCK_AFTER) throw new LevelError(409, `Clear round ${SCAM_UNLOCK_AFTER} of the world before to open this one.`);
  }
  // Gully Cricket: gully 2 and later open only after over 100 of the gully before.
  const gnum = gullyNumber(gameType);
  if (gnum > 1) {
    const before = await getProgress(userId, `gully_g${gnum - 1}`);
    if (before.highestLevel < GULLY_UNLOCK_AFTER) throw new LevelError(409, `Win over ${GULLY_UNLOCK_AFTER} of the gully before to open this one.`);
  }
  // Dharmakshetra: part 2 and later open only after level 100 of the part before.
  const dnum = dharmaPartNumber(gameType);
  if (dnum > 1) {
    const before = await getProgress(userId, `dharma_p${dnum - 1}`);
    if (before.highestLevel < DHARMA_UNLOCK_AFTER) throw new LevelError(409, `Clear level ${DHARMA_UNLOCK_AFTER} of the part before to open this one.`);
  }
  // Sanjeevani: region 2 and later open only after mission 100 of the region before.
  const snum = sanjRegionNumber(gameType);
  if (snum > 1) {
    const before = await getProgress(userId, `sanj_r${snum - 1}`);
    if (before.highestLevel < SANJ_UNLOCK_AFTER) throw new LevelError(409, `Finish mission ${SANJ_UNLOCK_AFTER} of the region before to open this one.`);
  }
  // India Unbound: district 2 and later open only after case 20 of the district before.
  const unum = unboundDistrictNumber(gameType);
  if (unum > 1) {
    const before = await getProgress(userId, `unbound_d${unum - 1}`);
    if (before.highestLevel < UNBOUND_UNLOCK_AFTER) throw new LevelError(409, `Close case ${UNBOUND_UNLOCK_AFTER} of the district before to open this one.`);
  }
  // Shaadi Plate Stack and Local Train Rush: wedding / line 2 and later open after level 100 of the one before.
  for (const [prefix, after, word] of [["plate_w", PLATE_UNLOCK_AFTER, "plate"], ["train_l", TRAIN_UNLOCK_AFTER, "station"], ...NINE_GAMES.map((g) => [g.part, NINE_UNLOCK_AFTER, g.word] as const)] as const) {
    const n = partNumber(gameType, prefix);
    if (n > 1) {
      const before = await getProgress(userId, `${prefix}${n - 1}`);
      if (before.highestLevel < after) throw new LevelError(409, `Finish ${word} ${after} of the one before to open this one.`);
    }
  }
  const client = await pool.connect();
  try {
    await client.query("BEGIN");
    await client.query(`INSERT INTO game_level_progress (user_id, game_type) VALUES ($1,$2) ON CONFLICT DO NOTHING`, [userId, gameType]);
    const cur = (await client.query(
      `SELECT highest_level, stars, best_score, EXTRACT(EPOCH FROM (now() - updated_at)) AS since_last
         FROM game_level_progress WHERE user_id=$1 AND game_type=$2 FOR UPDATE`, [userId, gameType])).rows[0];
    if (level > cur.highest_level + 1) {
      await client.query("ROLLBACK");
      throw new LevelError(409, `Finish level ${cur.highest_level + 1} first.`);
    }
    // The phone decides stars and score; the server can't replay the level, so it
    // keeps impossible scores out of "best score" and records anything odd.
    let countedScore = Math.max(0, Math.floor(score || 0));
    const isNewLevel = level === cur.highest_level + 1;
    const tooFast = isNewLevel && countedScore > 0 && cur.highest_level > 0 && Number(cur.since_last) < MIN_SECONDS_BETWEEN_NEW_LEVELS;
    if (countedScore > LEVEL_SCORE_CEILING || tooFast) {
      logAudit("game_level_suspicious", { actorUserId: userId, gameType, level, stars, score: countedScore, reason: tooFast ? "too_fast" : "score_too_high" }, false);
      countedScore = 0;
    }
    const s = (cur.stars as string).padEnd(level, "0").split("");
    s[level - 1] = String(Math.max(Number(s[level - 1]) || 0, stars));
    const packed = s.join("");
    const total = s.reduce((t, ch) => t + Number(ch), 0);
    const r = await client.query(
      `UPDATE game_level_progress SET highest_level=GREATEST(highest_level,$3), stars=$4, total_stars=$5,
         best_score=GREATEST(best_score,$6), updated_at=now()
       WHERE user_id=$1 AND game_type=$2 RETURNING highest_level, stars, total_stars, best_score`,
      [userId, gameType, level, packed, total, countedScore]);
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

// -----------------------------------------------------------------------------
// Round 11 (GAM-I09): best scores in the classic games, synced across phones.
// A save only raises the stored number (merged by max), so an older phone
// can never lower it.
// -----------------------------------------------------------------------------
export const CLASSIC_BEST_GAMES = ["tictactoe", "truthdare", "snakesladders", "quiz"] as const;
export type ClassicBestGame = (typeof CLASSIC_BEST_GAMES)[number];
export const isClassicBestGame = (g: string): g is ClassicBestGame => (CLASSIC_BEST_GAMES as readonly string[]).includes(g);

export async function getClassicBests(userId: string): Promise<Record<string, number>> {
  const r = await pool.query<{ game_type: string; best_score: number }>(
    `SELECT game_type, best_score FROM game_classic_bests WHERE user_id=$1`,
    [userId],
  );
  const out: Record<string, number> = {};
  for (const row of r.rows) out[row.game_type] = row.best_score;
  return out;
}

/** Saves the higher of the stored and given best; returns all of this person's bests. */
export async function mergeClassicBests(userId: string, bests: Partial<Record<ClassicBestGame, number>>): Promise<Record<string, number>> {
  for (const [game, score] of Object.entries(bests)) {
    if (!isClassicBestGame(game) || typeof score !== "number" || !Number.isInteger(score) || score <= 0) continue;
    await pool.query(
      `INSERT INTO game_classic_bests (user_id, game_type, best_score) VALUES ($1, $2, $3)
       ON CONFLICT (user_id, game_type) DO UPDATE
         SET best_score = GREATEST(game_classic_bests.best_score, EXCLUDED.best_score),
             updated_at = CASE WHEN EXCLUDED.best_score > game_classic_bests.best_score THEN now() ELSE game_classic_bests.updated_at END`,
      [userId, game, score],
    );
  }
  return getClassicBests(userId);
}
