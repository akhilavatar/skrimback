// -----------------------------------------------------------------------------
// PART 136 — Jyotish Mitra round 42: every part of the full PDF opens with a
// plain-words "what this means for you", and each has a built-in English text.
// -----------------------------------------------------------------------------
import { describe, expect, it } from "vitest";
import { REPORT_SECTIONS } from "../src/services/jyotish/lifeAreas.js";
import { catalogEntry } from "../src/services/jyotish/textCatalog.js";
import { STARTER } from "../src/services/jyotish/starter/en.js";

describe("Part 136 — round 42 report openings", () => {
  it("each report part has a catalog key and an English text", () => {
    const en = new Map(STARTER.map((r) => [r.key, r]));
    for (const id of [...REPORT_SECTIONS.map((s) => `report.why.${s}`), "report.glance"]) {
      expect(catalogEntry(id), id).toBeTruthy();
      const row = en.get(id);
      expect(row, id).toBeTruthy();
      expect(row!.simple.length, id).toBeGreaterThan(80);
    }
  });

  it("covers the parts the user asked for", () => {
    for (const id of ["doshas", "remedies", "yogini", "sign_dashas", "kalachakra", "ashtakavarga", "kp", "nadi", "lal_kitab", "forecast100", "transits", "varshaphal", "chakras", "functional", "argala", "nabhasa", "vargas", "lucky"]) {
      expect(REPORT_SECTIONS as readonly string[], id).toContain(id);
    }
  });
});
