// -----------------------------------------------------------------------------
// PART 133 — Jyotish Mitra round 37: the full Varshaphal (Tajaka), checked
// against the textbook's examples: Patyayini (Table 75), Mudda Dasha start
// (Example 122), Uchcha bala, Harsha bala (Example 119), Sahams (Example 121)
// and the Ithasala / Eesarpha examples in chapter 29.
// -----------------------------------------------------------------------------
import { describe, expect, it } from "vitest";
import type { BirthChart } from "../src/services/jyotish/chartService.js";
import { haddaLord, harshaBala, muddaDasha, pairOf, patyayiniDasha, sahams, tajakaAspect, triraasiLord, uchchaBala } from "../src/services/jyotish/tajaka.js";

const dm = (d: number, m: number) => d + m / 60;
const start = Date.parse("1993-06-01T00:00:00Z");

describe("Part 133 — round 37 (pure)", () => {
  it("Patyayini Dasha matches Table 75", () => {
    const k = [["venus", dm(1, 38)], ["mercury", dm(4, 47)], ["moon", dm(4, 49)], ["saturn", 6.5], ["lagna", dm(7, 14)], ["jupiter", dm(10, 59)], ["sun", dm(17, 5)], ["mars", dm(23, 53)]] as Array<[string, number]>;
    const p = patyayiniDasha(k.map(([planet, deg]) => ({ planet, deg })), start);
    expect(p.map((x) => x.planet)).toEqual(["venus", "mercury", "moon", "saturn", "lagna", "jupiter", "sun", "mars"]);
    expect(p.map((x) => Math.round(x.days))).toEqual([25, 48, 1, 26, 11, 57, 93, 104]);
    expect(p[0].sub[0].planet).toBe("venus");
    expect(p[0].sub[1].planet).toBe("mercury");
  });

  it("Mudda Dasha Example 122: natal Moon 29 Sg 28, 21 years done → Rahu with about 0.79 of 54 days", () => {
    const m = muddaDasha(240 + dm(29, 28), 21, start);
    expect(m[0].planet).toBe("rahu");
    expect(m[0].days).toBeGreaterThan(42);
    expect(m[0].days).toBeLessThan(44);
    expect(m[1].planet).toBe("jupiter");
    const total = m.reduce((s, x) => s + x.days, 0);
    expect(total).toBeGreaterThan(364.5);
    expect(total).toBeLessThan(366);
  });

  it("Uchcha bala example: Jupiter at 8 Vi 30 gets 12.94", () => {
    expect(uchchaBala("jupiter", 150 + 8.5)).toBeCloseTo(12.94, 2);
  });

  it("Harsha bala Example 119: Moon in the 3rd at night gets 15", () => {
    expect(harshaBala("moon", 12, 3, false).total).toBe(15);
    expect(harshaBala("sun", 3, 6, false).total).toBe(5);
  });

  it("Sahams Example 121 (night chart): Artha 2 Sc 30, Samartha 5 Pi 02, Vanik 7 Sg 04", () => {
    const at: Record<string, number> = { sun: 50, moon: 330 + dm(15, 14), mars: 330 + dm(24, 58), mercury: 300 + dm(11, 28), jupiter: 160, venus: 285, saturn: dm(19, 10), rahu: 10, ketu: 190 };
    const c = {
      lagna: { rashi: 10, longitude: 270 + dm(10, 50) },
      grahas: Object.entries(at).map(([id, lon]) => ({ id, longitude: lon, rashi: Math.floor(lon / 30) + 1, degreeInRashi: lon % 30 })),
    } as unknown as BirthChart;
    const s = Object.fromEntries(sahams(c, false).map((x) => [x.key, x.longitude]));
    expect(s.artha).toBeCloseTo(212.5, 1);
    expect(s.samartha).toBeCloseTo(335.03, 1);
    expect(s.vanik).toBeCloseTo(247.07, 1);
    expect(s.mrityu).toBeUndefined();
  });

  it("Ithasala and Eesarpha examples from chapter 29", () => {
    const pt = (id: "moon" | "venus", sign: number, deg: number, retro = false) => ({ id, sign, deg, retro });
    expect(pairOf(pt("moon", 5, 14), pt("venus", 7, 19))).toMatchObject({ aspect: "sextile", kind: "ithasala", ithasala: "vartamana" });
    expect(pairOf(pt("moon", 5, dm(18, 25)), pt("venus", 7, 19))).toMatchObject({ kind: "ithasala", ithasala: "poorna" });
    expect(pairOf(pt("moon", 5, dm(13, 35)), pt("venus", 7, dm(21, 20)))).toMatchObject({ kind: "ithasala", ithasala: "bhavishya" });
    expect(pairOf(pt("moon", 5, 23), pt("venus", 7, 19))).toMatchObject({ kind: "eesarpha" });
    expect(pairOf(pt("moon", 5, 14), pt("venus", 10, 19))).toBeNull();
  });

  it("aspects, Triraasi and Hadda tables", () => {
    expect(tajakaAspect(11, 10)).toBe("semi_sextile");
    expect(tajakaAspect(12, 10)).toBe("sextile");
    expect(tajakaAspect(12, 2)).toBe("sextile");
    expect(tajakaAspect(1, 7)).toBe("opposition");
    expect(triraasiLord(10, false)).toBe("mars");
    expect(triraasiLord(1, true)).toBe("sun");
    expect(haddaLord(5)).toBe("jupiter");
    expect(haddaLord(254)).toBe("venus");
    expect(haddaLord(359)).toBe("saturn");
  });
});
