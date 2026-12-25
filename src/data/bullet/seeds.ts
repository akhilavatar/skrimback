// Copy of skrimfront src/lib/bullet (the game's rules), kept the same so the server can replay the daily level. Re-copy when the app rules change.
/**
 * Bullet Train Sprint — the seed table: stations whose first seed the checker
 * turned down, with the seed that works (overall station number -> seed
 * number). Stations not listed use seed 0, so every station opens instantly.
 */
export const SEEDS: Record<number, number> = {
  // line 1: every station works with its first seed
  // line 2: every station works with its first seed
  // line 3 (2 stations)
  2434: 1, 2984: 1,
  // line 4: every station works with its first seed
  // line 5: every station works with its first seed
};
