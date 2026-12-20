// -----------------------------------------------------------------------------
// PART 126 — Jyotish Mitra round 29: Surya Siddhanta option, planetary war,
// Dasa Porutham and KP transits.
// -----------------------------------------------------------------------------
import { afterEach, describe, expect, it } from "vitest";
import { buildChart } from "../src/services/jyotish/chartService.js";
import { siderealBodyLongitude } from "../src/services/jyotish/astro.js";
import { ssLongitude, ssRahu } from "../src/services/jyotish/suryaSiddhanta.js";
import { warPairs } from "../src/services/jyotish/shadbala.js";
import { dasaPorutham, matchCharts } from "../src/services/jyotish/matching.js";
import { kpEntries, kpTransits } from "../src/services/jyotish/kpTransit.js";
import { kpLords } from "../src/services/jyotish/kp.js";
import { jyotishRules } from "../src/services/jyotish/ruleSettings.js";

const base = { date: "1990-05-15", time: "10:30", timeAccuracy: "exact" as const, latitude: 17.385, longitude: 78.4867, timeZone: "Asia/Kolkata", nodeType: "mean" as const };
const chartOf = (over: Partial<typeof base> = {}) => {
  const r = buildChart({ ...base, ...over });
  if (!r.ok) throw new Error("chart failed");
  return r.chart;
};
const gap = (a: number, b: number) => Math.abs(((a - b + 540) % 360) - 180);

describe("Part 126 — round 29 (pure)", () => {
  afterEach(() => { delete process.env.JYOTISH_RULE_PLANET_MODEL; });

  it("Surya Siddhanta Sun and Moon stay within a couple of degrees of modern Lahiri; others within 10°", () => {
    const t = new Date("2026-01-01T00:00:00Z");
    expect(gap(ssLongitude("sun", t), siderealBodyLongitude("sun", t))).toBeLessThan(2);
    expect(gap(ssLongitude("moon", t), siderealBodyLongitude("moon", t))).toBeLessThan(3);
    for (const p of ["mars", "mercury", "jupiter", "venus", "saturn"] as const) expect(gap(ssLongitude(p, t), siderealBodyLongitude(p, t))).toBeLessThan(10);
    expect(ssRahu(t)).toBeGreaterThanOrEqual(0);
  });

  it("the planet-model setting switches positions", () => {
    const t = new Date("2026-01-01T00:00:00Z");
    process.env.JYOTISH_RULE_PLANET_MODEL = "surya_siddhanta";
    expect(siderealBodyLongitude("saturn", t)).toBeCloseTo(ssLongitude("saturn", t), 6);
  });

  it("planetary war: only pairs within 1°, the one further north wins", () => {
    const lon = { sun: 0, moon: 0, mars: 100, mercury: 200, jupiter: 100.5, venus: 300, saturn: 10 };
    const lat = (p: string) => (p === "jupiter" ? 1.2 : 0.3);
    expect(warPairs(lon, lat)).toEqual([{ winner: "jupiter", loser: "mars" }]);
    expect(warPairs({ ...lon, jupiter: 102 }, lat)).toEqual([]);
  });

  it("Dasa Porutham lists birth lords, Sandhi within six months and shared lords", () => {
    const a = chartOf();
    const b = chartOf({ date: "1993-11-02" });
    const d = dasaPorutham(a, b, new Date("2026-01-01T00:00:00Z"));
    expect(["friends", "neutral", "enemies"]).toContain(d.birthLords.relation);
    for (const s of d.sandhi) expect(Math.abs(Date.parse(s.groomChange) - Date.parse(s.brideChange))).toBeLessThanOrEqual(183 * 86_400_000);
    expect(d.ok).toBe(d.birthLords.relation !== "enemies" && d.sandhi.length === 0);
    expect(matchCharts(a, b).dasaPorutham.key).toBe("match.dasa_porutham");
  });

  it("KP transits: each change really changes a lord, and entries match the asked star", () => {
    const from = new Date("2026-01-01T00:00:00Z");
    const ch = kpTransits("moon", from, 3, "mean", jyotishRules({ kpAyanamsha: "lahiri" }));
    expect(ch.length).toBeGreaterThan(10);
    for (const c of ch) expect(c.changed.length).toBeGreaterThan(0);
    const after = new Date(Date.parse(ch[0].at) + 120_000);
    expect(kpLords(siderealBodyLongitude("moon", after)).subLord).toBe(ch[0].subLord);
    const e = kpEntries("moon", from, 28, "venus", null, "mean", jyotishRules({ kpAyanamsha: "lahiri" }));
    expect(e.entries.length).toBeGreaterThanOrEqual(2); // Venus rules 3 stars, the Moon passes each once a month
    for (const x of e.entries) expect(x.starLord).toBe("venus");
  });
});
