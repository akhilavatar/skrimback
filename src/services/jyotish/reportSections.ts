// -----------------------------------------------------------------------------
// Jyotish Mitra round 25 — the report sections that were missing.
//
//   ghataChakra         the months, Tithis, weekday, Nakshatra and sign to
//                       avoid for new starts, by the Moon sign
//   avakahada           one person's Varna, Vashya, Yoni, Gana, Nadi, Paya
//                       and element (for matching)
//   jaiminiKarakas      the seven Chara Karakas (by degrees) and the fixed
//                       (Sthira) ones
//   arudhas             A1..A12 (A12 is the Upapada), with the two Jaimini
//                       exceptions
//   upagrahas           Dhuma, Vyatipata, Parivesha, Indrachapa, Upaketu
//                       (from the Sun) and the time-based ones (Kaala,
//                       Paridhi, Mrityu, Ardhaprahara, Yamakantaka, Kodanda,
//                       Gulika, Mandi)
//   avasthas            Baladi (age), Jagradadi (awake), Deeptadi (mood),
//                       with the sign's nature, gender and element
//   bhavaSpashta        Sripati house cusps (madhya) and their edges
//                       (sandhi), and Bhava Chalit: the house each planet
//                       falls in by those edges
//   ishtaKashta         Ishta and Kashta Phala from Uchcha and Cheshta Bala
//   bhavaBala           house strength (lord's Shadbala + direction + aspects)
//   dashaSupport        an index per planet and life area, -100..100 (our
//                       own score from placement and meaning, not Shadbala)
//   sookshmaPrana       the 4th and 5th Vimshottari levels for now
//   friendships         natural, temporal (Tatkalika) and five-fold tables
//   aspects             which houses and planets each planet aspects
//   shodashaVarga       the sign of every planet in all 16 vargas, and the
//                       Vimshopaka strength out of 20
//
// Conventions that differ between schools are listed in SECTION_NOTES for
// the astrologer to confirm.
// -----------------------------------------------------------------------------
import { GRAHA_ORDER, norm360, siderealAscendant, siderealMidheaven, sunDay, type GrahaId } from "./astro.js";
import type { BirthChart } from "./chartService.js";
import { jyotishRules, type JyotishRules } from "./ruleSettings.js";
import { currentVimshottari } from "./dasha.js";
import {
  aspectHouses,
  compoundRel,
  DEBILITATION_SIGN,
  dignityOf,
  EXALTATION_SIGN,
  NATURAL,
  OWN_SIGNS,
  PLANETS7,
  SIGN_LORD,
  temporalRel,
  type Compound,
  type Dignity,
  type Planet7,
} from "./dignity.js";
import { VIMSHOTTARI } from "./kp.js";
import { GANA, nadiOf, VARNA_RANK, vashyaOf, YONI } from "./matching.js";
import type { Shadbala } from "./shadbala.js";
import { registerCatalogEntries } from "./textCatalog.js";
import { VARGAS, vargaSign, type Varga } from "./vargas.js";

export const SECTION_NOTES = [
  "Ghata Chakra: month, Tithi group, weekday, Nakshatra and sign by the Moon sign (Muhurta texts). Yoga, Karana and Prahara are left out until the astrologer confirms a table.",
  "Chara Karakas: seven (Sun to Saturn) by degrees in sign; the eight-karaka way with Rahu is a setting for the astrologer.",
  "Arudhas: Scorpio and Aquarius use Mars and Saturn as lords for now.",
  "Gulika is the Lagna at the start of Saturn's part of the day (or night); Mandi at its middle. Paridhi and Kodanda follow the Moon's and Venus's parts.",
  "Deeptadi Avasthas use a simple dignity mapping; Lajjitadi and Sayanadi Avasthas are not worked out yet.",
  "Bhava Bala here is the lord's Shadbala plus a direction and an aspect part, a simpler version of the full BPHS method.",
  "Dasha support indices are our own score from placement and meaning. They are not Shadbala and not percentages.",
];

registerCatalogEntries({ id: "sections", label: "Report sections (round 25)" }, [
  { key: "section.ghata", label: "Ghata Chakra: what it is", hasTone: false },
  { key: "section.avakahada", label: "Avakahada Chakra: what it is", hasTone: false },
  { key: "section.karakas", label: "Jaimini Karakas: what they are", hasTone: false },
  { key: "section.arudhas", label: "Arudhas and Upapada: what they are", hasTone: false },
  { key: "section.upagrahas", label: "Upagrahas: what they are", hasTone: false },
  { key: "section.avasthas", label: "Avasthas: what they are", hasTone: false },
  { key: "section.bhava_spashta", label: "Bhava Spashta and Bhava Chalit", hasTone: false },
  { key: "section.ishta_kashta", label: "Ishta and Kashta Phala", hasTone: false },
  { key: "section.bhava_bala", label: "Bhava Bala (house strength)", hasTone: false },
  { key: "section.dasha_support", label: "Dasha support indices: how to read them", hasTone: false },
  { key: "section.sookshma_prana", label: "Sookshma and Prana Dasha", hasTone: false },
  { key: "section.friendships", label: "Planetary friendships (natural, Tatkalika, five-fold)", hasTone: false },
  { key: "section.aspects", label: "Aspect tables", hasTone: false },
  { key: "section.shodasha", label: "Shodasha Varga table and Vimshopaka Bala", hasTone: false },
]);

const signOf = (chart: BirthChart, g: GrahaId) => chart.grahas.find((x) => x.id === g)!.rashi;
const lonOf = (chart: BirthChart, g: GrahaId) => chart.grahas.find((x) => x.id === g)!.longitude;
const wrap = (s: number) => ((((s - 1) % 12) + 12) % 12) + 1;
const count = (from: number, to: number) => ((to - from + 12) % 12) + 1;

// ---- Ghata Chakra ----

const TITHI_GROUP: Record<string, number[]> = { nanda: [1, 6, 11], bhadra: [2, 7, 12], jaya: [3, 8, 13], rikta: [4, 9, 14], poorna: [5, 10, 15] };
/** By Moon sign 1..12: [month, Tithi group, weekday 0=Sunday, Nakshatra 1..27, ghata sign]. */
const GHATA: Array<[string, keyof typeof TITHI_GROUP, number, number, number]> = [
  ["Kartika", "nanda", 0, 10, 1],
  ["Margashirsha", "poorna", 6, 13, 6],
  ["Ashadha", "bhadra", 1, 15, 11],
  ["Pausha", "bhadra", 3, 17, 5],
  ["Jyeshtha", "jaya", 6, 19, 10],
  ["Bhadrapada", "poorna", 6, 22, 3],
  ["Magha", "rikta", 4, 24, 9],
  ["Ashwin", "nanda", 5, 27, 2],
  ["Shravana", "jaya", 5, 2, 12],
  ["Vaishakha", "rikta", 2, 4, 1],
  ["Chaitra", "jaya", 4, 6, 3],
  ["Phalguna", "poorna", 5, 9, 11],
];
const WEEKDAYS = ["Sunday", "Monday", "Tuesday", "Wednesday", "Thursday", "Friday", "Saturday"];

export function ghataChakra(moonRashi: number) {
  const [month, group, wd, nakshatra, sign] = GHATA[moonRashi - 1];
  return { month, tithis: TITHI_GROUP[group], weekday: WEEKDAYS[wd], nakshatra, sign, key: "section.ghata" };
}

// ---- Avakahada ----

const VASHYA_LABEL: Record<string, string> = { chatushpada: "Chatushpada", manava: "Manava", jalachara: "Jalachara", vanachara: "Vanachara", keeta: "Keeta" };
const VARNA_NAME = ["", "Shudra", "Vaishya", "Kshatriya", "Brahmin"];
const ELEMENT = ["Fire", "Earth", "Air", "Water"] as const;

export function avakahada(chart: BirthChart) {
  const moon = chart.grahas.find((g) => g.id === "moon")!;
  const pHouse = chart.lagna ? count(chart.lagna.rashi, moon.rashi) : null;
  const paya = pHouse === null ? null : [1, 6, 11].includes(pHouse) ? "Gold" : [2, 5, 9].includes(pHouse) ? "Silver" : [3, 7, 10].includes(pHouse) ? "Copper" : "Iron";
  const v = vashyaOf(moon.rashi, moon.degreeInRashi);
  return {
    nakshatra: moon.nakshatra,
    pada: moon.pada,
    rashi: moon.rashi,
    rashiLord: SIGN_LORD[moon.rashi],
    nakshatraLord: moon.nakshatraLord,
    varna: VARNA_NAME[VARNA_RANK[moon.rashi - 1]],
    vashya: VASHYA_LABEL[v] ?? v,
    yoni: YONI[moon.nakshatra - 1],
    gana: GANA[moon.nakshatra - 1],
    nadi: nadiOf(moon.nakshatra),
    element: ELEMENT[(moon.rashi - 1) % 4],
    paya,
    key: "section.avakahada",
  };
}

// ---- Jaimini Karakas ----

export const CHARA_KARAKAS = ["Atmakaraka", "Amatyakaraka", "Bhratrukaraka", "Matrukaraka", "Putrakaraka", "Gnatikaraka", "Darakaraka"] as const;
export const STHIRA_KARAKA: Record<Planet7, string> = {
  sun: "Pitri (father)", moon: "Matri (mother)", mars: "Bhratri (siblings)", mercury: "Gnati (relatives)", jupiter: "Putra (children)", venus: "Dara (spouse)", saturn: "Ayu (longevity)",
};

export const CHARA_KARAKAS_8 = ["Atmakaraka", "Amatyakaraka", "Bhratrukaraka", "Matrukaraka", "Pitrukaraka", "Putrakaraka", "Gnatikaraka", "Darakaraka"] as const;

/**
 * Chara Karakas by degrees in the sign, highest first. Round 26 setting
 * JYOTISH_RULE_CHARA_KARAKAS: "7" (Sun to Saturn) or "8", which adds Rahu
 * with its degrees counted back from the end of its sign and a Pitrukaraka.
 */
export function jaiminiKarakas(chart: BirthChart, rules: JyotishRules = jyotishRules()) {
  const deg = (id: GrahaId) => chart.grahas.find((x) => x.id === id)!.degreeInRashi;
  const eight = rules.charaKarakas === "8";
  const counted = (id: GrahaId) => (id === "rahu" ? 30 - deg(id) : deg(id));
  const ids: GrahaId[] = eight ? [...PLANETS7, "rahu"] : [...PLANETS7];
  const sorted = ids.sort((a, b) => counted(b) - counted(a));
  const names: readonly string[] = eight ? CHARA_KARAKAS_8 : CHARA_KARAKAS;
  return {
    scheme: eight ? 8 : 7,
    chara: sorted.map((p, i) => ({ planet: p, karaka: names[i], degreeInRashi: deg(p), countedDegree: Math.round(counted(p) * 100) / 100 })),
    sthira: PLANETS7.map((p) => ({ planet: p, karaka: STHIRA_KARAKA[p] })),
    key: "section.karakas",
  };
}

// ---- Arudhas ----

export function arudhas(chart: BirthChart) {
  if (!chart.lagna) return null;
  const lagna = chart.lagna.rashi;
  return Array.from({ length: 12 }, (_, i) => {
    const house = i + 1;
    const hSign = wrap(lagna + i);
    const lord = SIGN_LORD[hSign];
    const lSign = signOf(chart, lord);
    let pada = wrap(lSign + count(hSign, lSign) - 1);
    if (pada === hSign) pada = wrap(hSign + 9); // falls in the house itself: take the 10th from it
    else if (pada === wrap(hSign + 6)) pada = wrap(hSign + 3); // falls in the 7th: take the 4th from the house
    return { house, name: house === 1 ? "Arudha Lagna (A1)" : house === 12 ? "Upapada (A12)" : `A${house}`, sign: pada, houseFromLagna: count(lagna, pada) };
  });
}

// ---- Upagrahas ----

export interface UpagrahaPoint {
  id: string;
  name: string;
  longitude: number;
  rashi: number;
}

/** Lords of the eight parts of the day, from the weekday's lord; the 8th part has no lord. */
const WEEK_LORDS: Planet7[] = ["sun", "moon", "mars", "mercury", "jupiter", "venus", "saturn"];
const TIME_UPAGRAHA: Record<Planet7, { id: string; name: string }> = {
  sun: { id: "kaala", name: "Kaala" },
  moon: { id: "paridhi", name: "Paridhi" },
  mars: { id: "mrityu", name: "Mrityu" },
  mercury: { id: "ardhaprahara", name: "Ardhaprahara" },
  jupiter: { id: "yamakantaka", name: "Yamakantaka" },
  venus: { id: "kodanda", name: "Kodanda" },
  saturn: { id: "gulika", name: "Gulika" },
};

export function upagrahas(chart: BirthChart): UpagrahaPoint[] {
  const pt = (id: string, name: string, lon: number): UpagrahaPoint => ({ id, name, longitude: Math.round(norm360(lon) * 1e4) / 1e4, rashi: Math.floor(norm360(lon) / 30) + 1 });
  const sun = lonOf(chart, "sun");
  const dhuma = norm360(sun + 133 + 20 / 60);
  const vyatipata = norm360(360 - dhuma);
  const parivesha = norm360(vyatipata + 180);
  const indrachapa = norm360(360 - parivesha);
  const upaketu = norm360(indrachapa + 16 + 40 / 60);
  const out = [pt("dhuma", "Dhuma", dhuma), pt("vyatipata", "Vyatipata", vyatipata), pt("parivesha", "Parivesha", parivesha), pt("indrachapa", "Indrachapa", indrachapa), pt("upaketu", "Upaketu", upaketu)];
  if (!chart.lagna) return out;

  const utc = new Date(chart.birth.utc);
  const day = sunDay(utc, chart.birth.latitude, chart.birth.longitude);
  if (!day.sunrise || !day.sunset || !day.nextSunrise) return out;
  const isDay = day.isDay;
  const start = isDay ? day.sunrise : day.sunset;
  const end = isDay ? day.sunset : day.nextSunrise;
  // The weekday runs from sunrise: a night birth belongs to the day that began at the last sunrise.
  const local = new Date(day.sunrise.getTime() + chart.birth.offsetSeconds * 1000);
  const wd = local.getUTCDay();
  const first = isDay ? wd : (wd + 4) % 7;
  const part = (end.getTime() - start.getTime()) / 8;
  const ascAt = (ms: number) => siderealAscendant(new Date(ms), chart.birth.latitude, chart.birth.longitude);
  for (let i = 0; i < 7; i++) {
    const lord = WEEK_LORDS[(first + i) % 7];
    const t0 = start.getTime() + i * part;
    const u = TIME_UPAGRAHA[lord];
    out.push(pt(u.id, u.name, ascAt(t0)));
    if (lord === "saturn") out.push(pt("mandi", "Mandi", ascAt(t0 + part / 2)));
  }
  return out;
}

// ---- Avasthas ----

const BALADI = ["Bala (infant)", "Kumara (youth)", "Yuva (adult)", "Vriddha (old)", "Mrita (dead)"] as const;
const SIGN_NATURE = ["Chara (movable)", "Sthira (fixed)", "Dwi (dual)"] as const;

export function avasthas(chart: BirthChart) {
  const signs = Object.fromEntries(PLANETS7.map((p) => [p, signOf(chart, p)])) as Record<Planet7, number>;
  return chart.grahas.map((g) => {
    const odd = g.rashi % 2 === 1;
    const part = Math.min(4, Math.floor(g.degreeInRashi / 6));
    const baladi = BALADI[odd ? part : 4 - part];
    const dignity: Dignity | null = g.id === "rahu" || g.id === "ketu" ? null : dignityOf(g.id as Planet7, g.rashi, g.degreeInRashi, signs);
    const jagradadi = !dignity ? null : ["exalted", "moolatrikona", "own"].includes(dignity) ? "Jagrat (awake)" : ["great_friend", "friend", "neutral"].includes(dignity) ? "Swapna (dreaming)" : "Sushupti (asleep)";
    const deeptadi = !dignity
      ? null
      : g.combust
        ? "Vikala (combust)"
        : ({ exalted: "Deepta (bright)", moolatrikona: "Swastha (at ease)", own: "Swastha (at ease)", great_friend: "Mudita (glad)", friend: "Shanta (calm)", neutral: "Deena (poor)", enemy: "Dukhita (sad)", great_enemy: "Khala (troubled)", debilitated: "Kopa (angry)" } as Record<Dignity, string>)[dignity];
    return {
      planet: g.id,
      baladi,
      jagradadi,
      deeptadi,
      signNature: SIGN_NATURE[(g.rashi - 1) % 3],
      signGender: odd ? "Male" : "Female",
      element: ELEMENT[(g.rashi - 1) % 4],
      dignity,
    };
  });
}

// ---- Bhava Spashta (Sripati) and Bhava Chalit ----

export function bhavaSpashta(chart: BirthChart) {
  if (!chart.lagna || chart.birth.timeAccuracy === "unknown") return null;
  const asc = chart.lagna.longitude;
  const mc = siderealMidheaven(new Date(chart.birth.utc), chart.birth.longitude);
  const ic = norm360(mc + 180);
  const dsc = norm360(asc + 180);
  const between = (a: number, b: number, k: number) => norm360(a + (norm360(b - a) * k) / 3);
  const madhya = [
    asc, between(asc, ic, 1), between(asc, ic, 2),
    ic, between(ic, dsc, 1), between(ic, dsc, 2),
    dsc, between(dsc, mc, 1), between(dsc, mc, 2),
    mc, between(mc, asc, 1), between(mc, asc, 2),
  ];
  // Sandhi (edge) between two cusps is the midpoint.
  const sandhiStart = madhya.map((m, i) => norm360(madhya[(i + 11) % 12] + norm360(m - madhya[(i + 11) % 12]) / 2));
  const houseOf = (lon: number) => {
    for (let i = 0; i < 12; i++) {
      const s = sandhiStart[i];
      const e = sandhiStart[(i + 1) % 12];
      if (norm360(lon - s) < norm360(e - s)) return i + 1;
    }
    return 1;
  };
  return {
    houses: madhya.map((m, i) => ({ house: i + 1, madhya: Math.round(m * 1e4) / 1e4, sandhiStart: Math.round(sandhiStart[i] * 1e4) / 1e4 })),
    chalit: chart.grahas.map((g) => ({ planet: g.id, house: houseOf(g.longitude), signHouse: g.house })),
  };
}

// ---- Ishta / Kashta Phala ----

export function ishtaKashta(sb: Shadbala | null) {
  if (!sb) return null;
  return sb.rows.map((r) => {
    const u = Math.min(60, Math.max(0, r.sthana.uchcha));
    const c = Math.min(60, Math.max(0, r.cheshta));
    return { planet: r.planet, ishta: Math.round(Math.sqrt(u * c) * 100) / 100, kashta: Math.round(Math.sqrt((60 - u) * (60 - c)) * 100) / 100 };
  });
}

// ---- Bhava Bala (simplified) ----

/** Strongest house for each sign's kind: human signs in the 1st, water in the 4th, insects in the 7th, four-footed in the 10th. */
const SIGN_KIND_BEST: Record<number, number> = { 1: 10, 2: 10, 3: 1, 4: 4, 5: 10, 6: 1, 7: 1, 8: 7, 9: 1, 10: 4, 11: 1, 12: 4 };

export function bhavaBala(chart: BirthChart, sb: Shadbala | null) {
  if (!sb || !chart.lagna) return null;
  const lagna = chart.lagna.rashi;
  return Array.from({ length: 12 }, (_, i) => {
    const house = i + 1;
    const sign = wrap(lagna + i);
    const lord = SIGN_LORD[sign];
    const lordVirupas = sb.rows.find((r) => r.planet === lord)?.totalVirupas ?? 0;
    // Direction part: 60 virupas when the house is where its sign is strongest, less by distance.
    const best = SIGN_KIND_BEST[sign];
    const dist = Math.min(Math.abs(house - best), 12 - Math.abs(house - best));
    const dig = Math.round((60 * (6 - dist)) / 6);
    // Aspect part: +15 for each benefic and -15 for each malefic that aspects or sits in the house.
    let drishti = 0;
    for (const g of chart.grahas) {
      const touches = g.house === house || aspectHouses(g.id).some((n) => wrap(g.rashi + n - 1) === sign);
      if (!touches) continue;
      drishti += ["jupiter", "venus", "mercury", "moon"].includes(g.id) ? 15 : -15;
    }
    const total = lordVirupas + dig + drishti;
    return { house, sign, lord, lordVirupas: Math.round(lordVirupas * 100) / 100, dig, drishti, total: Math.round(total * 100) / 100, rupas: Math.round((total / 60) * 100) / 100 };
  });
}

// ---- Dasha support indices ----

export const SUPPORT_AREAS: Array<{ id: string; label: string; houses: number[]; karakas: GrahaId[] }> = [
  { id: "intelligence", label: "Intelligence", houses: [5, 4, 9], karakas: ["mercury", "jupiter"] },
  { id: "efficiency", label: "Efficiency", houses: [3, 6, 10], karakas: ["mars", "sun"] },
  { id: "family", label: "Love and family", houses: [2, 4, 7], karakas: ["venus", "moon"] },
  { id: "health", label: "Health", houses: [1, 6, 8], karakas: ["sun", "moon"] },
  { id: "social", label: "Social life", houses: [11, 3, 7], karakas: ["mercury", "venus"] },
  { id: "career", label: "Career and business", houses: [10, 7, 11], karakas: ["saturn", "sun", "mercury"] },
  { id: "finance", label: "Finance", houses: [2, 11, 9], karakas: ["jupiter", "venus"] },
];
const DIGNITY_POINTS: Record<Dignity, number> = { exalted: 40, moolatrikona: 32, own: 28, great_friend: 18, friend: 10, neutral: 0, enemy: -12, great_enemy: -20, debilitated: -40 };

export function dashaSupport(chart: BirthChart) {
  const base = chart.lagna?.rashi ?? chart.summary.moonRashi;
  const signs = Object.fromEntries(PLANETS7.map((p) => [p, signOf(chart, p)])) as Record<Planet7, number>;
  const rows = GRAHA_ORDER.map((g) => {
    const x = chart.grahas.find((y) => y.id === g)!;
    const house = count(base, x.rashi);
    const dig = g === "rahu" || g === "ketu" ? 0 : DIGNITY_POINTS[dignityOf(g as Planet7, x.rashi, x.degreeInRashi, signs)];
    const place = [1, 4, 7, 10, 5, 9].includes(house) ? 20 : [6, 8, 12].includes(house) ? -25 : 0;
    const owned = (PLANETS7 as GrahaId[]).includes(g) ? OWN_SIGNS[g as Planet7].map((s) => count(base, s)) : [];
    const scores: Record<string, number> = {};
    for (const a of SUPPORT_AREAS) {
      let s = dig + place;
      if (a.houses.includes(house)) s += 15;
      if (owned.some((h) => a.houses.includes(h))) s += 20;
      if (owned.some((h) => [6, 8, 12].includes(h)) && !a.houses.some((h) => [6, 8].includes(h))) s -= 10;
      if (a.karakas.includes(g)) s += 15;
      if (x.combust) s -= 10;
      scores[a.id] = Math.max(-100, Math.min(100, Math.round(s)));
    }
    return { planet: g, scores };
  });
  const average = Object.fromEntries(SUPPORT_AREAS.map((a) => [a.id, Math.round(rows.reduce((t, r) => t + r.scores[a.id], 0) / rows.length)]));
  return { areas: SUPPORT_AREAS.map(({ id, label }) => ({ id, label })), rows, average, key: "section.dasha_support" };
}

// ---- Sookshma and Prana ----

const YEARS = Object.fromEntries(VIMSHOTTARI) as Record<GrahaId, number>;
const ORDER = VIMSHOTTARI.map(([g]) => g);

/** The nine sub-periods of a period, in Vimshottari order from its own lord. */
export function subPeriods(lord: GrahaId, startMs: number, endMs: number) {
  const len = endMs - startMs;
  const i0 = ORDER.indexOf(lord);
  let t = startMs;
  return Array.from({ length: 9 }, (_, k) => {
    const g = ORDER[(i0 + k) % 9];
    const d = (len * YEARS[g]) / 120;
    const p = { lord: g, start: new Date(t).toISOString(), end: new Date(t + d).toISOString() };
    t += d;
    return p;
  });
}

export function sookshmaPrana(chart: BirthChart, now = new Date()) {
  const moon = chart.grahas.find((g) => g.id === "moon")!;
  const cur = currentVimshottari(moon.longitude, new Date(chart.birth.utc), now.getTime());
  if (!cur) return null;
  const pd = cur.pratyantar;
  const sookshmas = subPeriods(pd.lord, Date.parse(pd.start), Date.parse(pd.end));
  const sNow = sookshmas.find((s) => Date.parse(s.start) <= now.getTime() && Date.parse(s.end) > now.getTime()) ?? sookshmas[0];
  const pranas = subPeriods(sNow.lord, Date.parse(sNow.start), Date.parse(sNow.end));
  return { mahadasha: cur.mahadasha.lord, antardasha: cur.antardasha.lord, pratyantar: pd, sookshmas, currentSookshma: sNow, pranas };
}

// ---- friendships ----

export function friendships(chart: BirthChart) {
  const signs = Object.fromEntries(PLANETS7.map((p) => [p, signOf(chart, p)])) as Record<Planet7, number>;
  const natural = PLANETS7.map((a) => ({ planet: a, with: PLANETS7.filter((b) => b !== a).map((b) => ({ planet: b, rel: (NATURAL[a][b] ?? 0) === 1 ? "friend" : NATURAL[a][b] === -1 ? "enemy" : "neutral" })) }));
  const temporal = PLANETS7.map((a) => ({ planet: a, with: PLANETS7.filter((b) => b !== a).map((b) => ({ planet: b, rel: temporalRel(signs[a], signs[b]) === 1 ? "friend" : "enemy" })) }));
  const compound = PLANETS7.map((a) => ({ planet: a, with: PLANETS7.filter((b) => b !== a).map((b) => ({ planet: b, rel: compoundRel(a, b, signs[a], signs[b]) as Compound })) }));
  return { natural, temporal, compound };
}

// ---- aspects ----

export function aspects(chart: BirthChart) {
  const base = chart.lagna?.rashi ?? chart.summary.moonRashi;
  return chart.grahas.map((g) => {
    const aspSigns = aspectHouses(g.id).map((n) => wrap(g.rashi + n - 1));
    return {
      planet: g.id,
      houses: aspSigns.map((s) => count(base, s)),
      planets: chart.grahas.filter((o) => o.id !== g.id && aspSigns.includes(o.rashi)).map((o) => o.id),
    };
  });
}

// ---- Shodasha Varga and Vimshopaka ----

const VIMSHOPAKA_WEIGHT: Record<Varga, number> = {
  D1: 3.5, D2: 1, D3: 1, D4: 0.5, D7: 0.5, D9: 3, D10: 0.5, D12: 0.5, D16: 2, D20: 0.5, D24: 0.5, D27: 0.5, D30: 1, D40: 0.5, D45: 0.5, D60: 4,
};
const REL_POINTS: Record<Compound | "own", number> = { own: 20, great_friend: 18, friend: 15, neutral: 10, enemy: 7, great_enemy: 5 };

export function shodashaVarga(chart: BirthChart) {
  const rasiSigns = Object.fromEntries(PLANETS7.map((p) => [p, signOf(chart, p)])) as Record<Planet7, number>;
  const table = VARGAS.map((v) => ({
    varga: v,
    lagna: chart.lagna && chart.birth.timeAccuracy !== "unknown" ? vargaSign(v, chart.lagna.longitude) : null,
    signs: Object.fromEntries(chart.grahas.map((g) => [g.id, vargaSign(v, g.longitude)])) as Record<GrahaId, number>,
  }));
  const vimshopaka = PLANETS7.map((p) => {
    let total = 0;
    for (const row of table) {
      const s = row.signs[p];
      const lord = SIGN_LORD[s];
      const pts = OWN_SIGNS[p].includes(s) || EXALTATION_SIGN[p] === s ? REL_POINTS.own : DEBILITATION_SIGN[p] === s ? REL_POINTS.great_enemy : lord === p ? REL_POINTS.own : REL_POINTS[compoundRel(p, lord, rasiSigns[p], rasiSigns[lord])];
      total += (pts * VIMSHOPAKA_WEIGHT[row.varga]) / 20;
    }
    return { planet: p, points: Math.round(total * 100) / 100 };
  });
  return { table, vimshopaka };
}

// ---- all together ----

export function reportSections(chart: BirthChart, sb: Shadbala | null, now = new Date()) {
  return {
    ghata: ghataChakra(chart.summary.moonRashi),
    avakahada: avakahada(chart),
    karakas: jaiminiKarakas(chart),
    arudhas: arudhas(chart),
    upagrahas: upagrahas(chart),
    avasthas: avasthas(chart),
    bhavaSpashta: bhavaSpashta(chart),
    ishtaKashta: ishtaKashta(sb),
    bhavaBala: bhavaBala(chart, sb),
    dashaSupport: dashaSupport(chart),
    sookshmaPrana: sookshmaPrana(chart, now),
    friendships: friendships(chart),
    aspects: aspects(chart),
    shodasha: shodashaVarga(chart),
    notes: SECTION_NOTES,
  };
}
