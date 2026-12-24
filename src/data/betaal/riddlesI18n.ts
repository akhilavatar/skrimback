// Vikram aur Betaal: the daily riddles in Hindi, Telugu, Tamil and Kannada,
// keyed by riddle number (0-based, as in riddles.ts). A riddle with no row in a
// language is shown in English. The choices keep riddles.ts's order (the first
// is right). These need a native speaker's check before they go live.
import type { Riddle } from "./riddles.js";

export type RiddleLang = "hi" | "te" | "ta" | "kn";

export const RIDDLES_I18N: Record<RiddleLang, Record<number, Riddle>> = { hi: {}, te: {}, ta: {}, kn: {} };
