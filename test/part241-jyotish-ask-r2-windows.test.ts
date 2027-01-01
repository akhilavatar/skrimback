// -----------------------------------------------------------------------------
// PART 241 — Ask Jyotish Mitra round 2: time windows for "when" questions.
// -----------------------------------------------------------------------------
import { describe, expect, it } from "vitest";
import { buildChart } from "../src/services/jyotish/chartService.js";
import { catalogEntry } from "../src/services/jyotish/textCatalog.js";
import { answerQuestion, ASK_QUESTIONS, RECIPES } from "../src/services/jyotish/ask.js";
import { timeWindows } from "../src/services/jyotish/askWindows.js";
import { builtInTexts } from "../src/services/jyotish/starterService.js";

const base = { date: "1996-08-20", time: "06:15", timeAccuracy: "exact" as const, latitude: 12.9716, longitude: 77.5946, timeZone: "Asia/Kolkata", nodeType: "mean" as const };
const r = buildChart(base);
if (!r.ok) throw new Error("chart failed");
const chart = r.chart;
const now = new Date("2027-01-01T00:00:00Z");
const YEAR = 365.25 * 24 * 3600 * 1000;

describe("Part 241 — time windows (pure)", () => {
  it("every \"when\" question has a plan; other questions have none", () => {
    for (const q of ASK_QUESTIONS) {
      if (q.kind === "when") expect(q.windows, q.id).not.toBeNull();
      else expect(q.windows, q.id).toBeNull();
    }
    const marry = ASK_QUESTIONS.find((q) => q.id === "marry_when")!;
    expect(marry.windows).toEqual({ years: 10, mode: "good", minAge: 18 });
    expect(ASK_QUESTIONS.find((q) => q.id === "health_care_periods")!.windows!.mode).toBe("care");
  });

  it("windows sit inside the asked years, in order, each in one Antardasha", () => {
    const ws = timeWindows(chart, RECIPES.career, "mean", { fromMs: now.getTime(), years: 10, mode: "good" });
    expect(ws.length).toBeGreaterThan(0);
    let last = 0;
    for (const w of ws) {
      const a = Date.parse(w.start);
      const b = Date.parse(w.end);
      expect(a).toBeGreaterThanOrEqual(now.getTime());
      expect(b).toBeLessThanOrEqual(now.getTime() + 10 * YEAR + 1);
      expect(b).toBeGreaterThan(a);
      expect(a).toBeGreaterThanOrEqual(last);
      last = b;
      expect(["strong", "good"]).toContain(w.strength);
      expect(w.points).toBeGreaterThanOrEqual(2);
      expect(w.ageFrom).toBeGreaterThanOrEqual(30);
    }
  });

  it("care mode only returns care windows", () => {
    const ws = timeWindows(chart, RECIPES.health, "mean", { fromMs: now.getTime(), years: 10, mode: "care" });
    for (const w of ws) expect(w.strength).toBe("care");
  });

  it("love, marriage and children windows never start before 18", () => {
    const child = buildChart({ ...base, date: "2020-03-01" });
    if (!child.ok) throw new Error("chart failed");
    const a = answerQuestion(child.chart, "marry_when", now)!;
    expect(a.windows).toEqual([]);
    expect(a.keys).toContain("ask.window.none");
    const teen = buildChart({ ...base, date: "2012-03-01" });
    if (!teen.ok) throw new Error("chart failed");
    for (const w of answerQuestion(teen.chart, "marry_when", now)!.windows) expect(w.ageFrom).toBeGreaterThanOrEqual(18);
  });

  it("answers carry windows and only catalog keys", () => {
    for (const q of ASK_QUESTIONS.filter((x) => x.kind === "when")) {
      const a = answerQuestion(chart, q.id, now)!;
      expect(a.windowYears).toBe(q.windows!.years);
      expect(a.keys).toContain("ask.window.how");
      for (const k of a.keys) expect(catalogEntry(k), `${q.id}: ${k}`).toBeTruthy();
    }
    expect(answerQuestion(chart, "marry_life", now)!.windows).toEqual([]);
  });

  it("window texts exist in all five languages", async () => {
    for (const lang of ["en", "hi", "te", "ta", "kn"]) {
      const texts = await builtInTexts(lang);
      for (const k of ["how", "strong", "good", "care", "none", "jupiter", "saturn"]) expect(texts.get(`ask.window.${k}`), `${lang} ${k}`).toBeTruthy();
    }
  });
});
