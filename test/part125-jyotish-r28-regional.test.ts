// -----------------------------------------------------------------------------
// PART 125 — Jyotish Mitra round 28: regional solar calendars and festivals.
// Expected dates are from published regional calendars for those places.
// -----------------------------------------------------------------------------
import { describe, expect, it } from "vitest";
import { criticalMoment, monthStartDate, regionalMonthStart, sankrantiOf, solarDate, SOLAR_MONTHS } from "../src/services/jyotish/regionalCalendar.js";
import { siderealBodyLongitude } from "../src/services/jyotish/astro.js";
import { dailyPanchang } from "../src/services/jyotish/panchang.js";
import { yearCalendar } from "../src/services/jyotish/festivalCalendar.js";
import { describeRules } from "../src/services/jyotish/ruleSettings.js";

const chennai = { latitude: 13.08, longitude: 80.27, timeZone: "Asia/Kolkata" };
const kochi = { latitude: 9.93, longitude: 76.27, timeZone: "Asia/Kolkata" };
const kolkata = { latitude: 22.57, longitude: 88.36, timeZone: "Asia/Kolkata" };
const bhubaneswar = { latitude: 20.3, longitude: 85.82, timeZone: "Asia/Kolkata" };

describe("Part 125 — regional solar calendars (pure)", () => {
  it("Mesha Sankranti 2024 is late on 13 April (India time), with the Sun at 0° sidereal", () => {
    const s = sankrantiOf(1, new Date(Date.UTC(2024, 3, 15)));
    expect(s.toISOString().slice(0, 10)).toBe("2024-04-13");
    const lon = siderealBodyLongitude("sun", s);
    expect(Math.min(lon, 360 - lon)).toBeLessThan(0.01);
  });

  it("each region's day 1 of Mesha 2024 follows its own rule", () => {
    expect(regionalMonthStart("tamil", 1, 2024, chennai)).toBe("2024-04-14"); // Puthandu
    expect(regionalMonthStart("malayalam", 1, 2024, kochi)).toBe("2024-04-14"); // Vishu
    expect(regionalMonthStart("bengali", 1, 2024, kolkata)).toBe("2024-04-14"); // Pohela Boishakh (West Bengal)
    expect(regionalMonthStart("odia", 1, 2024, bhubaneswar)).toBe("2024-04-13"); // Pana Sankranti
  });

  it("solar dates and years", () => {
    expect(solarDate("tamil", "2024-04-14", chennai)).toMatchObject({ month: "Chithirai", day: 1, year: { name: "Krodhi" } });
    expect(solarDate("tamil", "2024-04-20", chennai)).toMatchObject({ month: "Chithirai", day: 7 });
    expect(solarDate("malayalam", "2024-08-17", kochi)).toMatchObject({ month: "Chingam", day: 1, year: { era: "Kollam", number: 1200 } });
    expect(solarDate("bengali", "2024-04-14", kolkata)).toMatchObject({ month: "Boishakh", day: 1, year: { number: 1431 } });
    expect(solarDate("bengali", "2024-04-13", kolkata)).toMatchObject({ month: "Choitro" });
    for (const names of Object.values(SOLAR_MONTHS)) expect(names).toHaveLength(12);
  });

  it("the critical moment is never before the region's own start of day", () => {
    const s = sankrantiOf(10, new Date(Date.UTC(2025, 0, 15)));
    for (const r of ["tamil", "malayalam", "bengali", "odia"] as const) {
      const d = monthStartDate(r, s, chennai)!;
      expect(criticalMoment(r, d, chennai)!.getTime()).toBeGreaterThanOrEqual(s.getTime());
    }
  });

  it("Panchang shows the regional dates and both Vikram years", () => {
    const before = dailyPanchang("2024-10-15", chennai);
    const after = dailyPanchang("2024-11-10", chennai);
    if (!before.ok || !after.ok) throw new Error("panchang failed");
    expect(before.panchang.samvat.vikram).toBe(2081);
    expect(before.panchang.samvat.vikramKartikadi).toBe(2080);
    expect(after.panchang.samvat.vikramKartikadi).toBe(2081);
    expect(before.panchang.regional?.map((r) => r.region)).toEqual(["tamil", "malayalam", "bengali", "odia"]);
  });

  it("festival calendar adds the regional new years and South Indian festivals", () => {
    const c = yearCalendar(2024, chennai);
    const on = (id: string) => c.events.filter((e) => e.id === id).map((e) => e.date);
    expect(on("puthandu")).toEqual(["2024-04-14"]);
    expect(on("pongal")).toEqual(["2024-01-15"]);
    expect(on("varalakshmi_vratam")).toEqual(["2024-08-16"]);
    expect(on("karthikai_deepam")).toEqual(["2024-12-13"]);
    expect(on("saraswati_puja_south")).toHaveLength(1);
    const c25 = yearCalendar(2025, chennai);
    expect(c25.events.filter((e) => e.id === "vaikunta_ekadashi").map((e) => e.date)).toContain("2025-01-10");
  });

  it("the sunrise and Naga Panchami settings are listed", () => {
    const ids = describeRules().map((r) => r.id);
    expect(ids).toContain("sunrise");
    expect(ids).toContain("nagaPanchami");
  });
});
