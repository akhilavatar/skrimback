// -----------------------------------------------------------------------------
// PART 130 — Jyotish Mitra round 34: Sarvatobhadra, Sudarshana, Kota chakras.
// -----------------------------------------------------------------------------
import { describe, expect, it } from "vitest";
import { buildChart } from "../src/services/jyotish/chartService.js";
import { birthTithi, birthWeekday, kota, NAK28, nak28, sarvatobhadra, sbcVedha, sudarshana } from "../src/services/jyotish/chakras.js";

const r = buildChart({ date: "1995-04-15", time: "08:20", timeAccuracy: "exact", latitude: 14.44, longitude: 79.99, timeZone: "Asia/Kolkata", nodeType: "mean" });
if (!r.ok) throw new Error("chart failed");
const chart = r.chart;
const at = new Date("2026-12-21T06:30:00Z");

describe("Part 130 — round 34 (pure)", () => {
  it("Abhijit sits in the last quarter of Uttara Ashadha", () => {
    expect(NAK28[nak28(278)]).toBe("Abhijit");
    expect(NAK28[nak28(270)]).toBe("Uttara Ashadha");
    expect(NAK28[nak28(285)]).toBe("Shravana");
  });

  it("Sarvatobhadra vedha matches the textbook: Saturn in Punarvasu", () => {
    const g = sarvatobhadra(chart, at, "mean").grid;
    const hit = sbcVedha(NAK28.indexOf("Punarvasu")).map(([a, b]) => g[a][b]);
    const naks = hit.filter((x) => x.kind === "nakshatra").map((x) => (x as { name: string }).name).sort();
    const signs = hit.filter((x) => x.kind === "rashi").map((x) => (x as { rashi: number }).rashi).sort((a, b) => a - b);
    expect(naks).toEqual(["Mula", "Purva Bhadrapada", "Uttara Phalguni"]);
    expect(signs).toEqual([1, 2, 4, 8]);
    expect(hit.some((x) => x.kind === "tithi" && x.group === "Bhadra")).toBe(true);
  });

  it("Sravana and Bharani both strike Jaya and Thursday (textbook example)", () => {
    const g = sarvatobhadra(chart, at, "mean").grid;
    const jaya = (n: string) => sbcVedha(NAK28.indexOf(n)).some(([a, b]) => g[a][b].kind === "tithi" && (g[a][b] as { group: string }).group === "Jaya");
    expect(jaya("Shravana")).toBe(true);
    expect(jaya("Bharani")).toBe(true);
  });

  it("birth tithi and weekday: Purnima on a Saturday", () => {
    expect(birthTithi(chart)).toBe(15);
    expect(birthWeekday(chart)).toBe(6);
  });

  it("Sudarshana: the 32nd year runs the 8th house; 12 monthly parts", () => {
    const s = sudarshana(chart, at, "mean");
    expect(s.year.number).toBe(32);
    expect(s.year.house).toBe(8);
    expect(s.month.months).toHaveLength(12);
    expect(s.rings[0].lagna?.sign).toBe(2);
  });

  it("Kota: 28 Nakshatras, 4 in the inner hall, the fort starts at the birth Nakshatra", () => {
    const k = kota(chart, at, "mean");
    expect(k.layout.filter((x) => x.ring === "inner")).toHaveLength(4);
    expect(k.layout.find((x) => x.name === "Chitra")).toMatchObject({ direction: "east", ring: "outer" });
    expect(k.kotaSwami.planet).toBe("mercury");
  });
});
