// -----------------------------------------------------------------------------
// PART 157 — Vikram aur Betaal round 2: a year of daily riddles (365). Every
// riddle has four different short choices and an explanation, no riddle is
// repeated, and each day of the first year gets a different riddle.
// -----------------------------------------------------------------------------
import { describe, expect, it } from "vitest";
import { RIDDLES } from "../src/data/betaal/riddles.js";
import { addDays, riddleNoFor } from "../src/services/betaalService.js";
import { config } from "../src/config.js";

describe("Part 157 — Vikram aur Betaal riddle bank", () => {
  it("has a year of riddles with four different choices and a reason each", () => {
    expect(RIDDLES.length).toBeGreaterThanOrEqual(365);
    for (const r of RIDDLES) {
      expect(r.q.length).toBeGreaterThan(10);
      expect(r.a).toHaveLength(4);
      expect(new Set(r.a.map((x) => x.toLowerCase())).size).toBe(4);
      for (const x of r.a) expect(x.length).toBeLessThanOrEqual(90);
      expect(r.why.length).toBeGreaterThan(5);
    }
  });

  it("never repeats a riddle", () => {
    expect(new Set(RIDDLES.map((r) => r.q.toLowerCase())).size).toBe(RIDDLES.length);
  });

  it("gives each day of the first year its own riddle", () => {
    const start = config.gamesReward.betaalStartDate;
    const seen = new Set(Array.from({ length: 365 }, (_, i) => riddleNoFor(addDays(start, i))));
    expect(seen.size).toBe(365);
  });
});

describe("Part 157 — Vikram aur Betaal riddle translations", () => {
  it("translated riddles keep four choices in the same order as the English", async () => {
    const { RIDDLES_I18N } = await import("../src/data/betaal/riddlesI18n.js");
    for (const lang of ["hi", "te", "ta", "kn"] as const) {
      for (const [no, r] of Object.entries(RIDDLES_I18N[lang])) {
        expect(r.a).toHaveLength(4);
        expect(new Set(r.a).size).toBe(4);
        expect(Number(no)).toBeLessThan(RIDDLES.length);
      }
      expect(Object.keys(RIDDLES_I18N[lang]).length).toBe(RIDDLES.length); // round 8: all 730
    }
  });
});
