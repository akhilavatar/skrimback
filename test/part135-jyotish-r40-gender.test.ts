// -----------------------------------------------------------------------------
// PART 135 — Jyotish Mitra round 40: gender on birth profiles (Male, Female,
// Other, or left blank), its migration, and the new screen words.
// -----------------------------------------------------------------------------
import { readFileSync } from "node:fs";
import { describe, expect, it } from "vitest";
import { profileBodySchema } from "../src/validators/jyotishSchemas.js";

const base = {
  name: "Test",
  relation: "self",
  date: "1990-05-15",
  time: "10:30",
  timeAccuracy: "exact",
  latitude: 17.385,
  longitude: 78.4867,
  placeLabel: "Hyderabad",
  timeZone: "Asia/Kolkata",
};

describe("Part 135 — round 40 gender", () => {
  it("accepts male, female, other, null and no gender", () => {
    for (const g of ["male", "female", "other"]) {
      expect(profileBodySchema.safeParse({ ...base, gender: g }).success, g).toBe(true);
    }
    expect(profileBodySchema.safeParse({ ...base, gender: null }).success).toBe(true);
    expect(profileBodySchema.safeParse(base).success).toBe(true);
  });

  it("refuses any other gender value", () => {
    expect(profileBodySchema.safeParse({ ...base, gender: "M" }).success).toBe(false);
    expect(profileBodySchema.safeParse({ ...base, gender: "" }).success).toBe(false);
  });

  it("the migration adds the column with a check and can be undone", () => {
    const m = readFileSync(new URL("../migrations/1743100000000_jyotish-profile-gender-round40.cjs", import.meta.url), "utf8");
    expect(m).toContain("gender");
    expect(m).toContain("jyotish_profiles_gender_check");
    expect(m).toMatch(/exports\.down/);
  });

  it("profiles read and write gender", () => {
    const src = readFileSync(new URL("../src/services/jyotish/profileService.ts", import.meta.url), "utf8");
    expect(src).toMatch(/gender = COALESCE\(\$15, gender\)/);
    expect(src).toContain('export type Gender = "male" | "female" | "other"');
  });

  it("the screen words for gender and reading language exist", () => {
    const src = readFileSync(new URL("../src/services/jyotish/uiStrings.ts", import.meta.url), "utf8");
    for (const k of ["ui.common.gender", "ui.gender.male", "ui.gender.female", "ui.gender.other", "ui.common.reading_language"]) {
      expect(src, k).toContain(`"${k}"`);
    }
  });
});
