// -----------------------------------------------------------------------------
// PART 200 — 3D round J5: planet positions day by day for the moving transits
// view. Pure checks against the same engine the charts use.
// -----------------------------------------------------------------------------
import { describe, expect, it } from "vitest";
import { transitPath, TRANSIT_PATH_MAX_DAYS } from "../src/services/jyotish/transitPath.js";
import { grahaPositions } from "../src/services/jyotish/astro.js";
import { transitPathQuerySchema } from "../src/validators/jyotishSchemas.js";

describe("Part 200 — 3D transits path (pure)", () => {
  it("samples every day at noon India time, matching grahaPositions", () => {
    const p = transitPath("2026-01-01", 10, 1, "mean");
    expect(p.count).toBe(11);
    expect(p.from).toBe("2026-01-01T06:30:00.000Z");
    const day3 = grahaPositions(new Date("2026-01-04T06:30:00Z"), "mean");
    for (const g of day3) expect(p.grahas[g.id].lon[3]).toBeCloseTo(g.longitude, 2);
    for (const id of Object.keys(p.grahas)) expect(p.grahas[id as "sun"].lon).toHaveLength(11);
  });

  it("the Moon moves about 12–15° a day; Rahu and Ketu stay opposite and are never flagged retrograde", () => {
    const p = transitPath("2026-03-01", 3, 1, "mean");
    const d = ((p.grahas.moon.lon[1] - p.grahas.moon.lon[0]) + 360) % 360;
    expect(d).toBeGreaterThan(11);
    expect(d).toBeLessThan(16);
    for (let i = 0; i < p.count; i++) {
      expect(((p.grahas.ketu.lon[i] - p.grahas.rahu.lon[i]) + 360) % 360).toBeCloseTo(180, 1);
      expect(p.grahas.rahu.retro[i]).toBe(0);
    }
  });

  it("caps the length and steps", () => {
    expect(transitPath("2026-01-01", 10_000, 7, "mean").count).toBe(Math.floor(TRANSIT_PATH_MAX_DAYS / 7) + 1);
    expect(transitPathQuerySchema.safeParse({ from: "2026-01-01", days: "401" }).success).toBe(false);
    expect(transitPathQuerySchema.safeParse({ from: "2026-02-30" }).success).toBe(false);
    expect(transitPathQuerySchema.parse({ from: "2026-01-01" })).toEqual({ from: "2026-01-01", days: 365, step: 1 });
  });
});
