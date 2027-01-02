// Home Vastu check (Jan 2027, round 5): Hindi, Telugu, Tamil and Kannada
// machine drafts of every Vastu text, in the same order as VASTU_KEYS. A
// native speaker should read them before an editor approves them; anything
// missing falls back to English.
import type { StarterText } from "./types.js";
import { VASTU_KEYS } from "./vastuTexts.js";
import { HI } from "./vastuIndicHi.js";
import { TE } from "./vastuIndicTe.js";
import { TA } from "./vastuIndicTa.js";
import { KN } from "./vastuIndicKn.js";

const pack = (rows: Array<[string, string]>): StarterText[] =>
  rows.slice(0, VASTU_KEYS.length).map(([title, simple], i) => ({ key: VASTU_KEYS[i], title, simple, detail: null, tone: null }));

export const VASTU_INDIC: Record<"hi" | "te" | "ta" | "kn", StarterText[]> = { hi: pack(HI), te: pack(TE), ta: pack(TA), kn: pack(KN) };
/** Row counts, for the test that keeps every language in step with the English list. */
export const VASTU_INDIC_ROWS = { hi: HI.length, te: TE.length, ta: TA.length, kn: KN.length };
