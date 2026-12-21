// -----------------------------------------------------------------------------
// Jyotish Mitra round 35 — chart-reading basics from P.V.R. Narasimha Rao's
// textbook (Vedic Astrology: An Integrated Approach), in our own words.
//
//   functionalNature  Yogakaraka, functional benefics, neutrals and malefics
//                     for the Lagna (the book's table of the rule: trine
//                     lords good; 3rd, 6th, 11th lords bad; a natural benefic
//                     owning a quadrant turns bad, a natural malefic neutral;
//                     2nd, 8th, 12th lords neutral; owning a quadrant and a
//                     trine makes a Yogakaraka). The Moon for movable Lagnas
//                     follows its phase: waxing it is a functional malefic,
//                     waning it is neutral. Rahu and Ketu are not ranked.
//   badhaka           The Badhaka sign and lord for the Lagna: the 11th from a
//                     movable sign, the 9th from a fixed one, the 7th from a
//                     dual one (Aquarius and Scorpio also give Rahu and Ketu).
//   rasiDrishti       Sign aspects: a movable sign aspects the fixed signs but
//                     the one next to it, a fixed sign the movable ones but
//                     the one next to it, a dual sign the other dual signs.
//   grahaArudhas      Each planet's Arudha: count from the planet to its
//                     (stronger) own sign, count as many again; if that lands
//                     in the 1st or 7th from the planet, take the 10th from it.
//   sreeLagna         Sree Lagna (wealth): the Lagna plus the share of its
//                     Nakshatra the Moon has covered, applied to 360 degrees.
// -----------------------------------------------------------------------------
import { norm360, type GrahaId } from "./astro.js";
import type { BirthChart } from "./chartService.js";
import { EXALTATION_SIGN, SIGN_LORD, type Planet7 } from "./dignity.js";
import { registerCatalogEntries } from "./textCatalog.js";

registerCatalogEntries({ id: "chart_basics", label: "Chart basics: functional planets, Badhaka, sign aspects" }, [
  { key: "basics.functional", label: "Functional benefics and malefics: what they mean", hasTone: false },
  { key: "basics.yogakaraka", label: "Yogakaraka: what it means", hasTone: false },
  { key: "basics.badhaka", label: "Badhaka: what it means", hasTone: false },
  { key: "basics.rasi_drishti", label: "Sign aspects (Rasi Drishti): what they mean", hasTone: false },
  { key: "basics.graha_arudha", label: "Planet Arudhas: what they mean", hasTone: false },
  { key: "basics.sree_lagna", label: "Sree Lagna: what it means", hasTone: false },
]);

type Fn = { yogakaraka: Planet7[]; benefic: Planet7[]; neutral: Planet7[]; malefic: Planet7[] };
/** Functional nature by Lagna sign (1 = Aries). The Moon is left out for movable signs other than Cancer. */
const FUNCTIONAL: Record<number, Fn> = {
  1: { yogakaraka: [], benefic: ["sun", "mars", "jupiter"], neutral: [], malefic: ["mercury", "venus", "saturn"] },
  2: { yogakaraka: ["saturn"], benefic: ["sun", "mercury", "saturn"], neutral: ["mars"], malefic: ["moon", "jupiter", "venus"] },
  3: { yogakaraka: [], benefic: ["venus"], neutral: ["moon", "mercury", "saturn"], malefic: ["sun", "mars", "jupiter"] },
  4: { yogakaraka: ["mars"], benefic: ["moon", "mars", "jupiter"], neutral: ["sun", "saturn"], malefic: ["mercury", "venus"] },
  5: { yogakaraka: ["mars"], benefic: ["sun", "mars", "jupiter"], neutral: ["moon"], malefic: ["mercury", "venus", "saturn"] },
  6: { yogakaraka: [], benefic: ["mercury", "venus"], neutral: ["sun", "saturn"], malefic: ["moon", "mars", "jupiter"] },
  7: { yogakaraka: ["saturn"], benefic: ["mercury", "venus", "saturn"], neutral: [], malefic: ["sun", "mars", "jupiter"] },
  8: { yogakaraka: [], benefic: ["moon", "jupiter"], neutral: ["sun", "mars"], malefic: ["mercury", "venus", "saturn"] },
  9: { yogakaraka: [], benefic: ["sun", "mars"], neutral: ["moon", "mercury", "jupiter"], malefic: ["venus", "saturn"] },
  10: { yogakaraka: ["venus"], benefic: ["venus", "mercury", "saturn"], neutral: ["sun"], malefic: ["mars", "jupiter"] },
  11: { yogakaraka: ["venus"], benefic: ["venus", "saturn"], neutral: ["sun", "mercury"], malefic: ["moon", "mars", "jupiter"] },
  12: { yogakaraka: [], benefic: ["moon", "mars"], neutral: ["jupiter"], malefic: ["sun", "mercury", "venus", "saturn"] },
};

const wrap = (n: number) => ((((n - 1) % 12) + 12) % 12) + 1;
const count = (from: number, to: number) => ((to - from + 12) % 12) + 1;
const modality = (sign: number) => (sign - 1) % 3; // 0 movable, 1 fixed, 2 dual

export function functionalNature(chart: BirthChart) {
  const lagna = chart.lagna?.rashi ?? chart.summary.moonRashi;
  const fn = FUNCTIONAL[lagna];
  const benefic = [...fn.benefic];
  const neutral = [...fn.neutral];
  const malefic = [...fn.malefic];
  let moonNote: string | null = null;
  if (![...benefic, ...neutral, ...malefic].includes("moon")) {
    const sun = chart.grahas.find((g) => g.id === "sun")!.longitude;
    const moon = chart.grahas.find((g) => g.id === "moon")!.longitude;
    const waxing = norm360(moon - sun) < 180;
    (waxing ? malefic : neutral).push("moon");
    moonNote = waxing ? "The Moon is waxing, so owning a quadrant makes it a functional malefic." : "The Moon is waning, so owning a quadrant leaves it neutral.";
  }
  return { fromLagna: !!chart.lagna, lagna, yogakaraka: fn.yogakaraka, benefic, neutral, malefic, moonNote, keys: ["basics.functional", "basics.yogakaraka"] };
}

export function badhakaFor(sign: number): { sign: number; lords: GrahaId[] } {
  const b = wrap(sign + [10, 8, 6][modality(sign)]);
  const lords: GrahaId[] = [SIGN_LORD[b]];
  if (b === 11) lords.push("rahu");
  if (b === 8) lords.push("ketu");
  return { sign: b, lords };
}

export function badhaka(chart: BirthChart) {
  const lagna = chart.lagna?.rashi ?? chart.summary.moonRashi;
  const b = badhakaFor(lagna);
  return { ...b, house: count(lagna, b.sign), planetsInIt: chart.grahas.filter((g) => g.rashi === b.sign).map((g) => g.id), key: "basics.badhaka" };
}

/** The signs a sign aspects by Rasi Drishti. */
export function rasiAspects(sign: number): number[] {
  const m = modality(sign);
  const all = Array.from({ length: 12 }, (_, i) => i + 1);
  if (m === 2) return all.filter((s) => s !== sign && modality(s) === 2);
  const want = m === 0 ? 1 : 0;
  const next = m === 0 ? wrap(sign + 1) : wrap(sign - 1);
  return all.filter((s) => modality(s) === want && s !== next);
}

export function rasiDrishti(chart: BirthChart) {
  const lagna = chart.lagna?.rashi ?? null;
  return {
    planets: chart.grahas.map((g) => {
      const signs = rasiAspects(g.rashi);
      return {
        planet: g.id,
        sign: g.rashi,
        aspects: signs,
        houses: lagna ? signs.map((s) => count(lagna, s)) : null,
        planetsAspected: chart.grahas.filter((x) => signs.includes(x.rashi)).map((x) => x.id),
      };
    }),
    key: "basics.rasi_drishti",
  };
}

const OWN: Record<GrahaId, number[]> = {
  sun: [5], moon: [4], mars: [1, 8], mercury: [3, 6], jupiter: [9, 12], venus: [2, 7], saturn: [10, 11], rahu: [11], ketu: [8],
};

/**
 * The stronger of two signs, by the textbook's rules in order (the same rules
 * serve Narayana Dasa in round 36):
 *  1. more planets in it;
 *  2. more of Jupiter, Mercury and the sign's lord in it or aspecting it by
 *     sign aspect;
 *  3. an exalted planet in it;
 *  4. its lord in a sign of the other oddity (odd/even) from it;
 *  5. a dual over a fixed over a movable sign;
 *  6. its lord further on in its sign (nodes counted from the sign's end).
 */
export function strongerSign(chart: BirthChart, a: number, b: number): number {
  const signOf = (id: GrahaId) => chart.grahas.find((g) => g.id === id)!.rashi;
  const advance = (id: GrahaId) => {
    const g = chart.grahas.find((x) => x.id === id)!;
    return id === "rahu" || id === "ketu" ? 30 - g.degreeInRashi : g.degreeInRashi;
  };
  const score = (s: number): number[] => {
    const inIt = chart.grahas.filter((g) => g.rashi === s);
    const lord = SIGN_LORD[s] as GrahaId;
    const reaches = (id: GrahaId) => signOf(id) === s || rasiAspects(signOf(id)).includes(s);
    const helpers = new Set<GrahaId>(["jupiter", "mercury", lord]);
    const exalted = inIt.some((g) => g.id !== "rahu" && g.id !== "ketu" && EXALTATION_SIGN[g.id as Planet7] === s);
    return [inIt.length, [...helpers].filter(reaches).length, exalted ? 1 : 0, signOf(lord) % 2 !== s % 2 ? 1 : 0, modality(s), advance(lord)];
  };
  const x = score(a);
  const y = score(b);
  for (let i = 0; i < x.length; i++) if (x[i] !== y[i]) return x[i] > y[i] ? a : b;
  return a;
}

export function grahaArudhas(chart: BirthChart) {
  const lagna = chart.lagna?.rashi ?? null;
  return chart.grahas.map((g) => {
    const own = OWN[g.id];
    const ownSign = own.length === 2 ? strongerSign(chart, own[0], own[1]) : own[0];
    const n = count(g.rashi, ownSign);
    let pada = wrap(ownSign + n - 1);
    if (pada === g.rashi || pada === wrap(g.rashi + 6)) pada = wrap(pada + 9);
    return { planet: g.id, sign: pada, houseFromLagna: lagna ? count(lagna, pada) : null, ownSignUsed: ownSign };
  });
}

export function sreeLagna(chart: BirthChart) {
  if (!chart.lagna) return null;
  const moon = chart.grahas.find((g) => g.id === "moon")!.longitude;
  const span = 360 / 27;
  const covered = (norm360(moon) % span) / span;
  const lon = norm360(chart.lagna.longitude + covered * 360);
  return { longitude: Math.round(lon * 1e4) / 1e4, rashi: Math.floor(lon / 30) + 1, house: count(chart.lagna.rashi, Math.floor(lon / 30) + 1), key: "basics.sree_lagna" };
}

export function chartBasics(chart: BirthChart) {
  return {
    functional: functionalNature(chart),
    badhaka: badhaka(chart),
    rasiDrishti: rasiDrishti(chart),
    grahaArudhas: { items: grahaArudhas(chart), key: "basics.graha_arudha" },
    sreeLagna: sreeLagna(chart),
  };
}
