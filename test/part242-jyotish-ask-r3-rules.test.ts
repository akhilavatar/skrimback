// -----------------------------------------------------------------------------
// PART 242 — Ask Jyotish Mitra round 3: rules for the specific part of a question.
// -----------------------------------------------------------------------------
import { describe, expect, it } from "vitest";
import { buildChart } from "../src/services/jyotish/chartService.js";
import { analyseChart } from "../src/services/jyotish/analysis.js";
import { catalogEntry } from "../src/services/jyotish/textCatalog.js";
import { answerQuestion, ASK_QUESTIONS } from "../src/services/jyotish/ask.js";
import { RULE_IDS, RULE_OUTCOMES, runRule } from "../src/services/jyotish/askRules.js";
import { RULE_TEXT_KEYS } from "../src/services/jyotish/starter/askRulesIndic.js";
import { builtInTexts } from "../src/services/jyotish/starterService.js";

const births = [
  { date: "1990-05-15", time: "10:30", latitude: 17.385, longitude: 78.4867 },
  { date: "1996-08-20", time: "06:15", latitude: 12.9716, longitude: 77.5946 },
  { date: "1984-01-03", time: "22:40", latitude: 28.6139, longitude: 77.209 },
  { date: "2001-11-27", time: "14:05", latitude: 13.0827, longitude: 80.2707 },
  { date: "1975-07-09", time: "03:20", latitude: 19.076, longitude: 72.8777 },
].map((b) => {
  const r = buildChart({ ...b, timeAccuracy: "exact", timeZone: "Asia/Kolkata", nodeType: "mean" });
  if (!r.ok) throw new Error("chart failed");
  return r.chart;
});
const now = new Date("2027-01-01T00:00:00Z");

describe("Part 242 — rules (pure)", () => {
  it("every rule a question names exists", () => {
    for (const q of ASK_QUESTIONS) if (q.rule) expect(RULE_IDS, q.id).toContain(q.rule);
  });

  it("each rule gives a known outcome with catalog keys, for several charts", () => {
    for (const chart of births) {
      const a = analyseChart(chart);
      for (const id of RULE_IDS) {
        const r = runRule(id, chart, a)!;
        expect(r.id).toBe(id);
        if (RULE_OUTCOMES[id].length && id !== "parents") expect(RULE_OUTCOMES[id], `${id}`).toContain(r.outcome);
        expect(r.keys.length, id).toBeGreaterThan(0);
        for (const k of r.keys) expect(catalogEntry(k), `${id}: ${k}`).toBeTruthy();
      }
    }
    expect(runRule("nope", births[0], analyseChart(births[0]))).toBeNull();
  });

  it("outcomes are not all the same across charts (the rules read the chart)", () => {
    for (const id of ["career_field", "spouse_nature", "strengths", "love_or_arranged"]) {
      const outs = new Set(births.map((c) => runRule(id, c, analyseChart(c))!.outcome));
      expect(outs.size, id).toBeGreaterThan(1);
    }
  });

  it("answers carry the rule and its texts", () => {
    const a = answerQuestion(births[0], "job_field", now)!;
    expect(a.rule!.id).toBe("career_field");
    expect(a.rule!.planets.length).toBeGreaterThan(0);
    expect(a.keys.some((k) => k.startsWith("ask.field.career."))).toBe(true);
    const p = answerQuestion(births[1], "family_parents", now)!;
    expect(p.keys.filter((k) => k.startsWith("ask.rule.parents."))).toHaveLength(2);
    expect(answerQuestion(births[1], "job_entrepreneur", now)!.keys.some((k) => k.startsWith("career."))).toBe(true);
  });

  it("careful rules never promise: no 'will' in their outcome texts", async () => {
    const en = await builtInTexts("en");
    for (const k of RULE_TEXT_KEYS.filter((x) => /^(more_than_one_marriage|marriage_delay|family_disputes|mental_peace)/.test(x))) {
      expect(en.get(`ask.rule.${k}`)!.simple, k).not.toMatch(/\bwill\b/i);
    }
    expect(en.get("ask.rule.mental_peace.care")!.simple).toMatch(/doctor or counsellor/);
  });

  it("outcome texts exist in all five languages; planet texts in English", async () => {
    for (const lang of ["en", "hi", "te", "ta", "kn"]) {
      const texts = await builtInTexts(lang);
      for (const k of RULE_TEXT_KEYS) expect(texts.get(`ask.rule.${k}`), `${lang} ${k}`).toBeTruthy();
    }
    const en = await builtInTexts("en");
    for (const g of ["field.career", "field.study", "field.business", "gift", "growth", "purpose"]) {
      for (const p of ["sun", "moon", "mars", "mercury", "jupiter", "venus", "saturn", "rahu", "ketu"]) expect(en.get(`ask.${g}.${p}`), `${g} ${p}`).toBeTruthy();
    }
    for (let s = 1; s <= 12; s++) expect(en.get(`ask.spouse.sign.${s}`)).toBeTruthy();
  });
});
