// -----------------------------------------------------------------------------
// PART 137 — Jyotish Mitra round 43: the personal horoscope (today, this week,
// this month, this year) for one saved person.
// -----------------------------------------------------------------------------
import { describe, expect, it } from "vitest";
import { buildChart } from "../src/services/jyotish/chartService.js";
import { leanOf, partnerPlanets, personalHoroscope } from "../src/services/jyotish/personalHoroscope.js";
import { personalHoroscopeQuerySchema } from "../src/validators/jyotishSchemas.js";

const built = buildChart({ date: "1990-05-15", time: "10:30", timeAccuracy: "exact", latitude: 17.385, longitude: 78.4867, timeZone: "Asia/Kolkata", nodeType: "mean" });
const chart = built.ok ? built.chart : null;
const place = { latitude: 17.39, longitude: 78.49, timeZone: "Asia/Kolkata" };

describe("Part 137 — round 43 (pure)", () => {
  it("the partner significator follows gender", () => {
    expect(partnerPlanets("male")).toEqual(["venus"]);
    expect(partnerPlanets("female")).toEqual(["jupiter"]);
    expect(partnerPlanets("other")).toEqual(["venus", "jupiter"]);
    expect(partnerPlanets(null)).toEqual(["venus", "jupiter"]);
  });

  it("the lean bands", () => {
    expect(leanOf(80)).toBe("supportive");
    expect(leanOf(50)).toBe("mixed");
    expect(leanOf(30)).toBe("challenging");
  });

  it("the query needs a real date and a place", () => {
    expect(personalHoroscopeQuerySchema.safeParse({ period: "week", date: "2026-12-22", lat: "17.39", lon: "78.49", tz: "Asia/Kolkata" }).success).toBe(true);
    expect(personalHoroscopeQuerySchema.safeParse({ period: "week", date: "2026-02-30", lat: "17.39", lon: "78.49", tz: "Asia/Kolkata" }).success).toBe(false);
    expect(personalHoroscopeQuerySchema.safeParse({ period: "decade", date: "2026-12-22", lat: "17.39", lon: "78.49", tz: "Asia/Kolkata" }).success).toBe(false);
  });
});

describe("Part 137 — round 43 (engine)", () => {
  it("today: timings at the place, day score blended in, Lagna houses filled", () => {
    const h = personalHoroscope(chart!, "day", "2026-12-22", place, "mean", "male")!;
    expect(h.from).toBe("2026-12-22");
    expect(h.day?.timings?.rahuKalam.start).toBeTruthy();
    expect(h.items.every((i) => i.houseFromLagna !== null)).toBe(true);
    expect(h.partner.map((p) => p.planet)).toEqual(["venus"]);
    expect(h.keys).toContain("personal.partner.male");
    expect(h.score).toBeGreaterThanOrEqual(0);
    expect(h.score).toBeLessThanOrEqual(100);
  });

  it("week and month: best and gentle days inside the period", () => {
    for (const p of ["week", "month"] as const) {
      const h = personalHoroscope(chart!, p, "2026-12-22", place, "mean", "female")!;
      for (const d of [...h.bestDays, ...h.gentleDays]) {
        expect(d >= h.from && d <= h.to, `${p} ${d}`).toBe(true);
      }
      expect(h.dasha?.keys[0]).toBe("personal.dasha");
    }
  });

  it("year: slow planets only, Ashtakavarga points on each", () => {
    const h = personalHoroscope(chart!, "year", "2026-06-01", place, "mean", null)!;
    expect(new Set(h.items.map((i) => i.graha))).toEqual(new Set(["jupiter", "saturn", "rahu", "ketu"]));
    for (const i of h.items) {
      expect(i.totalPoints).toBeGreaterThan(0);
      if (i.graha === "jupiter" || i.graha === "saturn") expect(i.ownPoints).not.toBeNull();
    }
  });
});
