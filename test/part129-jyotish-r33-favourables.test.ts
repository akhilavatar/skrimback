// -----------------------------------------------------------------------------
// PART 129 — Jyotish Mitra round 33: favourable and unfavourable things.
// -----------------------------------------------------------------------------
import { describe, expect, it } from "vitest";
import { buildChart } from "../src/services/jyotish/chartService.js";
import { favourables } from "../src/services/jyotish/favourables.js";

describe("Part 129 — round 33 (pure)", () => {
  const r = buildChart({ date: "1995-04-15", time: "08:20", timeAccuracy: "exact", latitude: 14.44, longitude: 79.99, timeZone: "Asia/Kolkata", nodeType: "mean" });
  if (!r.ok) throw new Error("chart failed");

  it("Vrishabha Lagna: Venus, Saturn and Mercury favour; Jupiter (8th) and Mars (12th) don't; Venus (also 6th lord) stays favourable", () => {
    const f = favourables(r.chart);
    expect(f.favourable.planets.map((p) => p.planet)).toEqual(["venus", "saturn", "mercury"]);
    expect(f.favourable.planets[0].houses).toEqual([1, 6]);
    expect(f.unfavourable.planets.map((p) => p.planet)).toEqual(["jupiter", "mars"]);
    expect(f.favourable.metals).toEqual(["Silver", "Iron", "Bronze"]);
    expect(f.unfavourable.metals).toEqual(["Gold", "Copper"]);
    expect(f.favourable.gods).toContain("Lakshmi");
  });

  it("nothing is listed as both favourable and unfavourable", () => {
    const f = favourables(r.chart);
    for (const k of ["days", "colours", "numbers", "directions", "metals"] as const) {
      for (const x of f.unfavourable[k] as Array<string | number>) expect((f.favourable[k] as Array<string | number>).includes(x)).toBe(false);
    }
  });
});
