// -----------------------------------------------------------------------------
// PART 127 — Jyotish Mitra round 30: starter draft texts.
// Checks the English pack against the catalog and the editor's limits, and the
// house rules: remedies are never called cures, gemstones always carry the
// caution, and nothing here is published by itself (loading only makes drafts).
// -----------------------------------------------------------------------------
import { readdirSync } from "node:fs";
import { fileURLToPath } from "node:url";
import { beforeAll, describe, expect, it } from "vitest";
import { catalogEntry, textCatalog } from "../src/services/jyotish/textCatalog.js";
import { STARTER as GENERATED } from "../src/services/jyotish/starter/en.js";
import { extraTexts } from "../src/services/jyotish/starter/extra.js";

// Jan 2027: hand-written modules (Ask Jyotish Mitra and later) join the generated English pack.
const STARTER = [...GENERATED, ...extraTexts("en")];
import { STARTER_AUTHOR, STARTER_LANGS, starterPack } from "../src/services/jyotish/starterService.js";

beforeAll(async () => {
  // Every service registers its own text keys when it loads.
  const dir = fileURLToPath(new URL("../src/services/jyotish/", import.meta.url));
  for (const f of readdirSync(dir)) if (f.endsWith(".ts")) await import(`../src/services/jyotish/${f}`);
});

describe("Part 127 — round 30 starter drafts (pure)", () => {
  it("English covers every catalog key once, with nothing extra", () => {
    const keys = STARTER.map((r) => r.key);
    expect(new Set(keys).size).toBe(keys.length);
    for (const k of keys) expect(catalogEntry(k), k).toBeTruthy();
    const have = new Set(keys);
    const missing = textCatalog().filter((e) => !have.has(e.key)).map((e) => e.key);
    expect(missing).toEqual([]);
  });

  it("fits the editor's limits and gives placement texts a tone", () => {
    for (const r of STARTER) {
      expect(r.title.length, r.key).toBeGreaterThan(0);
      expect(r.title.length, r.key).toBeLessThanOrEqual(120);
      expect(r.simple.length, r.key).toBeGreaterThan(0);
      expect(r.simple.length, r.key).toBeLessThanOrEqual(2000);
      expect((r.detail ?? "").length, r.key).toBeLessThanOrEqual(4000);
      if (catalogEntry(r.key)!.hasTone) expect(["supportive", "mixed", "challenging"], r.key).toContain(r.tone);
    }
  });

  it("never calls a remedy a cure, and every gemstone text sends people to an astrologer first", () => {
    for (const r of STARTER) {
      const text = `${r.simple} ${r.detail ?? ""}`;
      expect(/(?<!not a )\bcures?\b/i.test(text), r.key).toBe(false);
      if (/\b(gemstone|ruby|pearl|emerald|sapphire|hessonite|cat's eye|coral)\b/i.test(text)) expect(/astrologer/i.test(text), r.key).toBe(true);
    }
  });

  it("rounds 31, 38, 39 and 46 to 49: Telugu, Hindi, Tamil and Kannada packs hold the same 2190 keys, all valid (3D rounds: +52 app words)", async () => {
    for (const lang of ["te", "hi", "ta", "kn"]) {
      expect(STARTER_LANGS).toContain(lang);
      const pack = (await starterPack(lang))!;
      expect(pack.length, lang).toBe(2190);
      for (const r of pack) {
        expect(catalogEntry(r.key), `${lang} ${r.key}`).toBeTruthy();
        expect(r.title.length, `${lang} ${r.key}`).toBeLessThanOrEqual(120);
        expect(r.simple.length, `${lang} ${r.key}`).toBeLessThanOrEqual(2000);
        if (catalogEntry(r.key)!.hasTone) expect(r.tone, `${lang} ${r.key}`).toBe(STARTER.find((e) => e.key === r.key)!.tone);
      }
      expect(pack.filter((r) => r.key.startsWith("ui.")).length).toBe(183);
      expect(pack.filter((r) => r.key.startsWith("tajaka.")).length).toBe(76);
      expect(pack.filter((r) => r.key.startsWith("kalachakra.")).length).toBe(5);
    }
  });

  it("unknown languages have no pack, and drafts are marked as starter drafts", async () => {
    expect(STARTER_LANGS).toContain("en");
    expect(await starterPack("xx")).toBeNull();
    expect(STARTER_AUTHOR).toBe("starter-draft");
  });
});
