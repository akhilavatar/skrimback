// COPY of the phone app's src/lib/wordchain/levelFixes.ts (main-app repo) — keep the two identical
// (only the imports differ: ".js" for Node ESM). The server runs it for online Word Chain rooms.
/**
 * Levels the test player could not win with the normal layout. Eased: a bit
 * easier (difficulty −0.15), a longer fuse, one more heart, no category.
 * Filled from the 10,000-level test run (Nov 2026).
 */
export const EASED_LEVELS: number[] = [
  641, 2087, 2256, 2576, 2591, 2640, 2714, 2730, 2839, 3091, 3212, 3303, 3428, 3436, 3553, 3640,
  3668, 3808, 3998, 4256, 4273, 4381, 4559, 4864, 4980, 5307, 5449, 5651, 5859, 5896, 5930, 6143,
  6150, 6153, 6248, 6268, 6274, 6620, 6906, 7179, 7268, 7340, 7386, 7530, 7610, 7713, 8018, 8533,
  8877, 9070, 9268, 9404, 9540, 9870, 9993,
];
