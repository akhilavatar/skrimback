// -----------------------------------------------------------------------------
// PART 132 — Jyotish Mitra round 36: sign-based Dashas, checked against the
// textbook's examples (Narayana Example 66 and Table 40, Lagna Kendradi,
// Sudasa Example 77 order, Drig Example 80 order).
// -----------------------------------------------------------------------------
import { describe, expect, it } from "vitest";
import type { BirthChart } from "../src/services/jyotish/chartService.js";
import { drigOrder, kendradiOrder, narayanaOrder, signDashas } from "../src/services/jyotish/signDashas.js";

const N = ["Ar", "Ta", "Ge", "Cn", "Le", "Vi", "Li", "Sc", "Sg", "Cp", "Aq", "Pi"];
const names = (xs: number[]) => xs.map((s) => N[s - 1]).join(",");
const g = (id: string, rashi: number, deg = 10) => ({ id, rashi, degreeInRashi: deg, longitude: (rashi - 1) * 30 + deg });
const chart = (lagna: number, at: Record<string, number>, utc = "2000-01-01T00:00:00Z") =>
  ({ lagna: { rashi: lagna, longitude: (lagna - 1) * 30 + 5 }, summary: { moonRashi: at.moon }, birth: { utc }, grahas: Object.entries(at).map(([id, r]) => g(id, r)) }) as unknown as BirthChart;

describe("Part 132 — round 36 (pure)", () => {
  it("Narayana Example 66: Leo seed, years 1, 8, 2, 9, 4, 1, 9, 3, 11, 3, 10, 4", () => {
    const c = chart(11, { sun: 4, moon: 2, mars: 5, mercury: 5, jupiter: 8, venus: 5, saturn: 2, rahu: 1, ketu: 7 }, "1912-08-15T00:00:00Z");
    const p = signDashas(c, new Date("1950-01-01"))!.narayana.periods;
    expect(names(p.slice(0, 12).map((x) => x.sign))).toBe("Le,Cp,Ge,Sc,Ar,Vi,Aq,Cn,Sg,Ta,Li,Pi");
    expect(p.slice(0, 12).map((x) => x.years)).toEqual([1, 8, 2, 9, 4, 1, 9, 3, 11, 3, 10, 4]);
    expect(p[12]).toMatchObject({ sign: 5, years: 11, cycle: 2 });
  });

  it("Narayana orders match Table 40 (normal cases)", () => {
    const base = { mars: 1, mercury: 1, jupiter: 1, venus: 1, saturn: 6, rahu: 5, ketu: 11 };
    const order = (l: number) => names(narayanaOrder(chart(l, { sun: l, moon: l, ...base })).order);
    expect(order(2)).toBe("Ta,Sg,Cn,Aq,Vi,Ar,Sc,Ge,Cp,Le,Pi,Li");
    expect(order(3)).toBe("Ge,Aq,Li,Vi,Ta,Cp,Sg,Le,Ar,Pi,Sc,Cn");
    expect(order(12)).toBe("Pi,Cn,Sc,Sg,Ar,Le,Vi,Cp,Ta,Ge,Li,Aq");
    expect(order(4)).toBe("Cn,Ge,Ta,Ar,Pi,Aq,Cp,Sg,Sc,Li,Vi,Le");
  });

  it("Lagna Kendradi and Sudasa orders", () => {
    expect(names(kendradiOrder(3, true))).toBe("Ge,Vi,Sg,Pi,Cn,Li,Cp,Ar,Le,Sc,Aq,Ta");
    expect(names(kendradiOrder(2, false))).toBe("Ta,Aq,Sc,Le,Ar,Cp,Li,Cn,Pi,Sg,Vi,Ge");
    expect(names(kendradiOrder(10, false))).toBe("Cp,Li,Cn,Ar,Sg,Vi,Ge,Pi,Sc,Le,Ta,Aq");
  });

  it("Drig Example 80: Libra Lagna", () => {
    expect(names(drigOrder(7))).toBe("Ge,Vi,Sg,Pi,Cn,Ta,Aq,Sc,Le,Ar,Cp,Li");
  });
});
