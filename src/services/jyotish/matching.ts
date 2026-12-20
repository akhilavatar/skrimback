// -----------------------------------------------------------------------------
// Jyotish Mitra round 11 — Kundli matching.
//
//   - Ashtakoota Guna Milan (36 points): Varna, Vashya, Tara, Yoni,
//     Graha Maitri, Gana, Bhakoot, Nadi, with the common cancellations of
//     Nadi and Bhakoot dosha
//   - Manglik (by default Mars in 1, 2, 4, 7, 8 or 12 from Lagna, Moon and
//     Venus; round 26 adds the BPHS and weighted ways as a setting) and
//     the main Dosha Bhanga rules
//   - the ten South Indian Poruthams
//   - a short synastry: where each person's Moon, Venus, Mars and Jupiter
//     fall in the other's chart
//
// Traditional rules count one chart as the groom's and one as the bride's,
// and some kootas depend on that direction. Tables marked "first version"
// vary between schools and are for the astrologer to confirm.
// -----------------------------------------------------------------------------
import type { GrahaId } from "./astro.js";
import type { BirthChart } from "./chartService.js";
import { aspectHouses, NATURAL, SIGN_LORD, type Planet7 } from "./dignity.js";
import { registerCatalogEntries } from "./textCatalog.js";
import { beneficsOf, jyotishRules, type JyotishRules } from "./ruleSettings.js";
import { vimshottari } from "./dasha.js";

export const KOOTAS = [
  { id: "varna", label: "Varna", max: 1 },
  { id: "vashya", label: "Vashya", max: 2 },
  { id: "tara", label: "Tara", max: 3 },
  { id: "yoni", label: "Yoni", max: 4 },
  { id: "maitri", label: "Graha Maitri", max: 5 },
  { id: "gana", label: "Gana", max: 6 },
  { id: "bhakoot", label: "Bhakoot", max: 7 },
  { id: "nadi", label: "Nadi", max: 8 },
] as const;
export type KootaId = (typeof KOOTAS)[number]["id"];

export const PORUTHAMS = ["dina", "gana", "mahendra", "stree_deergha", "yoni", "rasi", "rasyadhipathi", "vasya", "rajju", "vedha"] as const;

registerCatalogEntries({ id: "matching", label: "Kundli matching" }, [
  { key: "match.intro", label: "How Kundli matching works", hasTone: false },
  ...KOOTAS.map((k) => ({ key: `koota.${k.id}`, label: `Guna Milan: ${k.label} (${k.max} points)`, hasTone: false })),
  { key: "match.score.high", label: "Guna Milan 28 or more", hasTone: false },
  { key: "match.score.good", label: "Guna Milan 18 to 27", hasTone: false },
  { key: "match.score.low", label: "Guna Milan below 18", hasTone: false },
  { key: "match.nadi_dosha", label: "Nadi dosha", hasTone: false },
  { key: "match.bhakoot_dosha", label: "Bhakoot dosha", hasTone: false },
  { key: "match.manglik", label: "Manglik dosha", hasTone: false },
  { key: "match.manglik_bhanga", label: "Manglik dosha cancelled", hasTone: false },
  { key: "match.dasa_porutham", label: "Dasa Porutham (the two Dasha timelines)", hasTone: false },
  ...PORUTHAMS.map((p) => ({ key: `porutham.${p}`, label: `Porutham: ${p.replace("_", " ")}`, hasTone: false })),
  { key: "match.synastry", label: "How the two charts touch each other", hasTone: false },
]);

// ---- tables ----

export const VARNA_RANK = [3, 2, 1, 4, 3, 2, 1, 4, 3, 2, 1, 4]; // by sign: Kshatriya 3, Vaishya 2, Shudra 1, Brahmin 4
type Vashya = "chatushpada" | "manava" | "jalachara" | "vanachara" | "keeta";
/** Vashya group of a Moon position (Dhanu and Makara are split at 15°). */
export function vashyaOf(sign: number, degree: number): Vashya {
  switch (sign) {
    case 1: case 2: return "chatushpada";
    case 3: case 6: case 7: case 11: return "manava";
    case 4: case 12: return "jalachara";
    case 5: return "vanachara";
    case 8: return "keeta";
    case 9: return degree < 15 ? "manava" : "chatushpada";
    default: return degree < 15 ? "chatushpada" : "jalachara"; // 10, Makara
  }
}
/** Vashya points, groom's group (row) against bride's (column). First version. */
const VASHYA_POINTS: Record<Vashya, Record<Vashya, number>> = {
  chatushpada: { chatushpada: 2, manava: 1, jalachara: 1, vanachara: 0.5, keeta: 1 },
  manava: { chatushpada: 1, manava: 2, jalachara: 0.5, vanachara: 0, keeta: 1 },
  jalachara: { chatushpada: 1, manava: 0.5, jalachara: 2, vanachara: 1, keeta: 1 },
  vanachara: { chatushpada: 0.5, manava: 0, jalachara: 1, vanachara: 2, keeta: 0 },
  keeta: { chatushpada: 1, manava: 1, jalachara: 1, vanachara: 0, keeta: 2 },
};

export const YONI = ["Horse", "Elephant", "Sheep", "Serpent", "Serpent", "Dog", "Cat", "Sheep", "Cat", "Rat", "Rat", "Cow", "Buffalo", "Tiger", "Buffalo", "Tiger", "Deer", "Deer", "Dog", "Monkey", "Mongoose", "Monkey", "Lion", "Horse", "Lion", "Cow", "Elephant"];
const YONI_ENEMIES: Array<[string, string]> = [["Horse", "Buffalo"], ["Elephant", "Lion"], ["Sheep", "Monkey"], ["Serpent", "Mongoose"], ["Dog", "Deer"], ["Cat", "Rat"], ["Cow", "Tiger"]];
const yoniEnemy = (a: string, b: string) => YONI_ENEMIES.some(([x, y]) => (x === a && y === b) || (x === b && y === a));

export type Gana = "deva" | "manushya" | "rakshasa";
export const GANA: Gana[] = ["deva", "manushya", "rakshasa", "manushya", "deva", "manushya", "deva", "deva", "rakshasa", "rakshasa", "manushya", "manushya", "deva", "rakshasa", "deva", "rakshasa", "deva", "rakshasa", "rakshasa", "manushya", "manushya", "deva", "rakshasa", "rakshasa", "manushya", "manushya", "deva"];
/** Gana points, groom (row) against bride (column). First version. */
const GANA_POINTS: Record<Gana, Record<Gana, number>> = {
  deva: { deva: 6, manushya: 5, rakshasa: 1 },
  manushya: { deva: 6, manushya: 6, rakshasa: 0 },
  rakshasa: { deva: 1, manushya: 0, rakshasa: 6 },
};

export type Nadi = "adi" | "madhya" | "antya";
export const nadiOf = (nak: number): Nadi => (["adi", "madhya", "antya", "antya", "madhya", "adi"] as Nadi[])[(nak - 1) % 6];
type Rajju = "pada" | "kati" | "nabhi" | "kantha" | "shiro";
export const rajjuOf = (nak: number): Rajju => (["pada", "kati", "nabhi", "kantha", "shiro", "kantha", "nabhi", "kati", "pada"] as Rajju[])[(nak - 1) % 9];
/** Nakshatra pairs (1-based) that obstruct each other (Vedha). */
const VEDHA: Array<[number, number]> = [[1, 18], [2, 17], [3, 16], [4, 15], [6, 22], [7, 21], [8, 20], [9, 19], [10, 27], [11, 26], [12, 25], [13, 24], [5, 14], [14, 23], [5, 23]];
/** Signs each sign holds in Vasya (South Indian table). */
const VASYA_SIGNS: Record<number, number[]> = { 1: [5, 8], 2: [4, 7], 3: [6], 4: [8, 9], 5: [7], 6: [3, 12], 7: [6, 10], 8: [4], 9: [12], 10: [1, 11], 11: [1], 12: [10] };

type Rel = 1 | 0 | -1;
function rel(a: Planet7, b: Planet7): Rel {
  return a === b ? 1 : (NATURAL[a][b] ?? 0);
}
/** Graha Maitri points from the two Moon-sign lords. */
function maitri(a: Planet7, b: Planet7): number {
  if (a === b) return 5;
  const x = rel(a, b);
  const y = rel(b, a);
  const pair = [x, y].sort().join(",");
  return ({ "1,1": 5, "0,1": 4, "0,0": 3, "-1,1": 1, "-1,0": 0.5, "-1,-1": 0 } as Record<string, number>)[pair] ?? 0;
}

const count = (from: number, to: number, n: number) => ((to - from + n) % n) + 1;

export interface Person {
  nakshatra: number;
  rashi: number;
  moonDegree: number;
}
const personOf = (c: BirthChart): Person => {
  const moon = c.grahas.find((g) => g.id === "moon")!;
  return { nakshatra: moon.nakshatra, rashi: moon.rashi, moonDegree: moon.degreeInRashi };
};

export interface KootaResult {
  id: KootaId;
  label: string;
  points: number;
  max: number;
  groom: string;
  bride: string;
  note?: string;
}

export function gunaMilan(groom: Person, bride: Person): { kootas: KootaResult[]; total: number; nadiDosha: boolean; bhakootDosha: boolean; cancellations: string[] } {
  const out: KootaResult[] = [];
  const cancellations: string[] = [];
  const lg = SIGN_LORD[groom.rashi];
  const lb = SIGN_LORD[bride.rashi];
  const varnaName = (s: number) => ["", "Shudra", "Vaishya", "Kshatriya", "Brahmin"][VARNA_RANK[s - 1]];
  out.push({ id: "varna", label: "Varna", max: 1, points: VARNA_RANK[groom.rashi - 1] >= VARNA_RANK[bride.rashi - 1] ? 1 : 0, groom: varnaName(groom.rashi), bride: varnaName(bride.rashi) });

  const vg = vashyaOf(groom.rashi, groom.moonDegree);
  const vb = vashyaOf(bride.rashi, bride.moonDegree);
  out.push({ id: "vashya", label: "Vashya", max: 2, points: VASHYA_POINTS[vg][vb], groom: vg, bride: vb });

  const taraOk = (from: number, to: number) => ![3, 5, 7].includes(count(from, to, 27) % 9);
  const tara = (taraOk(bride.nakshatra, groom.nakshatra) ? 1.5 : 0) + (taraOk(groom.nakshatra, bride.nakshatra) ? 1.5 : 0);
  out.push({ id: "tara", label: "Tara", max: 3, points: tara, groom: `${count(bride.nakshatra, groom.nakshatra, 27)} from bride`, bride: `${count(groom.nakshatra, bride.nakshatra, 27)} from groom` });

  const yg = YONI[groom.nakshatra - 1];
  const yb = YONI[bride.nakshatra - 1];
  out.push({ id: "yoni", label: "Yoni", max: 4, points: yg === yb ? 4 : yoniEnemy(yg, yb) ? 0 : 2, groom: yg, bride: yb, note: yg === yb || yoniEnemy(yg, yb) ? undefined : "Friendly and neutral pairs both get 2 in this first version." });

  out.push({ id: "maitri", label: "Graha Maitri", max: 5, points: maitri(lg, lb), groom: lg, bride: lb });

  const gg = GANA[groom.nakshatra - 1];
  const gb = GANA[bride.nakshatra - 1];
  out.push({ id: "gana", label: "Gana", max: 6, points: GANA_POINTS[gg][gb], groom: gg, bride: gb });

  const d = count(groom.rashi, bride.rashi, 12);
  let bhakootDosha = [2, 12, 5, 9, 6, 8].includes(d);
  if (bhakootDosha && (lg === lb || (rel(lg, lb) === 1 && rel(lb, lg) === 1))) {
    bhakootDosha = false;
    cancellations.push("Bhakoot dosha is cancelled because the two Moon-sign lords are the same or friends.");
  }
  out.push({ id: "bhakoot", label: "Bhakoot", max: 7, points: [2, 12, 5, 9, 6, 8].includes(d) ? 0 : 7, groom: `sign ${groom.rashi}`, bride: `${d} from groom` });

  const ng = nadiOf(groom.nakshatra);
  const nb = nadiOf(bride.nakshatra);
  let nadiDosha = ng === nb;
  if (nadiDosha && ((groom.rashi === bride.rashi && groom.nakshatra !== bride.nakshatra) || (groom.nakshatra === bride.nakshatra && groom.rashi !== bride.rashi))) {
    nadiDosha = false;
    cancellations.push("Nadi dosha is cancelled: same Moon sign with different Nakshatras, or the same Nakshatra in different signs.");
  }
  out.push({ id: "nadi", label: "Nadi", max: 8, points: ng === nb ? 0 : 8, groom: ng, bride: nb });

  return { kootas: out, total: out.reduce((s, k) => s + k.points, 0), nadiDosha, bhakootDosha, cancellations };
}

// ---- Manglik ----
// Round 26: three ways, chosen by JYOTISH_RULE_MANGLIK (ruleSettings.ts).
//   popular  Mars in 1, 2, 4, 7, 8 or 12 counted from the Lagna, the Moon and
//            Venus; one = mild, two or more = strong.
//   bphs     Mars in 1, 4, 7, 8 or 12 from the Lagna only (from the Moon
//            without a birth time); any benefic joining or aspecting Mars
//            cancels it.
//   weighted Same houses as popular, weighted Moon 100%, Venus 50%, Lagna 25%
//            (Astro Secrets and KP), with its longer list of cancellations.
// A Manglik marrying a Manglik cancels it in every style (see matchCharts).

const MANGLIK_HOUSES = new Set([1, 2, 4, 7, 8, 12]);
const BPHS_MANGLIK_HOUSES = new Set([1, 4, 7, 8, 12]);

export interface Manglik {
  style: "popular" | "bphs" | "weighted";
  fromLagna: boolean | null;
  fromMoon: boolean;
  fromVenus: boolean;
  /** "none", "mild" or "strong" (see the style notes above). */
  level: "none" | "mild" | "strong";
  /** Weighted style only: 0 to 100. */
  percent: number | null;
  cancelledBy: string[];
}

export function manglik(c: BirthChart, rules: JyotishRules = jyotishRules()): Manglik {
  const style = rules.manglik;
  const mars = c.grahas.find((g) => g.id === "mars")!;
  const sign = (id: GrahaId) => c.grahas.find((g) => g.id === id)!.rashi;
  const aspects = (id: GrahaId, target: number) => aspectHouses(id).some((n) => count(sign(id), target, 12) === n);
  const cancelledBy: string[] = [];

  if (style === "bphs") {
    const base = c.lagna ? c.lagna.rashi : sign("moon");
    const hit = BPHS_MANGLIK_HOUSES.has(count(base, mars.rashi, 12));
    if (hit) {
      const benefics = beneficsOf(c, rules);
      const helper = [...benefics].find((b) => sign(b) === mars.rashi || aspects(b, mars.rashi));
      if (helper) cancelledBy.push(`${helper[0].toUpperCase()}${helper.slice(1)} joins or aspects Mars.`);
    }
    return {
      style,
      fromLagna: c.lagna ? hit : null,
      fromMoon: c.lagna ? false : hit,
      fromVenus: false,
      level: hit ? "strong" : "none",
      percent: null,
      cancelledBy,
    };
  }

  const from = (base: number) => MANGLIK_HOUSES.has(count(base, mars.rashi, 12));
  const fromLagna = c.lagna ? from(c.lagna.rashi) : null;
  const fromMoon = from(sign("moon"));
  const fromVenus = from(sign("venus"));
  const hits = [fromLagna, fromMoon, fromVenus].filter(Boolean).length;
  if (hits > 0) {
    if ([1, 8, 10].includes(mars.rashi)) cancelledBy.push("Mars is in its own sign or exalted (Mesha, Vrishchika or Makara).");
    if (sign("jupiter") === mars.rashi || aspects("jupiter", mars.rashi)) cancelledBy.push("Jupiter is with Mars or aspects it.");
    const h = c.lagna ? count(c.lagna.rashi, mars.rashi, 12) : null;
    const special: Record<number, number[]> = { 2: [3, 6], 4: [1, 8], 7: [4, 10], 8: [9, 12], 12: [2, 7] };
    if (h && special[h]?.includes(mars.rashi)) cancelledBy.push(`Mars in the ${h}th house in this sign is a classical exception.`);
    if (style === "weighted") {
      if (sign("moon") === mars.rashi) cancelledBy.push("Mars is with the Moon.");
      if (sign("saturn") === mars.rashi || aspects("saturn", mars.rashi)) cancelledBy.push("Saturn is with Mars or aspects it.");
      if (mars.rashi === 4) cancelledBy.push("Mars is debilitated (Karka).");
      if ([4, 8, 12].includes(mars.rashi)) cancelledBy.push("Mars is in a water sign.");
      if ([5, 11].includes(mars.rashi)) cancelledBy.push("Mars is in Simha or Kumbha.");
    }
  }
  if (style === "weighted") {
    const percent = Math.min(100, (fromLagna ? 25 : 0) + (fromMoon ? 100 : 0) + (fromVenus ? 50 : 0));
    return { style, fromLagna, fromMoon, fromVenus, level: percent === 0 ? "none" : percent < 50 ? "mild" : "strong", percent, cancelledBy };
  }
  return { style, fromLagna, fromMoon, fromVenus, level: hits === 0 ? "none" : hits === 1 ? "mild" : "strong", percent: null, cancelledBy };
}

// ---- Poruthams ----

export interface Porutham {
  id: (typeof PORUTHAMS)[number];
  ok: boolean;
  detail: string;
}

export function poruthams(groom: Person, bride: Person): Porutham[] {
  const n = count(bride.nakshatra, groom.nakshatra, 27);
  const s = count(bride.rashi, groom.rashi, 12);
  const lg = SIGN_LORD[groom.rashi];
  const lb = SIGN_LORD[bride.rashi];
  const gg = GANA[groom.nakshatra - 1];
  const gb = GANA[bride.nakshatra - 1];
  return [
    { id: "dina", ok: [2, 4, 6, 8, 0].includes(n % 9), detail: `Groom's star is ${n} from the bride's` },
    { id: "gana", ok: gg === gb || (gg === "deva" && gb === "manushya") || (gg === "manushya" && gb === "deva"), detail: `${gg} and ${gb}` },
    { id: "mahendra", ok: [4, 7, 10, 13, 16, 19, 22, 25].includes(n), detail: `${n} from the bride's star` },
    { id: "stree_deergha", ok: n > 13, detail: `${n} stars apart (more than 13 is good, first version)` },
    { id: "yoni", ok: !yoniEnemy(YONI[groom.nakshatra - 1], YONI[bride.nakshatra - 1]), detail: `${YONI[groom.nakshatra - 1]} and ${YONI[bride.nakshatra - 1]}` },
    { id: "rasi", ok: ![2, 6, 8, 12].includes(s), detail: `Groom's sign is ${s} from the bride's` },
    { id: "rasyadhipathi", ok: lg === lb || (rel(lg, lb) >= 0 && rel(lb, lg) >= 0), detail: `${lg} and ${lb}` },
    { id: "vasya", ok: (VASYA_SIGNS[bride.rashi] ?? []).includes(groom.rashi) || (VASYA_SIGNS[groom.rashi] ?? []).includes(bride.rashi), detail: `signs ${bride.rashi} and ${groom.rashi}` },
    { id: "rajju", ok: rajjuOf(groom.nakshatra) !== rajjuOf(bride.nakshatra), detail: `${rajjuOf(groom.nakshatra)} and ${rajjuOf(bride.nakshatra)}` },
    { id: "vedha", ok: !VEDHA.some(([a, b]) => (a === groom.nakshatra && b === bride.nakshatra) || (b === groom.nakshatra && a === bride.nakshatra)), detail: "Stars that obstruct each other" },
  ];
}

// ---- synastry ----

export interface Overlay {
  owner: "groom" | "bride";
  graha: GrahaId;
  /** House in the other person's chart (from their Lagna, or Moon without a birth time). */
  house: number;
}

export function synastry(groom: BirthChart, bride: BirthChart): Overlay[] {
  const base = (c: BirthChart) => c.lagna?.rashi ?? c.summary.moonRashi;
  const out: Overlay[] = [];
  for (const [owner, mine, theirs] of [["groom", groom, bride], ["bride", bride, groom]] as const) {
    for (const g of ["moon", "venus", "mars", "jupiter"] as GrahaId[]) {
      const sign = mine.grahas.find((x) => x.id === g)!.rashi;
      out.push({ owner, graha: g, house: count(base(theirs), sign, 12) });
    }
  }
  return out;
}

export interface MatchResult {
  guna: ReturnType<typeof gunaMilan>;
  scoreKey: "match.score.high" | "match.score.good" | "match.score.low";
  manglik: { groom: Manglik; bride: Manglik; bothManglik: boolean };
  poruthams: Porutham[];
  synastry: Overlay[];
  dasaPorutham: DasaPorutham;
  notes: string[];
}

// ---- Dasa Porutham (round 29) ----
// In our own words, following KP Reader 4's view that this is a weak check
// beside each person's own chart:
//   1. the Mahadasha lords both people were born in should not be enemies
//   2. Dasa Sandhi: both should not change Mahadasha within six months of
//      each other (checked over the next 30 years)
//   3. the same Mahadasha lord running for both at once is shown for the
//      astrologer, not counted against the match

export interface DasaPorutham {
  birthLords: { groom: GrahaId; bride: GrahaId; relation: "friends" | "neutral" | "enemies" };
  sandhi: Array<{ groomChange: string; brideChange: string; groomNext: GrahaId; brideNext: GrahaId }>;
  sameLord: Array<{ lord: GrahaId; from: string; to: string }>;
  ok: boolean;
  key: "match.dasa_porutham";
}

const NODE_AS: Record<string, Planet7> = { rahu: "saturn", ketu: "mars" };
const asPlanet = (g: GrahaId): Planet7 => (g === "rahu" || g === "ketu" ? NODE_AS[g] : (g as Planet7));

export function dasaPorutham(groom: BirthChart, bride: BirthChart, now = new Date()): DasaPorutham {
  const moon = (c: BirthChart) => c.grahas.find((x) => x.id === "moon")!.longitude;
  const vg = vimshottari(moon(groom), new Date(groom.birth.utc));
  const vb = vimshottari(moon(bride), new Date(bride.birth.utc));
  const lg = vg.balance.lord;
  const lb = vb.balance.lord;
  const a = asPlanet(lg), b = asPlanet(lb);
  const ra = a === b ? 1 : (NATURAL[a][b] ?? 0);
  const rb = a === b ? 1 : (NATURAL[b][a] ?? 0);
  const relation = ra < 0 && rb < 0 ? "enemies" : ra > 0 && rb > 0 ? "friends" : "neutral";
  const from = now.getTime();
  const until = from + 30 * 365.25 * 86_400_000;
  const changes = (v: typeof vg) =>
    v.mahadashas.slice(1).map((m) => ({ at: Date.parse(m.start), lord: m.lord })).filter((c) => c.at >= from && c.at <= until);
  const cg = changes(vg), cb = changes(vb);
  const HALF_YEAR = 182.6 * 86_400_000;
  const sandhi = cg.flatMap((x) => cb.filter((y) => Math.abs(x.at - y.at) <= HALF_YEAR).map((y) => ({
    groomChange: new Date(x.at).toISOString(), brideChange: new Date(y.at).toISOString(), groomNext: x.lord, brideNext: y.lord,
  })));
  const sameLord: DasaPorutham["sameLord"] = [];
  for (const m of vg.mahadashas) {
    for (const n of vb.mahadashas) {
      if (m.lord !== n.lord) continue;
      const s = Math.max(Date.parse(m.start), Date.parse(n.start), from);
      const e = Math.min(Date.parse(m.end), Date.parse(n.end), until);
      if (e > s) sameLord.push({ lord: m.lord, from: new Date(s).toISOString(), to: new Date(e).toISOString() });
    }
  }
  return { birthLords: { groom: lg, bride: lb, relation }, sandhi, sameLord, ok: relation !== "enemies" && sandhi.length === 0, key: "match.dasa_porutham" };
}

export function matchCharts(groom: BirthChart, bride: BirthChart): MatchResult {
  const g = personOf(groom);
  const b = personOf(bride);
  const guna = gunaMilan(g, b);
  const mg = manglik(groom);
  const mb = manglik(bride);
  const bothManglik = mg.level !== "none" && mb.level !== "none";
  return {
    guna,
    scoreKey: guna.total >= 28 ? "match.score.high" : guna.total >= 18 ? "match.score.good" : "match.score.low",
    manglik: { groom: mg, bride: mb, bothManglik },
    poruthams: poruthams(g, b),
    synastry: synastry(groom, bride),
    dasaPorutham: dasaPorutham(groom, bride),
    notes: [
      "Guna Milan looks only at the two Moons. A full match also weighs the 7th house, Navamsa and Dashas.",
      "Vashya, Yoni and Gana tables vary between schools; this first version is for the astrologer to confirm.",
      "Dasa Porutham is a weak check (KP Reader 4): each person's own chart for health, long life and harmony matters more.",
      ...(bothManglik ? ["Both charts are Manglik, which traditionally cancels the dosha for the couple."] : []),
    ],
  };
}
