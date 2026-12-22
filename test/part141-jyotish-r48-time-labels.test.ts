// -----------------------------------------------------------------------------
// PART 141 — Jyotish Mitra round 48: the full report says what time each part
// covers (whole life, age 0 to 100, next 12 months, birthday to birthday, today).
// -----------------------------------------------------------------------------
import { readdirSync } from "node:fs";
import { fileURLToPath } from "node:url";
import { beforeAll, describe, expect, it } from "vitest";
import { buildChart } from "../src/services/jyotish/chartService.js";
import { fullReport } from "../src/services/jyotish/lifeAreas.js";
import { catalogEntry } from "../src/services/jyotish/textCatalog.js";
import { STARTER } from "../src/services/jyotish/starter/en.js";
import { starterPack } from "../src/services/jyotish/starterService.js";
import { UI_STRINGS } from "../src/services/jyotish/uiStrings.js";

beforeAll(async () => {
  const dir = fileURLToPath(new URL("../src/services/jyotish/", import.meta.url));
  for (const f of readdirSync(dir)) if (f.endsWith(".ts")) await import(`../src/services/jyotish/${f}`);
});

const SPAN_UI = ["ui.span.whole_life", "ui.span.age_100", "ui.span.next_12", "ui.span.year", "ui.span.today", "ui.span.today_year", "ui.report.prepared_on"];
const TEXTS = ["report.timespan", "report.areas_lifetime"];

describe("Part 141 — round 48 time labels", () => {
  it("the labels are app words and the two notes are catalog texts", () => {
    const ui = new Set(UI_STRINGS.map(([k]) => k));
    for (const k of SPAN_UI) expect(ui.has(k), k).toBe(true);
    for (const k of [...SPAN_UI, ...TEXTS]) expect(catalogEntry(k), k).toBeTruthy();
  });

  it("the full report asks for both notes", () => {
    const built = buildChart({ date: "1990-05-15", time: "10:30", timeAccuracy: "exact", latitude: 17.385, longitude: 78.4867, timeZone: "Asia/Kolkata", nodeType: "mean" });
    expect(built.ok).toBe(true);
    if (!built.ok) return;
    const r = fullReport(built.chart, "1990-05-15", new Date("2026-12-22T06:00:00Z"));
    for (const k of TEXTS) expect(r.keys, k).toContain(k);
    expect(r.generatedAt).toBe("2026-12-22T06:00:00.000Z");
  });

  it("English and the four Indian languages have every new text", async () => {
    const en = new Set(STARTER.map((r) => r.key));
    for (const k of [...SPAN_UI, ...TEXTS]) expect(en.has(k), k).toBe(true);
    for (const lang of ["te", "hi", "ta", "kn"]) {
      const pack = (await starterPack(lang))!;
      const keys = new Set(pack.map((r) => r.key));
      for (const k of [...SPAN_UI, ...TEXTS]) expect(keys.has(k), `${lang} ${k}`).toBe(true);
      const note = pack.find((r) => r.key === "report.timespan")!;
      expect(note.simple.length).toBeGreaterThan(40);
    }
  });
});
