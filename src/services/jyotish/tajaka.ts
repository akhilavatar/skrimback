// -----------------------------------------------------------------------------
// Jyotish Mitra round 37 — the full Varshaphal (Tajaka yearly reading), from
// P.V.R. Narasimha Rao's textbook (Vedic Astrology: An Integrated Approach,
// chapters 28–30), in our own words. It builds on `varshaphal()` in gochar.ts,
// which casts the solar return chart and finds the Muntha.
//
//   Day or night   The year is a "day" year when the return falls between
//                  sunrise and sunset at the chosen place.
//   Muntha         Natal Lagna moved one sign a year; its house in the year's
//                  chart gives the year's tone (9, 10, 11 best; 1, 2, 3, 5
//                  good; 4 and 7 mixed; 6, 8, 12 hard).
//   Tajaka aspects By sign: same sign (conjunction), 2/12 (semi-sextile),
//                  3/11 (sextile), 4/10 (square), 5/9 (trine), 7 (opposition);
//                  6/8 have none. Orbs (deeptamsa): Sun 15, Moon 12, Mars 8,
//                  Mercury 7, Jupiter 9, Venus 7, Saturn 9. Two planets are
//                  "in orb" when each is within the other's orb (the smaller).
//   Harsha bala    Four sources of 5 units: special house, exaltation or own
//                  sign, feminine/masculine houses, and day/night year.
//   Pancha vargeeya Kshetra (30/15/7.5), Uchcha (0–20), Hadda (15/7.5/3.75),
//                  Drekkana (10/5/2.5) and Navamsa (5/2.5/1.25), summed and
//                  divided by 4. The book gives own, friend and enemy only;
//                  we give a neutral planet the middle of friend and enemy.
//   Year lord      Five candidates (Sun's or Moon's sign lord, natal Lagna
//                  lord, Muntha lord, year Lagna lord, Triraasi lord). Those
//                  with a trine or sextile on the year's Lagna are short-listed
//                  and the strongest wins; then any aspect; then a very strong
//                  one; else the first candidate.
//   Tajaka yogas   All 16 of Tajika Neelakanthi (round 39), on the yearly
//                  chart only, seven planets (Rahu and Ketu left out):
//                  Ishkavala, Induvara, Ithasala (present, complete, future),
//                  Eesarpha, Nakta, Yamaya, Manahoo, Kamboola, Gairi-Kamboola,
//                  Khallasara, Radda, Duhphali-Kutta, Duttota, Thambira,
//                  Kutta and Durupha. Where the textbook's wording and its
//                  example disagree we follow the example, which matches the
//                  usual reading of Neelakanthi:
//                    Duhphali-Kutta: the slower planet strong (own sign,
//                      exalted or Pancha vargeeya 10+) and the faster weak.
//                    Durupha: both planets of an Ithasala weak (debilitated,
//                      combust, retrograde or in the 6th, 8th or 12th), where
//                      Radda needs only one.
//                    Kutta: a planet in the Lagna aspected by a planet in its
//                      own or exaltation sign placed in a quadrant or the
//                      house after one.
//   Sahams         A − B + C, reversed at night unless the formula says the
//                  same for both; 30° more when C is not on the way from B to
//                  A. Death, bad death, imprisonment, adultery and chronic
//                  disease sahams are left out on purpose.
//   Mudda Dasha    Vimshottari squeezed into the year (days = years × 3 solar
//                  days); first lord = natal first lord moved on by the years
//                  completed; the first Dasha gets the unspent share of the
//                  natal Moon's Nakshatra.
//   Patyayini      Lagna and the seven planets ordered by degrees in their
//                  signs; each Dasha in proportion to the gap from the one
//                  before it.
//   Months         Twelve monthly charts (Sun 30° further each time), each
//                  with its Lagna and its month lord (six candidates: the five
//                  above for the month's chart plus the year lord).
// -----------------------------------------------------------------------------
import { angleDiff, norm360, siderealBodyLongitude, sunDay, type GrahaId, type NodeType } from "./astro.js";
import { buildChart, type BirthChart } from "./chartService.js";
import { DEBILITATION_SIGN, EXALTATION_POINT, EXALTATION_SIGN, NATURAL, OWN_SIGNS, PLANETS7, SIGN_LORD, type Planet7 } from "./dignity.js";
import type { Varshaphal } from "./gochar.js";
import { registerCatalogEntries } from "./textCatalog.js";
import { vargaSign } from "./vargas.js";

const DAY = 86_400_000;
const houseFrom = (sign: number, from: number) => ((sign - from + 12) % 12) + 1;
const signOf = (lon: number) => Math.min(12, Math.floor(norm360(lon) / 30) + 1);
const degIn = (lon: number) => norm360(lon) - (signOf(lon) - 1) * 30;
const round = (n: number, d = 2) => Math.round(n * 10 ** d) / 10 ** d;

export const DEEPTAMSA: Record<Planet7, number> = { sun: 15, moon: 12, mars: 8, mercury: 7, jupiter: 9, venus: 7, saturn: 9 };
/** Slowest first. */
const SPEED_ORDER: Planet7[] = ["saturn", "jupiter", "mars", "sun", "venus", "mercury", "moon"];
const faster = (a: Planet7, b: Planet7) => SPEED_ORDER.indexOf(a) > SPEED_ORDER.indexOf(b);

export type TajakaAspect = "conjunction" | "semi_sextile" | "sextile" | "square" | "trine" | "opposition";
const ASPECT_BY_HOUSE: Record<number, TajakaAspect | null> = {
  1: "conjunction", 2: "semi_sextile", 3: "sextile", 4: "square", 5: "trine", 6: null,
  7: "opposition", 8: null, 9: "trine", 10: "square", 11: "sextile", 12: "semi_sextile",
};
export const tajakaAspect = (signA: number, signB: number): TajakaAspect | null => ASPECT_BY_HOUSE[houseFrom(signB, signA)];
const BENEFIC_ASPECTS = new Set<TajakaAspect>(["trine", "sextile"]);
const MALEFIC_ASPECTS = new Set<TajakaAspect>(["conjunction", "square", "opposition"]);

// ---- text keys ----
const SAHAM_DEFS: Array<{ key: string; label: string; a: string; b: string; c: string; same?: boolean }> = [
  { key: "punya", label: "Punya (fortune, good deeds)", a: "moon", b: "sun", c: "lagna" },
  { key: "vidya", label: "Vidya (education)", a: "sun", b: "moon", c: "lagna" },
  { key: "yasas", label: "Yasas (fame)", a: "jupiter", b: "punya", c: "lagna" },
  { key: "mitra", label: "Mitra (friends)", a: "jupiter", b: "punya", c: "venus" },
  { key: "mahatmya", label: "Mahatmya (greatness)", a: "punya", b: "mars", c: "lagna" },
  { key: "asha", label: "Asha (desires)", a: "saturn", b: "mars", c: "lagna" },
  { key: "samartha", label: "Samartha (ability, enterprise)", a: "mars", b: "lagnaLord", c: "lagna" },
  { key: "bhratri", label: "Bhratri (brothers and sisters)", a: "jupiter", b: "saturn", c: "lagna", same: true },
  { key: "gaurava", label: "Gaurava (respect)", a: "jupiter", b: "moon", c: "sun" },
  { key: "pitri", label: "Pitri (father)", a: "saturn", b: "sun", c: "lagna" },
  { key: "rajya", label: "Rajya (power, position)", a: "saturn", b: "sun", c: "lagna" },
  { key: "matri", label: "Matri (mother)", a: "moon", b: "venus", c: "lagna" },
  { key: "putra", label: "Putra (children)", a: "jupiter", b: "moon", c: "lagna" },
  { key: "jeeva", label: "Jeeva (life energy)", a: "saturn", b: "jupiter", c: "lagna" },
  { key: "karma", label: "Karma (work)", a: "mars", b: "mercury", c: "lagna" },
  { key: "roga", label: "Roga (health care)", a: "lagna", b: "moon", c: "lagna" },
  { key: "kali", label: "Kali (hard times)", a: "jupiter", b: "mars", c: "lagna" },
  { key: "sastra", label: "Sastra (learning, sciences)", a: "jupiter", b: "saturn", c: "mercury" },
  { key: "bandhu", label: "Bandhu (relatives)", a: "mercury", b: "moon", c: "lagna" },
  { key: "paradesa", label: "Paradesa (foreign lands)", a: "h9", b: "lord9", c: "lagna", same: true },
  { key: "artha", label: "Artha (money)", a: "h2", b: "lord2", c: "lagna", same: true },
  { key: "vanik", label: "Vanik (trade)", a: "moon", b: "mercury", c: "lagna" },
  { key: "karyasiddhi", label: "Karyasiddhi (success in efforts)", a: "saturn", b: "sun", c: "sunSignLord" },
  { key: "vivaha", label: "Vivaha (marriage)", a: "venus", b: "saturn", c: "lagna" },
  { key: "santapa", label: "Santapa (sadness)", a: "saturn", b: "moon", c: "h6" },
  { key: "sraddha", label: "Sraddha (devotion)", a: "venus", b: "mars", c: "lagna" },
  { key: "preeti", label: "Preeti (love, attachment)", a: "sastra", b: "punya", c: "lagna" },
  { key: "vyapara", label: "Vyapara (business)", a: "mars", b: "saturn", c: "lagna", same: true },
  { key: "satru", label: "Satru (rivals)", a: "mars", b: "saturn", c: "lagna" },
  { key: "jalapatana", label: "Jalapatana (crossing the sea)", a: "cancer15", b: "saturn", c: "lagna" },
  { key: "labha", label: "Labha (gains)", a: "h11", b: "lord11", c: "lagna", same: true },
];

export const TAJAKA_YOGAS = [
  "ishkavala", "induvara", "ithasala", "eesarpha", "nakta", "yamaya", "manahoo", "kamboola",
  "gairi_kamboola", "khallasara", "radda", "duhphali_kutta", "duttota", "thambira", "kutta", "durupha",
] as const;
export type TajakaYoga = (typeof TAJAKA_YOGAS)[number];

registerCatalogEntries({ id: "tajaka", label: "Varshaphal: Tajaka yearly reading" }, [
  { key: "tajaka.intro", label: "Tajaka yearly reading: what it is", hasTone: false },
  { key: "tajaka.day_night", label: "Day year and night year", hasTone: false },
  ...Array.from({ length: 12 }, (_, i) => ({ key: `tajaka.muntha.house.${i + 1}`, label: `Muntha in house ${i + 1} of the year's chart`, hasTone: true })),
  { key: "tajaka.year_lord", label: "Lord of the year: what it means", hasTone: false },
  ...PLANETS7.map((p) => ({ key: `tajaka.year_lord.${p}`, label: `Lord of the year: ${p}`, hasTone: true })),
  { key: "tajaka.aspects", label: "Tajaka aspects and orbs", hasTone: false },
  { key: "tajaka.harsha", label: "Harsha bala", hasTone: false },
  { key: "tajaka.pancha_vargeeya", label: "Pancha vargeeya bala", hasTone: false },
  ...TAJAKA_YOGAS.map((y) => ({ key: `tajaka.yoga.${y}`, label: `Tajaka yoga: ${y}`, hasTone: true })),
  { key: "tajaka.sahams", label: "Sahams: what they are", hasTone: false },
  ...SAHAM_DEFS.map((s) => ({ key: `tajaka.saham.${s.key}`, label: `Saham: ${s.label}`, hasTone: false })),
  { key: "tajaka.mudda", label: "Mudda Dasha (yearly Vimshottari)", hasTone: false },
  { key: "tajaka.patyayini", label: "Patyayini Dasha", hasTone: false },
  { key: "tajaka.months", label: "Monthly charts and month lords", hasTone: false },
]);

// ---- strength ----
const HADDA: Record<number, Array<[number, Planet7]>> = {
  1: [[6, "jupiter"], [12, "venus"], [20, "mercury"], [25, "mars"], [30, "saturn"]],
  2: [[8, "venus"], [14, "mercury"], [22, "jupiter"], [27, "saturn"], [30, "mars"]],
  3: [[6, "mercury"], [12, "venus"], [17, "jupiter"], [24, "mars"], [30, "saturn"]],
  4: [[7, "mars"], [13, "venus"], [19, "mercury"], [26, "jupiter"], [30, "saturn"]],
  5: [[6, "jupiter"], [11, "venus"], [18, "saturn"], [24, "mercury"], [30, "mars"]],
  6: [[7, "mercury"], [17, "venus"], [21, "jupiter"], [28, "mars"], [30, "saturn"]],
  7: [[6, "saturn"], [14, "mercury"], [21, "jupiter"], [28, "venus"], [30, "mars"]],
  8: [[7, "mars"], [11, "venus"], [19, "mercury"], [24, "jupiter"], [30, "saturn"]],
  9: [[12, "jupiter"], [17, "venus"], [21, "mercury"], [26, "mars"], [30, "saturn"]],
  10: [[7, "mercury"], [14, "jupiter"], [22, "venus"], [26, "saturn"], [30, "mars"]],
  11: [[7, "mercury"], [13, "venus"], [20, "jupiter"], [25, "mars"], [30, "saturn"]],
  12: [[12, "venus"], [16, "jupiter"], [19, "mercury"], [28, "mars"], [30, "saturn"]],
};
export function haddaLord(lon: number): Planet7 {
  const deg = degIn(lon);
  return HADDA[signOf(lon)].find(([end]) => deg < end)?.[1] ?? HADDA[signOf(lon)][4][1];
}

/** own / friend / neutral / enemy weight: full, half, three-eighths, quarter. */
function relWeight(p: Planet7, lord: Planet7, full: number): number {
  if (p === lord) return full;
  const r = NATURAL[p][lord] ?? 0;
  return r === 1 ? full / 2 : r === -1 ? full / 4 : (full * 3) / 8;
}

export function uchchaBala(p: Planet7, lon: number): number {
  const deb = norm360(EXALTATION_POINT[p] + 180);
  const d = norm360(lon - deb);
  return round((20 * (d > 180 ? 360 - d : d)) / 180);
}

export function panchaVargeeya(p: Planet7, lon: number) {
  const kshetra = relWeight(p, SIGN_LORD[signOf(lon)], 30);
  const uchcha = uchchaBala(p, lon);
  const hadda = relWeight(p, haddaLord(lon), 15);
  const drekkana = relWeight(p, SIGN_LORD[vargaSign("D3", lon)], 10);
  const navamsa = relWeight(p, SIGN_LORD[vargaSign("D9", lon)], 5);
  const total = round((kshetra + uchcha + hadda + drekkana + navamsa) / 4);
  const level = total < 5 ? "weak" : total < 10 ? "ordinary" : total < 15 ? "strong" : total <= 20 ? "very_strong" : "exceptional";
  return { kshetra, uchcha, hadda, drekkana, navamsa, total, level };
}

const HARSHA_HOUSE: Record<Planet7, number> = { sun: 9, moon: 3, mars: 6, mercury: 1, jupiter: 11, venus: 5, saturn: 12 };
const FEMININE = new Set<Planet7>(["moon", "mercury", "venus", "saturn"]);
export function harshaBala(p: Planet7, sign: number, house: number, dayYear: boolean) {
  const place = HARSHA_HOUSE[p] === house ? 5 : 0;
  const dignity = EXALTATION_SIGN[p] === sign || OWN_SIGNS[p].includes(sign) ? 5 : 0;
  const fem = FEMININE.has(p);
  const gender = (fem ? [1, 2, 3, 7, 8, 9] : [4, 5, 6, 10, 11, 12]).includes(house) ? 5 : 0;
  const time = fem !== dayYear ? 5 : 0;
  return { place, dignity, gender, time, total: place + dignity + gender + time };
}

// ---- Year and month lords ----
const TRIRAASI: Record<number, [Planet7, Planet7]> = {
  1: ["sun", "jupiter"], 2: ["venus", "moon"], 3: ["saturn", "mercury"], 4: ["venus", "mars"],
  5: ["jupiter", "sun"], 6: ["moon", "venus"], 7: ["mercury", "saturn"], 8: ["mars", "venus"],
  9: ["saturn", "saturn"], 10: ["mars", "mars"], 11: ["jupiter", "jupiter"], 12: ["moon", "moon"],
};
export const triraasiLord = (lagnaSign: number, day: boolean): Planet7 => TRIRAASI[lagnaSign][day ? 0 : 1];

type Role = "sun_moon_sign" | "natal_lagna" | "muntha" | "year_lagna" | "triraasi" | "year_lord";
export interface LordCandidate { planet: Planet7; roles: Role[]; aspectOnLagna: TajakaAspect | null; strength: number }

const pos = (c: BirthChart, id: GrahaId) => c.grahas.find((g) => g.id === id)!;

export function pickLord(chart: BirthChart, list: Array<[Role, Planet7]>): { lord: Planet7; candidates: LordCandidate[]; reason: string } {
  const lagna = chart.lagna!.rashi;
  const byPlanet = new Map<Planet7, LordCandidate>();
  for (const [role, planet] of list) {
    const cur = byPlanet.get(planet);
    if (cur) cur.roles.push(role);
    else {
      const g = pos(chart, planet);
      byPlanet.set(planet, { planet, roles: [role], aspectOnLagna: tajakaAspect(g.rashi, lagna), strength: panchaVargeeya(planet, g.longitude).total });
    }
  }
  const candidates = [...byPlanet.values()];
  const best = (xs: LordCandidate[]) =>
    [...xs].sort((a, b) => (Math.abs(b.strength - a.strength) < 0.5 ? b.roles.length - a.roles.length : b.strength - a.strength))[0];
  const benefic = candidates.filter((c) => c.aspectOnLagna && BENEFIC_ASPECTS.has(c.aspectOnLagna));
  if (benefic.length) return { lord: best(benefic).planet, candidates, reason: "benefic_aspect" };
  const any = candidates.filter((c) => c.aspectOnLagna && MALEFIC_ASPECTS.has(c.aspectOnLagna));
  if (any.length) return { lord: best(any).planet, candidates, reason: "other_aspect" };
  const strong = candidates.filter((c) => c.strength >= 15);
  if (strong.length) return { lord: best(strong).planet, candidates, reason: "very_strong" };
  return { lord: list[0][1], candidates, reason: "first_candidate" };
}

/** Sun above the horizon at the chart moment (sunrise to sunset at the chart's place). */
const isDayChart = (c: BirthChart) => sunDay(new Date(c.birth.utc), c.birth.latitude, c.birth.longitude).isDay;

function lordCandidates(natal: BirthChart, c: BirthChart, munthaSign: number, day: boolean): Array<[Role, Planet7]> {
  const list: Array<[Role, Planet7]> = [["sun_moon_sign", SIGN_LORD[pos(c, day ? "sun" : "moon").rashi]]];
  if (natal.lagna) list.push(["natal_lagna", SIGN_LORD[natal.lagna.rashi]]);
  list.push(["muntha", SIGN_LORD[munthaSign]], ["year_lagna", SIGN_LORD[c.lagna!.rashi]], ["triraasi", triraasiLord(c.lagna!.rashi, day)]);
  return list;
}

// ---- Tajaka aspects and yogas ----
export interface TajakaPair {
  a: Planet7;
  b: Planet7;
  aspect: TajakaAspect;
  /** Gap between the two planets' degrees in their signs. */
  gap: number;
  inOrb: boolean;
  kind: "ithasala" | "eesarpha" | null;
  ithasala?: "poorna" | "vartamana" | "bhavishya";
}

type Pt = { id: Planet7; sign: number; deg: number; retro: boolean };

export function pairOf(x: Pt, y: Pt): TajakaPair | null {
  const aspect = tajakaAspect(x.sign, y.sign);
  if (!aspect) return null;
  const [fast, slow] = faster(x.id, y.id) ? [x, y] : [y, x];
  const orb = Math.min(DEEPTAMSA[fast.id], DEEPTAMSA[slow.id]);
  const gap = Math.abs(fast.deg - slow.deg);
  const inOrb = gap <= orb;
  // Applying when the faster planet is behind; a retrograde faster planet turns it round.
  const applying = (fast.deg < slow.deg) !== fast.retro;
  let kind: TajakaPair["kind"] = null;
  let ithasala: TajakaPair["ithasala"];
  if (applying && gap <= 1) [kind, ithasala] = ["ithasala", "poorna"];
  else if (applying && inOrb) [kind, ithasala] = ["ithasala", "vartamana"];
  else if (applying && gap - 1 <= orb) [kind, ithasala] = ["ithasala", "bhavishya"];
  else if (!applying && inOrb) kind = "eesarpha";
  return { a: slow.id, b: fast.id, aspect, gap: round(gap), inOrb, kind, ...(ithasala ? { ithasala } : {}) };
}

export interface YogaFound { yoga: TajakaYoga; planets: Planet7[]; note?: string }

export function tajakaYogas(c: BirthChart): { pairs: TajakaPair[]; yogas: YogaFound[] } {
  const pts: Pt[] = PLANETS7.map((id) => {
    const g = pos(c, id);
    return { id, sign: g.rashi, deg: g.degreeInRashi, retro: g.retrograde };
  });
  const P = new Map(pts.map((p) => [p.id, p]));
  const pairs: TajakaPair[] = [];
  for (let i = 0; i < pts.length; i++) for (let j = i + 1; j < pts.length; j++) {
    const p = pairOf(pts[i], pts[j]);
    if (p) pairs.push(p);
  }
  const key = (a: Planet7, b: Planet7) => [a, b].sort().join("+");
  const pairMap = new Map(pairs.map((p) => [key(p.a, p.b), p]));
  const ith = (a: Planet7, b: Planet7) => pairMap.get(key(a, b))?.kind === "ithasala";
  const yogas: YogaFound[] = [];
  const lagna = c.lagna?.rashi;

  if (lagna) {
    const houses = pts.map((p) => houseFrom(p.sign, lagna));
    const apoklima = (h: number) => h % 3 === 0;
    if (houses.every((h) => !apoklima(h))) yogas.push({ yoga: "ishkavala", planets: [] });
    if (houses.every(apoklima)) yogas.push({ yoga: "induvara", planets: [] });
  }

  const ithasalas = pairs.filter((p) => p.kind === "ithasala");
  for (const p of ithasalas) yogas.push({ yoga: "ithasala", planets: [p.a, p.b], note: p.ithasala });
  for (const p of pairs.filter((p) => p.kind === "eesarpha")) yogas.push({ yoga: "eesarpha", planets: [p.a, p.b] });

  // Nakta and Yamaya: two planets with no ithasala, joined by a third planet in ithasala with both.
  for (let i = 0; i < PLANETS7.length; i++) for (let j = i + 1; j < PLANETS7.length; j++) {
    const [a, b] = [PLANETS7[i], PLANETS7[j]];
    if (ith(a, b)) continue;
    for (const m of PLANETS7) {
      if (m === a || m === b || !ith(m, a) || !ith(m, b)) continue;
      if (faster(m, a) && faster(m, b)) yogas.push({ yoga: "nakta", planets: [a, b, m] });
      else if (faster(a, m) && faster(b, m)) yogas.push({ yoga: "yamaya", planets: [a, b, m] });
    }
  }

  for (const p of ithasalas) {
    const fast = P.get(p.b)!;
    // Manahoo: Mars or Saturn (not one of the pair) in the faster planet's sign, within its orb.
    for (const m of ["mars", "saturn"] as Planet7[]) {
      if (m === p.a || m === p.b) continue;
      const mp = P.get(m)!;
      if (mp.sign === fast.sign && Math.abs(mp.deg - fast.deg) <= DEEPTAMSA[fast.id]) yogas.push({ yoga: "manahoo", planets: [p.a, p.b, m] });
    }
    // Kamboola: the Moon in ithasala with one of the pair.
    if (p.a !== "moon" && p.b !== "moon" && (ith("moon", p.a) || ith("moon", p.b))) yogas.push({ yoga: "kamboola", planets: [p.a, p.b, "moon"] });
    // Radda: one of the pair debilitated, combust or weak.
    const weak = [p.a, p.b].filter((x) => {
      const g = pos(c, x);
      return DEBILITATION_SIGN[x] === g.rashi || g.combust || panchaVargeeya(x, g.longitude).total < 5;
    });
    if (weak.length) yogas.push({ yoga: "radda", planets: [p.a, p.b], note: weak.join(",") });
  }

  // Khallasara: the Lagna lord in the sign between the Moon and another planet, in ithasala with neither.
  if (lagna) {
    const ll = SIGN_LORD[lagna];
    const moon = P.get("moon")!;
    const lls = P.get(ll)!.sign;
    if (ll !== "moon") {
      for (const dir of [1, -1]) {
        if (lls !== ((moon.sign - 1 + dir + 12) % 12) + 1) continue;
        const far = ((moon.sign - 1 + 2 * dir + 24) % 12) + 1;
        for (const x of pts) {
          if (x.id === ll || x.id === "moon" || x.sign !== far) continue;
          if (!ith(ll, "moon") && !ith(ll, x.id)) yogas.push({ yoga: "khallasara", planets: [ll, "moon", x.id] });
        }
      }
    }
  }
  // ---- round 39: the other six of the sixteen ----
  const strong = (x: Planet7) => {
    const g = pos(c, x);
    return EXALTATION_SIGN[x] === g.rashi || OWN_SIGNS[x].includes(g.rashi) || panchaVargeeya(x, g.longitude).total >= 10;
  };
  const weakish = (x: Planet7) => {
    const g = pos(c, x);
    const lordRel = NATURAL[x][SIGN_LORD[g.rashi]] ?? 0;
    return DEBILITATION_SIGN[x] === g.rashi || (SIGN_LORD[g.rashi] !== x && lordRel === -1) || panchaVargeeya(x, g.longitude).total < 5;
  };
  const shifted = (p: Pt): Pt => ({ ...p, sign: (p.sign % 12) + 1, deg: 0 });
  const ithWith = (a: Pt, b: Pt) => pairOf(a, b)?.kind === "ithasala";

  for (const p of ithasalas) {
    const [slow, fast] = [p.a, p.b];
    // Gairi-Kamboola: the Moon in the last degree of a sign joins the pair once it moves on.
    const moon = P.get("moon")!;
    if (slow !== "moon" && fast !== "moon" && moon.deg >= 29 && !ith("moon", slow) && !ith("moon", fast)
        && EXALTATION_SIGN.moon !== moon.sign && DEBILITATION_SIGN.moon !== moon.sign) {
      const next = shifted(moon);
      if (ithWith(next, P.get(slow)!) || ithWith(next, P.get(fast)!)) yogas.push({ yoga: "gairi_kamboola", planets: [slow, fast, "moon"] });
    }
    // Duhphali-Kutta: the slower planet strong, the faster weak.
    const sg = pos(c, slow);
    if ((EXALTATION_SIGN[slow] === sg.rashi || OWN_SIGNS[slow].includes(sg.rashi) || panchaVargeeya(slow, sg.longitude).total >= 10) && weakish(fast) && !strong(fast)) {
      yogas.push({ yoga: "duhphali_kutta", planets: [slow, fast] });
    }
    // Duttota: both weak, and one of them in Ithasala with a strong third planet.
    if (weakish(slow) && weakish(fast)) {
      for (const m of PLANETS7) {
        if (m === slow || m === fast || !strong(m)) continue;
        if (ith(m, slow) || ith(m, fast)) {
          yogas.push({ yoga: "duttota", planets: [slow, fast, m] });
          break;
        }
      }
    }
    // Durupha: both planets of the Ithasala weak (debilitated, combust, retrograde or in a dusthana).
    if (lagna) {
      const bad = (x: Planet7) => {
        const g = pos(c, x);
        return DEBILITATION_SIGN[x] === g.rashi || g.combust || g.retrograde || [6, 8, 12].includes(houseFrom(g.rashi, lagna));
      };
      if (bad(slow) && bad(fast)) yogas.push({ yoga: "durupha", planets: [slow, fast] });
    }
  }

  // Thambira: a planet in the last degree of a sign forms Ithasala with a slower planet once it moves on.
  for (const x of pts) {
    if (x.deg < 29 || x.retro) continue;
    for (const y of pts) {
      if (y.id === x.id || !faster(x.id, y.id) || ith(x.id, y.id)) continue;
      if (ithWith(shifted(x), y)) yogas.push({ yoga: "thambira", planets: [y.id, x.id] });
    }
  }

  // Kutta: a planet in the Lagna aspected by a planet in its own or exaltation sign in a kendra or panaphara.
  if (lagna) {
    const inLagna = pts.filter((x) => x.sign === lagna);
    for (const x of inLagna) {
      for (const y of pts) {
        if (y.id === x.id) continue;
        const h = houseFrom(y.sign, lagna);
        const dignified = EXALTATION_SIGN[y.id] === y.sign || OWN_SIGNS[y.id].includes(y.sign);
        if (dignified && [1, 2, 4, 5, 7, 8, 10, 11].includes(h) && h !== 1 && tajakaAspect(y.sign, x.sign)) {
          yogas.push({ yoga: "kutta", planets: [x.id, y.id] });
        }
      }
    }
  }
  return { pairs, yogas };
}

// ---- Sahams ----
const between = (c: number, from: number, to: number) => norm360(c - from) < norm360(to - from);

export function sahams(c: BirthChart, day: boolean) {
  const L = c.lagna!.longitude;
  const lon = (id: Planet7) => pos(c, id).longitude;
  const lordLon = (house: number) => lon(SIGN_LORD[signOf(L + 30 * (house - 1))]);
  const done = new Map<string, number>();
  const ref = (r: string): number => {
    if (r === "lagna") return L;
    if (r === "lagnaLord") return lordLon(1);
    if (r === "cancer15") return 105;
    if (r === "sunSignLord") return lon(SIGN_LORD[pos(c, day ? "sun" : "moon").rashi]);
    if (/^h\d+$/.test(r)) return norm360(L + 30 * (Number(r.slice(1)) - 1));
    if (/^lord\d+$/.test(r)) return lordLon(Number(r.slice(4)));
    if (done.has(r)) return done.get(r)!;
    return lon(r as Planet7);
  };
  const out: Array<{ key: string; longitude: number; rashi: number; degree: number; lord: Planet7 }> = [];
  for (const s of SAHAM_DEFS) {
    let [a, b] = [s.a, s.b];
    if (s.key === "samartha" && SIGN_LORD[c.lagna!.rashi] === "mars") [a, b] = ["jupiter", "mars"];
    if (s.key === "karyasiddhi" && !day) b = "moon";
    else if (!day && !s.same && s.key !== "karyasiddhi") [a, b] = [b, a];
    const A = ref(a);
    const B = ref(b);
    const C = ref(s.c);
    let v = norm360(A - B + C);
    if (!between(C, B, A)) v = norm360(v + 30);
    done.set(s.key, v);
    out.push({ key: s.key, longitude: round(v), rashi: signOf(v), degree: round(degIn(v)), lord: SIGN_LORD[signOf(v)] });
  }
  return out;
}

// ---- Dashas inside the year ----
const MUDDA: Array<[GrahaId, number]> = [["sun", 18], ["moon", 30], ["mars", 21], ["rahu", 54], ["jupiter", 48], ["saturn", 57], ["mercury", 51], ["ketu", 21], ["venus", 60]];
const SOLAR_DAY = 365.2425 / 360;
const NAK_LORDS: GrahaId[] = ["ketu", "venus", "sun", "moon", "mars", "rahu", "jupiter", "saturn", "mercury"];

export interface YearPeriod { planet: string; start: string; end: string; days: number; sub: Array<{ planet: string; start: string; end: string }> }

export function muddaDasha(natalMoonLon: number, age: number, startMs: number): YearPeriod[] {
  const nakSpan = 360 / 27;
  const nak = Math.floor(norm360(natalMoonLon) / nakSpan);
  const natalFirst = NAK_LORDS[nak % 9];
  const n = MUDDA.findIndex(([p]) => p === natalFirst) + 1;
  const first = (n - 1 + age) % 9;
  const left = 1 - (norm360(natalMoonLon) - nak * nakSpan) / nakSpan;
  const out: YearPeriod[] = [];
  let t = startMs;
  const end = startMs + 360 * SOLAR_DAY * DAY;
  for (let k = 0; k < 10 && t < end - 1000; k++) {
    const [planet, d] = MUDDA[(first + k) % 9];
    const full = d * SOLAR_DAY * DAY;
    const fullStart = k === 0 ? t - full * (1 - left) : t;
    const stop = Math.min(end, fullStart + full);
    const sub: YearPeriod["sub"] = [];
    let s = fullStart;
    for (let j = 0; j < 9; j++) {
      const [sp, sd] = MUDDA[(first + k + j) % 9];
      const len = (full * sd) / 360;
      if (s + len > t && s < stop) sub.push({ planet: sp, start: new Date(Math.max(s, t)).toISOString(), end: new Date(Math.min(s + len, stop)).toISOString() });
      s += len;
    }
    out.push({ planet, start: new Date(t).toISOString(), end: new Date(stop).toISOString(), days: round((stop - t) / DAY, 1), sub });
    t = stop;
  }
  return out;
}

/** Patyayini from each point's degrees in its sign (Lagna and the seven planets). */
export function patyayiniDasha(krisamsas: Array<{ planet: string; deg: number }>, startMs: number): YearPeriod[] {
  const sorted = [...krisamsas].sort((a, b) => a.deg - b.deg);
  const max = sorted[sorted.length - 1].deg || 1;
  const parts = sorted.map((x, i) => ({ planet: x.planet, frac: (x.deg - (i ? sorted[i - 1].deg : 0)) / max }));
  const out: YearPeriod[] = [];
  let t = startMs;
  parts.forEach((p, i) => {
    const len = 365.2425 * p.frac * DAY;
    const sub: YearPeriod["sub"] = [];
    let s = t;
    for (let j = 0; j < parts.length; j++) {
      const q = parts[(i + j) % parts.length];
      const sl = len * q.frac;
      sub.push({ planet: q.planet, start: new Date(s).toISOString(), end: new Date(s + sl).toISOString() });
      s += sl;
    }
    out.push({ planet: p.planet, start: new Date(t).toISOString(), end: new Date(t + len).toISOString(), days: round(len / DAY, 2), sub });
    t += len;
  });
  return out;
}

// ---- Monthly charts ----
function sunReturn(targetLon: number, aroundMs: number): Date | null {
  const g = (ms: number) => angleDiff(siderealBodyLongitude("sun", new Date(ms)), targetLon);
  let lo = aroundMs - 5 * DAY;
  let hi = aroundMs + 5 * DAY;
  if (g(lo) > 0 || g(hi) < 0) return null;
  while (hi - lo > 1000) {
    const mid = (lo + hi) / 2;
    if (g(mid) < 0) lo = mid;
    else hi = mid;
  }
  return new Date(hi);
}

function chartAt(at: Date, place: { latitude: number; longitude: number }, nodeType: NodeType): BirthChart | null {
  const iso = at.toISOString();
  const r = buildChart({ date: iso.slice(0, 10), time: iso.slice(11, 19), timeAccuracy: "exact", latitude: place.latitude, longitude: place.longitude, utcOffsetMinutes: 0, nodeType });
  return r.ok ? r.chart : null;
}

// ---- The whole year ----
export function tajakaYear(natal: BirthChart, v: Varshaphal, place: { latitude: number; longitude: number }, nodeType: NodeType) {
  const c = v.chart;
  if (!c.lagna) return null;
  const day = isDayChart(c);
  const startMs = new Date(v.returnUtc).getTime();
  const munthaHouse = houseFrom(v.muntha.rashi, c.lagna.rashi);

  const strength = PLANETS7.map((p) => {
    const g = pos(c, p);
    return { planet: p, sign: g.rashi, house: g.house, harsha: harshaBala(p, g.rashi, g.house, day), panchaVargeeya: panchaVargeeya(p, g.longitude) };
  });
  const year = pickLord(c, lordCandidates(natal, c, v.muntha.rashi, day));
  const { pairs, yogas } = tajakaYogas(c);

  const kris = [{ planet: "lagna", deg: c.lagna.degreeInRashi }, ...PLANETS7.map((p) => ({ planet: p, deg: pos(c, p).degreeInRashi }))];
  const natalSun = pos(natal, "sun").longitude;
  const months: Array<{ month: number; start: string; lagnaRashi: number; lord: Planet7; day: boolean }> = [];
  for (let k = 0; k < 12; k++) {
    const at = k === 0 ? new Date(startMs) : sunReturn(norm360(natalSun + 30 * k), startMs + k * 30.436875 * DAY);
    const mc = at ? (k === 0 ? c : chartAt(at, place, nodeType)) : null;
    if (!at || !mc?.lagna) continue;
    const mDay = isDayChart(mc);
    const m = pickLord(mc, [...lordCandidates(natal, mc, v.muntha.rashi, mDay), ["year_lord", year.lord]]);
    months.push({ month: k + 1, start: at.toISOString(), lagnaRashi: mc.lagna.rashi, lord: m.lord, day: mDay });
  }

  return {
    day,
    muntha: { rashi: v.muntha.rashi, house: munthaHouse, key: `tajaka.muntha.house.${munthaHouse}` },
    yearLord: { ...year, key: `tajaka.year_lord.${year.lord}` },
    strength,
    pairs,
    yogas: yogas.map((y) => ({ ...y, key: `tajaka.yoga.${y.yoga}` })),
    sahams: sahams(c, day).map((s) => ({ ...s, textKey: `tajaka.saham.${s.key}` })),
    mudda: muddaDasha(pos(natal, "moon").longitude, v.age, startMs),
    patyayini: patyayiniDasha(kris, startMs),
    months,
    keys: { intro: "tajaka.intro", dayNight: "tajaka.day_night", yearLord: "tajaka.year_lord", aspects: "tajaka.aspects", harsha: "tajaka.harsha", panchaVargeeya: "tajaka.pancha_vargeeya", sahams: "tajaka.sahams", mudda: "tajaka.mudda", patyayini: "tajaka.patyayini", months: "tajaka.months" },
  };
}
