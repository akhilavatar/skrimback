// -----------------------------------------------------------------------------
// Jyotish Mitra round 49 — full Learn pages.
//
// Learn used to show one or two lines per word. Each topic now has a full page:
// the short line stays as the summary, and "Read more" opens a page with a
// facts table (built here from the classical tables, so it never disagrees with
// the charts) and two paragraphs of text (catalog keys learn.<group>.<id>, so an
// editor can rewrite them and they come in the reader's language).
//
// A fact's value is one of:
//   refs  — other Learn pages (shown by their title, tappable)
//   words — app words (ui.learn.*), translated like the rest of the app
//   value — plain numbers and degrees
// -----------------------------------------------------------------------------
import type { GrahaId } from "./astro.js";
import { DEBILITATION_SIGN, EXALTATION_SIGN, NATURAL, OWN_SIGNS, SIGN_LORD, aspectHouses, type Planet7 } from "./dignity.js";
import { VIMSHOTTARI } from "./kp.js";
import { registerCatalogEntries } from "./textCatalog.js";

export type LearnGroupId = "nakshatra" | "rashi" | "graha" | "house" | "tithi" | "vara" | "pyoga" | "karana" | "yoga" | "dosha" | "dasha" | "varga";
/** Where "see it in your chart" goes: a part of the user's Kundli, or today's Panchang. */
export type LearnChartLink = "kundli" | "more" | "doshas" | "dashas" | "panchang";

export interface LearnFact {
  /** ui.learn.fact.* */
  label: string;
  refs?: string[];
  words?: string[];
  value?: string;
}
export interface LearnTopic {
  id: string;
  /** learn.<group>.<id>: title, main paragraph (simple) and second paragraph (detail). */
  key: string;
  /** The short one-line text shown in the list (an older catalog key), or null to use the page's own. */
  summaryKey: string | null;
  facts: LearnFact[];
  chart: LearnChartLink | null;
}
export interface LearnGroup {
  id: LearnGroupId;
  /** ui.learn.group.* */
  titleKey: string;
  topics: LearnTopic[];
}

const GRAHAS: GrahaId[] = ["sun", "moon", "mars", "mercury", "jupiter", "venus", "saturn", "rahu", "ketu"];
const PLANETS7: Planet7[] = ["sun", "moon", "mars", "mercury", "jupiter", "venus", "saturn"];
const NAK_SPAN = 360 / 27;

/** Gana of each Nakshatra (1-27): deva, manushya or rakshasa. */
const GANA = "dmrdddmdrrmmdrddrrrmmdrrmmd".split("").map((c) => (c === "d" ? "deva" : c === "m" ? "manushya" : "rakshasa"));
/** Nature of each Nakshatra for choosing a time (Muhurta). */
const NATURE: string[] = [
  "kshipra", "ugra", "mishra", "dhruva", "mridu", "tikshna", "chara", "kshipra", "tikshna",
  "ugra", "ugra", "dhruva", "kshipra", "mridu", "chara", "mishra", "mridu", "tikshna",
  "tikshna", "ugra", "dhruva", "chara", "chara", "chara", "ugra", "dhruva", "mridu",
];
const ELEMENT = ["fire", "earth", "air", "water"];
const QUALITY = ["movable", "fixed", "dual"];
const WEEKDAY: Record<Planet7, number> = { sun: 1, moon: 2, mars: 3, mercury: 4, jupiter: 5, venus: 6, saturn: 7 };
const HOUSE_KARAKA: Record<number, GrahaId[]> = {
  1: ["sun"], 2: ["jupiter"], 3: ["mars"], 4: ["moon"], 5: ["jupiter"], 6: ["mars", "saturn"],
  7: ["venus"], 8: ["saturn"], 9: ["jupiter", "sun"], 10: ["sun", "mercury", "jupiter", "saturn"], 11: ["jupiter"], 12: ["saturn"],
};
const TITHI_IDS = [1, 2, 3, 4, 5, 6, 7, 8, 9, 10, 11, 12, 13, 14, 15, 30];
const TITHI_GROUP = ["nanda", "bhadra", "jaya", "rikta", "purna"];
const HARD_PYOGAS = new Set([1, 6, 9, 10, 13, 15, 17, 19, 27]);
const KARANAS = ["bava", "balava", "kaulava", "taitila", "gara", "vanija", "vishti", "shakuni", "chatushpada", "naga", "kimstughna"];
const YOGAS = ["gajakesari", "budhaditya", "chandra_mangala", "ruchaka", "bhadra", "hamsa", "malavya", "sasa", "raja", "dhana", "viparita", "neecha_bhanga", "parivartana", "adhi", "amala", "sunapha", "anapha", "durudhara", "vesi", "vasi", "ubhayachari"];
const DOSHAS = ["manglik", "kaal_sarp", "pitra", "grahan", "guru_chandal", "shrapit", "angarak", "vish", "kemadruma", "gandmool", "sade_sati"];
const DASHAS: Array<[string, string | null]> = [["vimshottari", "120"], ["antardasha", null], ["pratyantar", null], ["yogini", "36"], ["char", "1–12"], ["ashtottari", "108"]];
const VARGAS = [1, 2, 3, 4, 7, 9, 10, 12, 16, 20, 24, 27, 30, 40, 45, 60];

const n = (g: string, id: string | number) => `learn.${g}.${id}`;
const sign = (s: number) => n("rashi", s);
const graha = (g: GrahaId) => n("graha", g);
const nak = (i: number) => n("nakshatra", i);
const w = (k: string) => `ui.learn.${k}`;
const years = (g: GrahaId) => VIMSHOTTARI.find(([x]) => x === g)![1];

/** "13°20′" from decimal degrees within a sign. */
export function dms(deg: number): string {
  const total = Math.round(deg * 60);
  const d = Math.floor(total / 60);
  const m = total % 60;
  return `${d}°${String(m).padStart(2, "0")}′`;
}

/** Signs a Nakshatra lies in, with its start and end inside them. */
export function nakshatraSpan(i: number): { signs: number[]; from: string; to: string } {
  const start = (i - 1) * NAK_SPAN;
  const end = i * NAK_SPAN;
  const s1 = Math.floor(start / 30 + 1e-9) + 1;
  const s2 = Math.floor((end - 1e-9) / 30) + 1;
  return { signs: s1 === s2 ? [s1] : [s1, s2], from: dms(start - (s1 - 1) * 30), to: dms(end - (s2 - 1) * 30) };
}

/** The Navamsa sign of each pada of a Nakshatra. */
export const padaSigns = (i: number): number[] => [0, 1, 2, 3].map((p) => (((i - 1) * 4 + p) % 12) + 1);

/** Nakshatras that lie (wholly or partly) in a sign. */
export function nakshatrasInSign(s: number): number[] {
  const out: number[] = [];
  for (let i = 1; i <= 27; i++) {
    const a = (i - 1) * NAK_SPAN;
    const b = i * NAK_SPAN;
    if (Math.min(b, s * 30) - Math.max(a, (s - 1) * 30) > 1e-9) out.push(i);
  }
  return out;
}

function nakshatraTopic(i: number): LearnTopic {
  const span = nakshatraSpan(i);
  const lord = VIMSHOTTARI[(i - 1) % 9][0];
  return {
    id: String(i),
    key: nak(i),
    summaryKey: `nakshatra.${i}`,
    chart: "kundli",
    facts: [
      { label: w("fact.sign"), refs: span.signs.map(sign), value: `${span.from} – ${span.to}` },
      { label: w("fact.lord"), refs: [graha(lord)] },
      { label: w("fact.years"), value: String(years(lord)) },
      { label: w("fact.padas"), refs: padaSigns(i).map(sign) },
      { label: w("fact.gana"), words: [w(`gana.${GANA[i - 1]}`)] },
      { label: w("fact.nature"), words: [w(`nature.${NATURE[i - 1]}`)] },
    ],
  };
}

function rashiTopic(s: number): LearnTopic {
  const exalted = PLANETS7.filter((p) => EXALTATION_SIGN[p] === s);
  const debil = PLANETS7.filter((p) => DEBILITATION_SIGN[p] === s);
  const facts: LearnFact[] = [
    { label: w("fact.element"), words: [w(`element.${ELEMENT[(s - 1) % 4]}`)] },
    { label: w("fact.quality"), words: [w(`quality.${QUALITY[(s - 1) % 3]}`)] },
    { label: w("fact.lord"), refs: [graha(SIGN_LORD[s])] },
  ];
  if (exalted.length) facts.push({ label: w("fact.exalted_here"), refs: exalted.map(graha) });
  if (debil.length) facts.push({ label: w("fact.debilitated_here"), refs: debil.map(graha) });
  facts.push({ label: w("fact.nakshatras"), refs: nakshatrasInSign(s).map(nak) });
  return { id: String(s), key: sign(s), summaryKey: null, chart: "kundli", facts };
}

function grahaTopic(g: GrahaId): LearnTopic {
  const facts: LearnFact[] = [];
  if (g !== "rahu" && g !== "ketu") {
    const p = g as Planet7;
    const rel = (r: number) => PLANETS7.filter((o) => o !== p && (NATURAL[p][o] ?? 0) === r).map(graha);
    facts.push(
      { label: w("fact.own"), refs: OWN_SIGNS[p].map(sign) },
      { label: w("fact.exalted"), refs: [sign(EXALTATION_SIGN[p])] },
      { label: w("fact.debilitated"), refs: [sign(DEBILITATION_SIGN[p])] },
      { label: w("fact.friends"), refs: rel(1) },
      { label: w("fact.neutral"), refs: rel(0) },
      { label: w("fact.enemies"), refs: rel(-1) },
      { label: w("fact.day"), refs: [n("vara", WEEKDAY[p])] },
    );
  }
  const asp = aspectHouses(g);
  if (asp.length) facts.push({ label: w("fact.aspects"), value: asp.join(", ") });
  facts.push(
    { label: w("fact.years"), value: String(years(g)) },
    { label: w("fact.nakshatras"), refs: [1, 2, 3].map((k) => VIMSHOTTARI.findIndex(([x]) => x === g) + 1 + (k - 1) * 9).map(nak) },
  );
  return { id: g, key: graha(g), summaryKey: `graha.${g}`, chart: "kundli", facts };
}

function houseTopic(h: number): LearnTopic {
  const kinds: string[] = [];
  if ([1, 4, 7, 10].includes(h)) kinds.push("kendra");
  if ([1, 5, 9].includes(h)) kinds.push("trikona");
  if ([6, 8, 12].includes(h)) kinds.push("dusthana");
  if ([3, 6, 10, 11].includes(h)) kinds.push("upachaya");
  const facts: LearnFact[] = [];
  if (kinds.length) facts.push({ label: w("fact.category"), words: kinds.map((k) => w(`house.${k}`)) });
  facts.push(
    { label: w("fact.natural_sign"), refs: [sign(h)] },
    { label: w("fact.karaka"), refs: HOUSE_KARAKA[h].map(graha) },
  );
  return { id: String(h), key: n("house", h), summaryKey: `house.${h}`, chart: "kundli", facts };
}

let cache: LearnGroup[] | null = null;

/** Every Learn page, in the order the Learn screen shows them. */
export function learnGroups(): LearnGroup[] {
  if (cache) return cache;
  const range = (k: number) => Array.from({ length: k }, (_, i) => i + 1);
  const group = (id: LearnGroupId, topics: LearnTopic[]): LearnGroup => ({ id, titleKey: w(`group.${id}`), topics });
  const plain = (g: LearnGroupId, id: string | number, summaryKey: string | null, chart: LearnChartLink | null, facts: LearnFact[] = []): LearnTopic =>
    ({ id: String(id), key: n(g, id), summaryKey, chart, facts });
  cache = [
    group("nakshatra", range(27).map(nakshatraTopic)),
    group("rashi", range(12).map(rashiTopic)),
    group("graha", GRAHAS.map(grahaTopic)),
    group("house", range(12).map(houseTopic)),
    group("tithi", TITHI_IDS.map((t) => plain("tithi", t, `tithi.${t}`, "panchang", [
      { label: w("fact.group"), words: [w(`tithi.${TITHI_GROUP[t === 30 ? 4 : (t - 1) % 5]}`)] },
    ]))),
    group("vara", range(7).map((v) => plain("vara", v, null, "panchang", [
      { label: w("fact.lord"), refs: [graha(PLANETS7.find((p) => WEEKDAY[p] === v)!)] },
    ]))),
    group("pyoga", range(27).map((y) => plain("pyoga", y, `pyoga.${y}`, "panchang", [
      { label: w("fact.kind"), words: [w(HARD_PYOGAS.has(y) ? "tone.hard" : "tone.good")] },
    ]))),
    group("karana", KARANAS.map((k, i) => plain("karana", k, `karana.${k}`, "panchang", [
      { label: w("fact.kind"), words: [w(i < 7 ? "quality.movable" : "quality.fixed")] },
    ]))),
    group("yoga", YOGAS.map((y) => plain("yoga", y, `yoga.${y}`, "more"))),
    group("dosha", DOSHAS.map((d) => plain("dosha", d, `dosha.${d}`, "doshas"))),
    group("dasha", DASHAS.map(([d, y]) => plain("dasha", d, `dasha.${d}`, "dashas", y ? [{ label: w("fact.years"), value: y }] : []))),
    group("varga", VARGAS.map((v) => plain("varga", `D${v}`, `chart.D${v}`, v === 1 ? "kundli" : "more",
      v === 1 ? [] : v === 30 ? [{ label: w("fact.division"), words: [w("division.unequal")] }] : [{ label: w("fact.division"), value: `30° ÷ ${v} = ${dms(30 / v)}` }]))),
  ];
  return cache;
}

/** Every learn.* key, for the catalog and the tests. */
export const LEARN_KEYS: string[] = learnGroups().flatMap((g) => g.topics.map((t) => t.key));

registerCatalogEntries(
  { id: "learn", label: "Learn pages" },
  learnGroups().flatMap((g) => g.topics.map((t) => ({ key: t.key, label: `Learn page: ${g.id} ${t.id}`, hasTone: false }))),
);
