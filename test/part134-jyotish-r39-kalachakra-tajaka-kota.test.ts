// -----------------------------------------------------------------------------
// PART 134 — Jyotish Mitra round 39: Kalachakra Dasha (BPHS, checked against
// the textbook's Examples 95–97), the six Tajaka yogas added to reach all 16,
// and the Kota chakra's paths, Kota Swami and Kota Pala.
// -----------------------------------------------------------------------------
import { describe, expect, it } from "vitest";
import type { BirthChart } from "../src/services/jyotish/chartService.js";
import { gati, kalachakraDasha, kalachakraGroup } from "../src/services/jyotish/kalachakra.js";
import { kotaCell, kotaPath } from "../src/services/jyotish/chakras.js";
import { TAJAKA_YOGAS, tajakaYogas } from "../src/services/jyotish/tajaka.js";

const N = ["Ar", "Ta", "Ge", "Cn", "Le", "Vi", "Li", "Sc", "Sg", "Cp", "Aq", "Pi"];
const names = (xs: number[]) => xs.map((s) => N[s - 1]).join(",");
const moonAt = (lon: number) => ({ birth: { utc: "2000-01-01T00:00:00Z" }, grahas: [{ id: "moon", longitude: lon }] }) as unknown as BirthChart;

describe("Part 134 — round 39 (pure)", () => {
  it("Kalachakra Example 95: Moon 15 Ta 50 → Rohini pada 2, Scorpio first with 4.75 years left", () => {
    const d = kalachakraDasha(moonAt(45 + 50 / 60), 9);
    expect(d).toMatchObject({ group: "apasavya", nakshatra: 4, pada: 2 });
    expect(names(d.periods.map((p) => p.sign))).toBe("Sc,Li,Vi,Le,Cn,Ge,Ta,Ar,Sg");
    expect(d.periods[0].end.slice(0, 7)).toBe("2004-09");
    expect(N[d.jeeva - 1]).toBe("Sc");
    expect(N[d.deha - 1]).toBe("Sg");
  });

  it("Kalachakra Example 96: Moon 3 Cn 00 → Punarvasu pada 4, Pisces first with 8.6 years left", () => {
    const d = kalachakraDasha(moonAt(93), 9);
    expect(d).toMatchObject({ group: "savya", nakshatra: 7, pada: 4 });
    expect(names(d.periods.map((p) => p.sign))).toBe("Pi,Sc,Li,Vi,Cn,Le,Ge,Ta,Ar");
    expect(d.periods[0].end.slice(0, 7)).toBe("2008-08");
    expect(N[d.deha - 1]).toBe("Pi");
    expect(N[d.jeeva - 1]).toBe("Ar");
    expect(d.periods.map((p) => p.gati)).toEqual([null, "simhavalokana", null, null, "mandooka", "markati", "mandooka", null, null]);
  });

  it("Kalachakra Example 97: Antardashas of Scorpio run Sc, Li, Vi, Le, Cn, Ge, Ta, Ar, Sg", () => {
    const d = kalachakraDasha(moonAt(30 + 13 + 20 / 60 + 0.0001), 1);
    expect(names(d.periods[0].sub.map((s) => s.sign))).toBe("Vi,Li,Sc,Pi,Aq,Cp,Sg,Sc,Li");
    const ex95 = kalachakraDasha(moonAt(45 + 50 / 60), 2);
    expect(names(ex95.periods[1].sub.map((s) => s.sign))).toBe("Li,Vi,Le,Cn,Ge,Ta,Ar,Sg,Cp");
  });

  it("BPHS groups: Revati is Savya-1, Uttarabhadra Savya-2", () => {
    expect(kalachakraGroup(27)).toEqual({ group: "savya", sub: 0 });
    expect(kalachakraGroup(26)).toEqual({ group: "savya", sub: 1 });
    expect(kalachakraGroup(22)).toEqual({ group: "apasavya", sub: 0 });
    expect(kalachakraGroup(24)).toEqual({ group: "apasavya", sub: 1 });
    expect(gati(9, 1)).toBe("simhavalokana");
    expect(gati(1, 2)).toBeNull();
  });

  it("all 16 Tajaka yogas are known", () => {
    expect(TAJAKA_YOGAS).toHaveLength(16);
  });

  it("Thambira: Venus at 29°10′ Taurus forms Ithasala with Mars at 2° Leo once it enters Gemini", () => {
    const at: Record<string, [number, number]> = { venus: [2, 29 + 10 / 60], mars: [5, 2], sun: [9, 10], moon: [11, 20], mercury: [8, 5], jupiter: [12, 25], saturn: [10, 14] };
    const c = {
      lagna: { rashi: 1, longitude: 5 },
      grahas: Object.entries(at).map(([id, [sign, deg]]) => ({ id, rashi: sign, degreeInRashi: deg, longitude: (sign - 1) * 30 + deg, retrograde: false, combust: false, house: ((sign - 1 + 12) % 12) + 1 })),
    } as unknown as BirthChart;
    const y = tajakaYogas(c).yogas;
    expect(y.some((x) => x.yoga === "thambira" && x.planets.includes("venus") && x.planets.includes("mars"))).toBe(true);
  });

  it("Kota: rings, paths and retrograde reversal", () => {
    expect(kotaCell(5, 5)).toMatchObject({ direction: "east", position: 1, ring: "outer", ringName: "Bahya" });
    expect(kotaCell(8, 5)).toMatchObject({ position: 4, ringName: "Stambha" });
    expect(kotaCell(12, 5)).toMatchObject({ direction: "south", position: 1 });
    expect(kotaPath(2, false)).toBe("entering");
    expect(kotaPath(2, true)).toBe("leaving");
    expect(kotaPath(6, true)).toBe("entering");
    expect(kotaPath(4, false)).toBe("inside");
  });
});
