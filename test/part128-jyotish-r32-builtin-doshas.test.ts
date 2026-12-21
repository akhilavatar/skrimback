// -----------------------------------------------------------------------------
// PART 128 — Jyotish Mitra round 32: built-in texts, Pitra rule, Gandmool,
// Karthikai Deepam.
// -----------------------------------------------------------------------------
import { describe, expect, it } from "vitest";
import { buildChart } from "../src/services/jyotish/chartService.js";
import { doshaReport } from "../src/services/jyotish/doshas.js";
import { builtInTexts } from "../src/services/jyotish/starterService.js";
import { yearCalendar } from "../src/services/jyotish/festivalCalendar.js";

const chartOf = (date: string, time: string) => {
  const r = buildChart({ date, time, timeAccuracy: "exact", latitude: 14.44, longitude: 79.99, timeZone: "Asia/Kolkata", nodeType: "mean" });
  if (!r.ok) throw new Error("chart failed");
  return r.chart;
};

describe("Part 128 — round 32 (pure)", () => {
  it("Sun with Ketu is Grahan dosha only; Pitra needs the 9th house, its lord, or the Sun with Rahu or Saturn", () => {
    const d = doshaReport(chartOf("1995-04-15", "08:20"), new Date("2026-12-21T00:00:00Z"));
    const by = (id: string) => d.doshas.find((x) => x.id === id)!;
    expect(by("grahan").present).toBe(true);
    expect(by("grahan").detail).toContain("Sun with Ketu");
    expect(by("pitra").present).toBe(false);
  });

  it("Gandmool dosha follows the Moon's Nakshatra, strongest at the junction pada", () => {
    const d = doshaReport(chartOf("1995-04-15", "08:20"), new Date("2026-12-21T00:00:00Z"));
    expect(d.doshas.find((x) => x.id === "gandmool")!.present).toBe(false); // Moon in Chitra
    const c = chartOf("1995-04-15", "08:20");
    const asIf = { ...c, summary: { ...c.summary, birthNakshatra: 19, birthPada: 1 } };
    const g = doshaReport(asIf, new Date("2026-12-21T00:00:00Z")).doshas.find((x) => x.id === "gandmool")!;
    expect(g.present).toBe(true);
    expect(g.detail).toContain("junction");
    expect(g.keys).toContain("remedy.gandmool.worship");
  });

  it("built-in texts load for English and the four Indian languages", async () => {
    expect((await builtInTexts("en")).get("dosha.grahan")?.simple).toBeTruthy();
    expect((await builtInTexts("en")).get("remedy.gandmool.worship")?.simple).toBeTruthy();
    for (const lang of ["te", "hi", "ta", "kn"]) expect((await builtInTexts(lang)).size).toBeGreaterThan(400);
    expect((await builtInTexts("xx")).size).toBe(0);
  });

  it("Karthikai Deepam takes the Krittika evening nearest the Purnima in Tamil Karthigai", () => {
    const chennai = { latitude: 13.08, longitude: 80.27, timeZone: "Asia/Kolkata" };
    const on = (y: number) => yearCalendar(y, chennai).events.filter((e) => e.id === "karthikai_deepam").map((e) => e.date);
    expect(on(2023)).toEqual(["2023-11-26"]);
    expect(on(2024)).toEqual(["2024-12-13"]);
    expect(on(2025)).toEqual(["2025-12-03"]);
  });
});
