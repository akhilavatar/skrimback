// Copy of skrimfront src/lib/train (Local Train Rush rules), kept the same so the server can replay the daily rush. Re-copy when the app rules change.
/**
 * Local Train Rush — the seed table: stations whose first seed the checker
 * turned down, with the seed that works (overall station number -> seed
 * number). Stations not listed use seed 0, so every station opens instantly.
 */
export const SEEDS: Record<number, number> = {
  // line 1 (52 stations)
  24: 1, 47: 1, 139: 1, 194: 1, 216: 1, 237: 1, 273: 1, 282: 1, 294: 1, 329: 1, 334: 1, 336: 1, 339: 1, 349: 1, 376: 1, 384: 1, 414: 1, 439: 1, 440: 1, 473: 1, 491: 1, 499: 2, 505: 1, 534: 1, 549: 1, 560: 1, 576: 1, 581: 1, 594: 1, 602: 1, 620: 1, 637: 1, 640: 1, 692: 1, 701: 1, 708: 1, 733: 1, 749: 1, 793: 1, 807: 1, 828: 1, 840: 1, 854: 1, 865: 1, 895: 1, 921: 1, 970: 1, 983: 1, 985: 1, 987: 2, 990: 1, 999: 1,
};
