// -----------------------------------------------------------------------------
// PART 140 — Jyotish Mitra round 47: "This year, month by month" in the full
// report. Twelve months from the month the report is made, built on the
// round 43 monthly horoscope.
// -----------------------------------------------------------------------------
import { readdirSync } from "node:fs";
import { fileURLToPath } from "node:url";
import { beforeAll, describe, expect, it } from "vitest";
import { buildChart } from "../src/services/jyotish/chartService.js";
import { catalogEntry } from "../src/services/jyotish/textCatalog.js";
import { STARTER } from "../src/services/jyotish/starter/en.js";
import { starterPack } from "../src/services/jyotish/starterService.js";
import { areaPoints, toneOf, yearAhead, YEAR_AHEAD_AREAS } from "../src/services/jyotish/yearAhead.js";
import { yearAheadQuerySchema } from "../src/validators/jyotishSchemas.js";

beforeAll(async () => {
  const dir = fileURLToPath(new URL("../src/services/jyotish/", import.meta.url));
  for (const f of readdirSync(dir)) if (f.endsWith(".ts")) await import(`../src/services/jyotish/${f}`);
});

const built = buildChart({ date: "1990-05-15", time: "10:30", timeAccuracy: "exact", latitude: 17.385, longitude: 78.4867, timeZone: "Asia/Kolkata", nodeType: "mean" });
const chart = built.ok ? built.chart : null;
const place = { latitude: 17.39, longitude: 78.49, timeZone: "Asia/Kolkata" };

describe("Part 140 — round 47 (pure)", () => {
  it("area points: planets placed well add, badly placed take away; Jupiter's aspect and the month's feel count", () => {
    expect(areaPoints([10], [{ graha: "jupiter", houseFromMoon: 10, supportive: true }], { lean: "mixed" })).toBe(2);
    expect(areaPoints([10], [{ graha: "saturn", houseFromMoon: 10, supportive: false }], { lean: "challenging" })).toBe(-3);
    // Jupiter in the 6th aspects the 10th (its 5th aspect).
    expect(areaPoints([10], [{ graha: "jupiter", houseFromMoon: 6, supportive: false }], { lean: "mixed" })).toBe(1);
    expect(areaPoints([7], [], { lean: "supportive", partner: [{ supportive: true }] })).toBe(2);
    expect(toneOf(2)).toBe("good");
    expect(toneOf(0)).toBe("steady");
    expect(toneOf(-2)).toBe("steady");
    expect(toneOf(-3)).toBe("careful");
  });

  it("the query needs a real date and a place", () => {
    expect(yearAheadQuerySchema.safeParse({ date: "2026-12-22", lat: "17.39", lon: "78.49", tz: "Asia/Kolkata" }).success).toBe(true);
    expect(yearAheadQuerySchema.safeParse({ date: "2026-02-30", lat: "17.39", lon: "78.49", tz: "Asia/Kolkata" }).success).toBe(false);
    expect(yearAheadQuerySchema.safeParse({ date: "2026-12-22", lat: "17.39", lon: "78.49" }).success).toBe(false);
  });

  it("twelve months in a row from the month of the date, each with the same parts", () => {
    const y = yearAhead(chart!, "2026-12-22", place, "mean", "male")!;
    expect(y.months.map((m) => m.month)).toEqual([
      "2026-12", "2027-01", "2027-02", "2027-03", "2027-04", "2027-05", "2027-06", "2027-07", "2027-08", "2027-09", "2027-10", "2027-11",
    ]);
    for (const m of y.months) {
      expect(["supportive", "mixed", "challenging"]).toContain(m.lean);
      expect(m.areas.map((a) => a.id)).toEqual(YEAR_AHEAD_AREAS.map((a) => a.id));
      expect(m.dasha).not.toBeNull();
      expect(m.tip.planet).toBe(m.dasha!.pratyantar);
      for (const e of m.events) expect(e.date.slice(0, 7)).toBe(m.month);
      for (const c of m.dashaChanges) expect(Date.parse(c.start)).toBeGreaterThan(Date.parse(`${m.from}T00:00:00Z`) - 86_400_000);
    }
    // Every key the section asks for is in the catalog and has an English text.
    const en = new Set(STARTER.map((r) => r.key));
    for (const k of y.keys) {
      expect(catalogEntry(k), k).toBeTruthy();
      expect(en.has(k), k).toBe(true);
    }
    // The summary only lists months of the section.
    for (const a of y.summary.areas) for (const mo of [...a.good, ...a.careful]) expect(y.months.some((m) => m.month === mo)).toBe(true);
  });

  it("the round 47 texts are in Telugu, Hindi, Tamil and Kannada too", async () => {
    const r47 = STARTER.filter((r) => r.key.startsWith("yearahead.") || r.key === "report.why.year_ahead").map((r) => r.key);
    expect(r47.length).toBe(43);
    for (const lang of ["te", "hi", "ta", "kn"]) {
      const keys = new Set((await starterPack(lang))!.map((r) => r.key));
      for (const k of r47) expect(keys.has(k), `${lang} ${k}`).toBe(true);
    }
  });
});
