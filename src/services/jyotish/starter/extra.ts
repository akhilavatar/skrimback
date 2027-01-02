// Built-in texts added after the generated starter packs (Jan 2027 onward).
// Each feature keeps its own hand-written module; they are added to the
// language's pack by starterService, so they show straight away and an editor
// can replace any of them, like every other built-in text.
import type { StarterText } from "./types.js";
import { ASK_EN } from "./askEn.js";
import { ASK_INDIC } from "./askIndic.js";
import { ASK_RULES_EN } from "./askRulesEn.js";
import { ASK_RULES_INDIC } from "./askRulesIndic.js";
import { ASK_MATCH_TEXTS } from "./askMatchTexts.js";
import { MORE_REPORTS_TEXTS } from "./moreReportsTexts.js";
import { PAIR_MATCH_TEXTS } from "./pairMatchTexts.js";
import { PALM_TEXTS } from "./palmTexts.js";
import { VASTU_TEXTS } from "./vastuTexts.js";
import { VASTU_INDIC } from "./vastuIndic.js";

const EXTRA: Record<string, StarterText[][]> = {
  en: [ASK_EN, ASK_RULES_EN, ASK_MATCH_TEXTS.en, MORE_REPORTS_TEXTS.en, PAIR_MATCH_TEXTS.en, PALM_TEXTS.en, VASTU_TEXTS.en],
  hi: [ASK_INDIC.hi, ASK_RULES_INDIC.hi, ASK_MATCH_TEXTS.hi, MORE_REPORTS_TEXTS.hi, PAIR_MATCH_TEXTS.hi, PALM_TEXTS.hi, VASTU_INDIC.hi],
  te: [ASK_INDIC.te, ASK_RULES_INDIC.te, ASK_MATCH_TEXTS.te, MORE_REPORTS_TEXTS.te, PAIR_MATCH_TEXTS.te, PALM_TEXTS.te, VASTU_INDIC.te],
  ta: [ASK_INDIC.ta, ASK_RULES_INDIC.ta, ASK_MATCH_TEXTS.ta, MORE_REPORTS_TEXTS.ta, PAIR_MATCH_TEXTS.ta, PALM_TEXTS.ta, VASTU_INDIC.ta],
  kn: [ASK_INDIC.kn, ASK_RULES_INDIC.kn, ASK_MATCH_TEXTS.kn, MORE_REPORTS_TEXTS.kn, PAIR_MATCH_TEXTS.kn, PALM_TEXTS.kn, VASTU_INDIC.kn],
};

/** The extra built-in texts of a language (empty when it has none). */
export function extraTexts(lang: string): StarterText[] {
  return (EXTRA[lang] ?? []).flat();
}
