// Copy of skrimfront src/lib/plate (Shaadi Plate Stack rules), kept the same so the server can replay the daily plate. Re-copy when the app rules change.
/**
 * Shaadi Plate Stack — the seed table: plates whose first seed the checker
 * turned down, with the seed that works (overall plate number -> seed
 * number). Made by the checker (checker.test.ts checks it); plates not
 * listed use seed 0, so every plate opens instantly.
 */
export const SEEDS: Record<number, number> = {
  // wedding 1 (23 plates)
  35: 1, 38: 2, 102: 1, 123: 1, 587: 1, 592: 1, 595: 1, 605: 1, 632: 1, 740: 1, 750: 1, 778: 2, 798: 1, 833: 1, 841: 1, 854: 1, 871: 1, 874: 1, 890: 1, 903: 1, 936: 1, 961: 1, 978: 2,
};
