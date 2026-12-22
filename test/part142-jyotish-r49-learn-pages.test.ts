// -----------------------------------------------------------------------------
// PART 142 — Jyotish Mitra round 49: full Learn pages. Each topic keeps its
// short line and gets a full page: a facts table built from the classical
// tables and two paragraphs of text in the reader's language.
// -----------------------------------------------------------------------------
import { readdirSync } from "node:fs";
import { fileURLToPath } from "node:url";
import { beforeAll, describe, expect, it } from "vitest";
import { catalogEntry } from "../src/services/jyotish/textCatalog.js";
import { STARTER } from "../src/services/jyotish/starter/en.js";
import { starterPack } from "../src/services/jyotish/starterService.js";
import { UI_STRINGS } from "../src/services/jyotish/uiStrings.js";
import { dms, learnGroups, LEARN_KEYS, nakshatraSpan, nakshatrasInSign, padaSigns } from "../src/services/jyotish/learnTopics.js";

beforeAll(async () => {
  const dir = fileURLToPath(new URL("../src/services/jyotish/", import.meta.url));
  for (const f of readdirSync(dir)) if (f.endsWith(".ts")) await import(`../src/services/jyotish/${f}`);
});

const topic = (g: string, id: string) => learnGroups().find((x) => x.id === g)!.topics.find((t) => t.id === id)!;
const fact = (g: string, id: string, label: string) => topic(g, id).facts.find((f) => f.label === `ui.learn.fact.${label}`);

describe("Part 142 — round 49 Learn pages (tables)", () => {
  it("has 175 pages in 12 groups", () => {
    const groups = learnGroups();
    expect(groups.map((g) => g.id)).toEqual(["nakshatra", "rashi", "graha", "house", "tithi", "vara", "pyoga", "karana", "yoga", "dosha", "dasha", "varga"]);
    expect(LEARN_KEYS.length).toBe(175);
    expect(new Set(LEARN_KEYS).size).toBe(175);
  });

  it("Nakshatra spans, padas and lords follow the 13°20′ division", () => {
    expect(dms(13 + 1 / 3)).toBe("13°20′");
    expect(nakshatraSpan(1)).toEqual({ signs: [1], from: "0°00′", to: "13°20′" });
    expect(nakshatraSpan(3)).toEqual({ signs: [1, 2], from: "26°40′", to: "10°00′" });
    expect(nakshatraSpan(27)).toEqual({ signs: [12], from: "16°40′", to: "30°00′" });
    expect(padaSigns(1)).toEqual([1, 2, 3, 4]);
    expect(padaSigns(27)).toEqual([9, 10, 11, 12]);
    expect(fact("nakshatra", "1", "lord")!.refs).toEqual(["learn.graha.ketu"]);
    expect(fact("nakshatra", "8", "lord")!.refs).toEqual(["learn.graha.saturn"]);
    expect(fact("nakshatra", "1", "gana")!.words).toEqual(["ui.learn.gana.deva"]);
    expect(fact("nakshatra", "3", "gana")!.words).toEqual(["ui.learn.gana.rakshasa"]);
    expect(fact("nakshatra", "4", "nature")!.words).toEqual(["ui.learn.nature.dhruva"]);
  });

  it("signs, planets and houses use the classical tables", () => {
    expect(nakshatrasInSign(1)).toEqual([1, 2, 3]);
    expect(nakshatrasInSign(2)).toEqual([3, 4, 5]);
    expect(fact("rashi", "1", "exalted_here")!.refs).toEqual(["learn.graha.sun"]);
    expect(fact("rashi", "1", "debilitated_here")!.refs).toEqual(["learn.graha.saturn"]);
    expect(fact("rashi", "5", "element")!.words).toEqual(["ui.learn.element.fire"]);
    expect(fact("rashi", "5", "quality")!.words).toEqual(["ui.learn.quality.fixed"]);
    expect(fact("graha", "jupiter", "own")!.refs).toEqual(["learn.rashi.9", "learn.rashi.12"]);
    expect(fact("graha", "jupiter", "nakshatras")!.refs).toEqual(["learn.nakshatra.7", "learn.nakshatra.16", "learn.nakshatra.25"]);
    expect(fact("graha", "saturn", "aspects")!.value).toBe("3, 7, 10");
    expect(fact("graha", "rahu", "own")).toBeUndefined();
    expect(fact("house", "10", "category")!.words).toEqual(["ui.learn.house.kendra", "ui.learn.house.upachaya"]);
    expect(fact("tithi", "30", "group")!.words).toEqual(["ui.learn.tithi.purna"]);
    expect(fact("tithi", "4", "group")!.words).toEqual(["ui.learn.tithi.rikta"]);
    expect(fact("varga", "D9", "division")!.value).toBe("30° ÷ 9 = 3°20′");
  });

  it("every link and word points at something real", () => {
    const keys = new Set(LEARN_KEYS);
    const ui = new Set(UI_STRINGS.map(([k]) => k));
    for (const g of learnGroups()) {
      expect(ui.has(g.titleKey), g.titleKey).toBe(true);
      for (const t of g.topics) {
        expect(catalogEntry(t.key), t.key).toBeTruthy();
        if (t.summaryKey) expect(catalogEntry(t.summaryKey), t.summaryKey).toBeTruthy();
        for (const f of t.facts) {
          expect(ui.has(f.label), f.label).toBe(true);
          for (const r of f.refs ?? []) expect(keys.has(r), r).toBe(true);
          for (const wd of f.words ?? []) expect(ui.has(wd), wd).toBe(true);
        }
      }
    }
  });
});

describe("Part 142 — round 49 texts", () => {
  it("English has a full page for every topic", () => {
    const en = new Map(STARTER.map((r) => [r.key, r]));
    for (const k of LEARN_KEYS) {
      const r = en.get(k)!;
      expect(r, k).toBeTruthy();
      expect(r.title, k).toBeTruthy();
      expect(r.simple.length, k).toBeGreaterThan(60);
      expect(r.detail, k).toBeTruthy();
    }
  });

  it("Telugu, Hindi, Tamil and Kannada have every page and Learn word", async () => {
    const ui = UI_STRINGS.map(([k]) => k).filter((k) => k.startsWith("ui.learn."));
    for (const lang of ["te", "hi", "ta", "kn"]) {
      const keys = new Set((await starterPack(lang))!.map((r) => r.key));
      for (const k of [...LEARN_KEYS, ...ui]) expect(keys.has(k), `${lang} ${k}`).toBe(true);
    }
  });
});
