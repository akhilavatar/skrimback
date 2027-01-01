// Built-in texts added after the generated starter packs (Jan 2027 onward).
// Each feature keeps its own hand-written module; they are added to the
// language's pack by starterService, so they show straight away and an editor
// can replace any of them, like every other built-in text.
import type { StarterText } from "./types.js";
import { ASK_EN } from "./askEn.js";
import { ASK_INDIC } from "./askIndic.js";

const EXTRA: Record<string, StarterText[][]> = {
  en: [ASK_EN],
  hi: [ASK_INDIC.hi],
  te: [ASK_INDIC.te],
  ta: [ASK_INDIC.ta],
  kn: [ASK_INDIC.kn],
};

/** The extra built-in texts of a language (empty when it has none). */
export function extraTexts(lang: string): StarterText[] {
  return (EXTRA[lang] ?? []).flat();
}
