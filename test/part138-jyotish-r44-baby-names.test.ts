// -----------------------------------------------------------------------------
// PART 138 — Jyotish Mitra round 44: baby names straight from birth details,
// with about 1,450 built-in names and a choice of name style.
// -----------------------------------------------------------------------------
import { describe, expect, it } from "vitest";
import { builtInBabyNames, builtInNames, fitsStyle, mergeNames, padaCoverage, padasOf } from "../src/services/jyotish/babyNameList.js";
import { babyFromBirthBodySchema, profileBabyNamesQuerySchema } from "../src/validators/jyotishSchemas.js";

describe("Part 138 — round 44 built-in names", () => {
  it("about 1,450 names, each with a meaning, a gender and at least one style, no repeats", () => {
    const all = builtInNames();
    expect(all.length).toBeGreaterThanOrEqual(1400);
    expect(new Set(all.map((n) => n.name.toLowerCase())).size).toBe(all.length);
    for (const n of all) {
      expect(n.meaning.length, n.name).toBeGreaterThan(2);
      expect(["boy", "girl", "any"]).toContain(n.gender);
      expect(n.styles.length, n.name).toBeGreaterThan(0);
      expect(n.name, n.name).toMatch(/^[A-Z][a-z]+$/);
    }
  });

  it("most padas have names; the rare sounds may have none", () => {
    const cov = padaCoverage();
    const filled = [...cov.values()].filter((c) => c > 0).length;
    expect(filled).toBeGreaterThanOrEqual(95);
  });

  it("filters by pada, gender and style", () => {
    // Rohini pada 2 is "Va".
    const girls = builtInBabyNames([{ nakshatra: 4, pada: 2 }], "girl", "any");
    expect(girls.length).toBeGreaterThan(5);
    expect(girls.every((n) => n.name.toLowerCase().startsWith("va") || n.approximate)).toBe(true);
    expect(girls.every((n) => n.gender !== "boy")).toBe(true);
    const tamil = builtInBabyNames(padasOf(10), "any", "tamil");
    expect(tamil.every((n) => fitsStyle(n, "tamil"))).toBe(true);
    // Tamil names come before the Sanskrit ones in the Tamil style.
    const firstSanskrit = tamil.findIndex((n) => !n.styles.includes("tamil"));
    if (firstSanskrit > 0) expect(tamil.slice(firstSanskrit).every((n) => !n.styles.includes("tamil"))).toBe(true);
    expect(builtInBabyNames(padasOf(4), "any", "modern").every((n) => n.styles.includes("modern"))).toBe(true);
  });

  it("Tamil and Telugu 'th' spellings are read as T", () => {
    const t = builtInNames().find((n) => n.name === "Thilak");
    expect(t?.padas.length).toBeGreaterThan(0);
  });

  it("an editor's name with the same spelling replaces the built-in one", () => {
    const pada = [{ nakshatra: 4, pada: 2 }];
    const editor = [{ id: "e1", name: "Vani", syllable: "Va", gender: "girl" as const, meaning: "the astrologer's meaning", origin: "Sanskrit", approved: true }];
    const merged = mergeNames(editor, builtInBabyNames(pada, "girl", "any"), pada);
    const vani = merged.filter((n) => n.name.toLowerCase() === "vani");
    expect(vani).toHaveLength(1);
    expect(vani[0].builtIn).toBe(false);
    expect(merged[0].id).toBe("e1");
    expect(merged.slice(1).every((n) => n.builtIn && n.syllable === "Va")).toBe(true);
  });
});

describe("Part 138 — round 44 requests", () => {
  it("birth details come in a body, with a real date, time and zone", () => {
    const ok = { date: "2026-12-01", time: "06:40", latitude: 17.39, longitude: 78.49, timeZone: "Asia/Kolkata", gender: "female", style: "telugu" };
    expect(babyFromBirthBodySchema.safeParse(ok).success).toBe(true);
    expect(babyFromBirthBodySchema.safeParse({ ...ok, time: "25:00" }).success).toBe(false);
    expect(babyFromBirthBodySchema.safeParse({ ...ok, timeZone: "Mars/Base" }).success).toBe(false);
    expect(babyFromBirthBodySchema.safeParse({ ...ok, style: "latin" }).success).toBe(false);
    expect(profileBabyNamesQuerySchema.parse({}).style).toBe("any");
  });
});
