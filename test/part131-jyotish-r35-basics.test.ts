// -----------------------------------------------------------------------------
// PART 131 — Jyotish Mitra round 35: functional planets, Badhaka, sign
// aspects, planet Arudhas, Sree Lagna (checked against the textbook's examples).
// -----------------------------------------------------------------------------
import { describe, expect, it } from "vitest";
import type { BirthChart } from "../src/services/jyotish/chartService.js";
import { badhakaFor, grahaArudhas, rasiAspects, sreeLagna } from "../src/services/jyotish/chartBasics.js";

const g = (id: string, rashi: number, deg = 10) => ({ id, rashi, degreeInRashi: deg, longitude: (rashi - 1) * 30 + deg });

describe("Part 131 — round 35 (pure)", () => {
  it("sign aspects", () => {
    expect(rasiAspects(1)).toEqual([5, 8, 11]);
    expect(rasiAspects(2)).toEqual([4, 7, 10]);
    expect(rasiAspects(3)).toEqual([6, 9, 12]);
  });

  it("Badhaka: Aries gives Aquarius (Saturn and Rahu), Gemini gives Sagittarius", () => {
    expect(badhakaFor(1)).toEqual({ sign: 11, lords: ["saturn", "rahu"] });
    expect(badhakaFor(3)).toEqual({ sign: 9, lords: ["jupiter"] });
    expect(badhakaFor(2)).toEqual({ sign: 10, lords: ["saturn"] });
  });

  it("planet Arudhas: the textbook's Example 30", () => {
    const chart = {
      lagna: { rashi: 1, longitude: 5 },
      summary: { moonRashi: 3 },
      grahas: [g("sun", 12), g("moon", 3), g("mars", 1), g("mercury", 12), g("jupiter", 1), g("venus", 12), g("saturn", 1), g("rahu", 4), g("ketu", 10)],
    } as unknown as BirthChart;
    const out = Object.fromEntries(grahaArudhas(chart).map((x) => [x.planet, x.sign]));
    expect(out).toEqual({ sun: 10, moon: 5, mars: 10, mercury: 3, jupiter: 11, venus: 2, saturn: 4, rahu: 6, ketu: 6 });
  });

  it("Sree Lagna: the textbook's Example 10 (18°47′ Pisces)", () => {
    const chart = { lagna: { rashi: 6, longitude: 175 + 5 / 60 }, summary: { moonRashi: 7 }, grahas: [{ id: "moon", rashi: 7, degreeInRashi: 13.1, longitude: 193.1 }] } as unknown as BirthChart;
    const sl = sreeLagna(chart)!;
    expect(sl.rashi).toBe(12);
    expect(sl.longitude).toBeCloseTo(348.78, 1);
  });
});
