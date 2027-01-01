// -----------------------------------------------------------------------------
// PART 139 — Jyotish Mitra round 46: Telugu, Hindi, Tamil and Kannada texts.
// Each of the four packs now covers at least 90% of the catalog, so the
// language goes live by itself (JYOTISH_LANGUAGE_MIN_COVERAGE, 90 by default).
// The four packs hold the same keys, and the tone of each text matches the
// English one. These are drafts: a native speaker still checks them.
// -----------------------------------------------------------------------------
import { readdirSync } from "node:fs";
import { fileURLToPath } from "node:url";
import { beforeAll, describe, expect, it } from "vitest";
import { catalogEntry, textCatalog } from "../src/services/jyotish/textCatalog.js";
import { STARTER as GENERATED } from "../src/services/jyotish/starter/en.js";
import { extraTexts } from "../src/services/jyotish/starter/extra.js";

// Jan 2027: hand-written modules (Ask Jyotish Mitra and later) join the generated English pack.
const STARTER = [...GENERATED, ...extraTexts("en")];
import { starterPack } from "../src/services/jyotish/starterService.js";

beforeAll(async () => {
  const dir = fileURLToPath(new URL("../src/services/jyotish/", import.meta.url));
  for (const f of readdirSync(dir)) if (f.endsWith(".ts")) await import(`../src/services/jyotish/${f}`);
});

const LANGS = ["te", "hi", "ta", "kn"];

describe("Part 139 — round 46 translations (pure)", () => {
  it("each Indian language pack covers at least 90% of the catalog", async () => {
    const total = textCatalog().length;
    for (const lang of LANGS) {
      const pack = (await starterPack(lang))!;
      const keys = new Set(pack.map((r) => r.key).filter((k) => catalogEntry(k)));
      expect((keys.size * 100) / total, lang).toBeGreaterThanOrEqual(90);
    }
  });

  it("the four packs hold the same keys, with no duplicates", async () => {
    const sets = await Promise.all(LANGS.map(async (l) => (await starterPack(l))!.map((r) => r.key)));
    for (const keys of sets) expect(new Set(keys).size).toBe(keys.length);
    const first = [...sets[0]].sort().join("|");
    for (const keys of sets.slice(1)) expect([...keys].sort().join("|")).toBe(first);
  });

  it("round 46 groups are in every pack: houses, transits, Nadi, Lal Kitab, Tarot, festivals", async () => {
    for (const lang of LANGS) {
      const keys = new Set((await starterPack(lang))!.map((r) => r.key));
      for (const k of ["bhava_lord.1.10", "gochar.saturn.8", "nadi.sun.moon.trine", "lalkitab.jupiter.4", "lalkitab_upay.saturn.7",
        "tarot.major_0.upright", "tarot.cups_14.reversed", "festival.diwali", "tithi.11", "vastu.kitchen", "numerology.birth.5", "prashna.topic.job"]) {
        expect(keys.has(k), `${lang} ${k}`).toBe(true);
      }
    }
  });

  it("tones follow the English texts, and translated texts are not left in English", async () => {
    const en = new Map(STARTER.map((r) => [r.key, r]));
    for (const lang of LANGS) {
      for (const r of (await starterPack(lang))!) {
        expect(r.tone ?? null, `${lang} ${r.key}`).toBe(en.get(r.key)!.tone ?? null);
        if (r.key.startsWith("ui.")) continue;
        expect(r.simple, `${lang} ${r.key}`).not.toBe(en.get(r.key)!.simple);
      }
    }
  });
});
