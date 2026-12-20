// -----------------------------------------------------------------------------
// Jyotish Mitra round 21 — the calculations that were still missing.
//
//   luckyThings   lucky planets (Lagna, 5th and 9th lords), with their days,
//                 colours, numbers, directions and traditional gemstones
//   luckyTimes    the Horas of those planets on a given day at a place
//   jobOrBusiness does the chart lean to a job or to running a business?
//   rudraksha     traditional Rudraksha (by number of faces) for the Lagna
//                 lord, the Moon-sign lord and the running Mahadasha lord
//   ishtaDevata   Jaimini way: the Atmakaraka's Navamsa sign (Karakamsa),
//                 then the 12th sign from it in the Navamsa
//   marriageNakshatras  Ashtakoota points against every Nakshatra-sign pair,
//                 best first, with Nadi and Bhakoot doshas
//   houseFacing   is a house facing this direction a good one, and does it
//                 suit the person's Moon sign?
//
// Gemstones and Rudraksha are traditional suggestions only: the app always
// says to ask a qualified astrologer first and never claims they cure
// anything. Deity names are the common Jaimini list, for the astrologer to
// confirm.
// -----------------------------------------------------------------------------
import type { GrahaId } from "./astro.js";
import type { BirthChart } from "./chartService.js";
import { NAKSHATRAS } from "./chartService.js";
import { currentVimshottari } from "./dasha.js";
import { PLANETS7, SIGN_LORD, type Planet7 } from "./dignity.js";
import { LUCKY } from "./horoscope.js";
import { gunaMilan, type Person } from "./matching.js";
import type { DailyPanchang } from "./panchang.js";
import { registerCatalogEntries } from "./textCatalog.js";
import { vargaSign } from "./vargas.js";
import { DIRECTIONS, vastuCheck, type Direction } from "./vastu.js";

const WEEKDAY_OF: Record<GrahaId, string | null> = {
  sun: "Sunday", moon: "Monday", mars: "Tuesday", mercury: "Wednesday", jupiter: "Thursday", venus: "Friday", saturn: "Saturday", rahu: null, ketu: null,
};
/** Navaratna: the traditional gemstone of each planet. */
export const GEMSTONE: Record<GrahaId, string> = {
  sun: "Ruby", moon: "Pearl", mars: "Red coral", mercury: "Emerald", jupiter: "Yellow sapphire", venus: "Diamond", saturn: "Blue sapphire", rahu: "Hessonite", ketu: "Cat's eye",
};
/** Rudraksha faces (mukhi) commonly linked to each planet. */
export const RUDRAKSHA_MUKHI: Record<GrahaId, number> = { sun: 1, moon: 2, mars: 3, mercury: 4, jupiter: 5, venus: 6, saturn: 7, rahu: 8, ketu: 9 };
/** Deities for the planet in the 12th from the Karakamsa (Jaimini, as commonly given). */
export const ISHTA_DEITY: Record<GrahaId, string> = {
  sun: "Shiva", moon: "Gauri (Parvati)", mars: "Skanda (Kartikeya)", mercury: "Vishnu", jupiter: "Samba Shiva", venus: "Lakshmi", saturn: "Vishnu", rahu: "Durga", ketu: "Ganesha",
};

registerCatalogEntries({ id: "extras", label: "Lucky things, Rudraksha, Ishta Devata, house facing" }, [
  { key: "lucky.intro", label: "Lucky planets, days and times: how they are found", hasTone: false },
  { key: "lucky.gem_caution", label: "Before wearing a lucky gemstone", hasTone: false },
  { key: "career.job", label: "Career: the chart leans to a job", hasTone: false },
  { key: "career.business", label: "Career: the chart leans to business", hasTone: false },
  { key: "career.both", label: "Career: job and business both possible", hasTone: false },
  { key: "rudraksha.intro", label: "Rudraksha: what it is and a caution", hasTone: false },
  ...Object.values(RUDRAKSHA_MUKHI).map((n) => ({ key: `rudraksha.${n}`, label: `Rudraksha: ${n} mukhi`, hasTone: false })),
  { key: "ishta.intro", label: "Ishta Devata: how it is found", hasTone: false },
  ...(Object.keys(ISHTA_DEITY) as GrahaId[]).map((g) => ({ key: `ishta.${g}`, label: `Ishta Devata shown by ${g}`, hasTone: false })),
  { key: "marriage_nakshatra.intro", label: "Suitable Nakshatras for marriage: how to read the list", hasTone: false },
  { key: "facing.intro", label: "House facing: how to read it", hasTone: false },
  ...DIRECTIONS.map((d) => ({ key: `facing.${d}`, label: `House facing ${d}`, hasTone: false })),
]);

const houseOfSign = (chart: BirthChart, sign: number) => {
  const base = chart.lagna?.rashi ?? chart.summary.moonRashi;
  return ((sign - base + 12) % 12) + 1;
};
const lordOfHouse = (chart: BirthChart, house: number): Planet7 => {
  const base = chart.lagna?.rashi ?? chart.summary.moonRashi;
  return SIGN_LORD[((base - 1 + house - 1) % 12) + 1];
};
const signOf = (chart: BirthChart, g: GrahaId) => chart.grahas.find((x) => x.id === g)!.rashi;

// ---- lucky things and times ----

export interface LuckyPlanet {
  planet: GrahaId;
  why: "lagna_lord" | "fifth_lord" | "ninth_lord";
  day: string | null;
  colour: string;
  number: number;
  direction: string;
  gemstone: string;
}

export function luckyThings(chart: BirthChart): { planets: LuckyPlanet[]; days: string[]; numbers: number[]; colours: string[]; keys: string[] } {
  const picks: Array<[GrahaId, LuckyPlanet["why"]]> = [
    [lordOfHouse(chart, 1), "lagna_lord"],
    [lordOfHouse(chart, 9), "ninth_lord"],
    [lordOfHouse(chart, 5), "fifth_lord"],
  ];
  const seen = new Set<GrahaId>();
  const planets: LuckyPlanet[] = [];
  for (const [p, why] of picks) {
    if (seen.has(p)) continue;
    seen.add(p);
    planets.push({ planet: p, why, day: WEEKDAY_OF[p], ...LUCKY[p], gemstone: GEMSTONE[p] });
  }
  return {
    planets,
    days: [...new Set(planets.map((p) => p.day).filter((d): d is string => !!d))],
    numbers: [...new Set(planets.map((p) => p.number))],
    colours: [...new Set(planets.map((p) => p.colour))],
    keys: ["lucky.intro", "lucky.gem_caution"],
  };
}

export interface LuckyTime {
  start: string;
  end: string;
  lord: GrahaId;
  isDay: boolean;
  /** True when part of it falls in Rahu Kalam, Yamaganda or Gulika: better skipped for a new start. */
  clashes: boolean;
}

/** The day's Horas ruled by the person's lucky planets (needs the full Panchang). */
export function luckyTimes(chart: BirthChart, p: DailyPanchang): LuckyTime[] {
  if (!p.hora) return [];
  const lords = new Set(luckyThings(chart).planets.map((x) => x.planet));
  const bad = p.timings ? [p.timings.rahuKalam, p.timings.yamaganda, p.timings.gulikaKalam] : [];
  return p.hora
    .filter((h) => lords.has(h.lord))
    .map((h) => ({
      start: h.start,
      end: h.end,
      lord: h.lord,
      isDay: h.isDay,
      clashes: bad.some((w) => Date.parse(w.start) < Date.parse(h.end) && Date.parse(w.end) > Date.parse(h.start)),
    }));
}

// ---- job or business ----

export interface CareerKind {
  lean: "job" | "business" | "both";
  job: number;
  business: number;
  reasons: Array<{ text: string; side: "job" | "business" }>;
  key: string;
}

/**
 * Points for each side. Business: 7th house (dealings with the public) and
 * 3rd (own effort) occupied or with a strong lord, the 10th lord in 7, 3 or
 * 11, Mercury (trade) in a kendra or trikona, Rahu in 7, 10 or 11. Job: the
 * 6th house (service) and its lord, the 10th lord in 6, Saturn in 6 or 10,
 * the Sun (authority, government) in 10.
 */
export function jobOrBusiness(chart: BirthChart): CareerKind {
  const reasons: CareerKind["reasons"] = [];
  let job = 0;
  let business = 0;
  const house = (g: GrahaId) => chart.grahas.find((x) => x.id === g)!.house;
  const occupied = (h: number) => chart.grahas.filter((g) => g.house === h && g.id !== "rahu" && g.id !== "ketu").length;
  const tenthLordAt = houseOfSign(chart, signOf(chart, lordOfHouse(chart, 10)));
  const add = (side: "job" | "business", pts: number, text: string) => {
    if (side === "job") job += pts;
    else business += pts;
    reasons.push({ text, side });
  };
  if ([7, 3, 11].includes(tenthLordAt)) add("business", 2, `The lord of the 10th house sits in the ${tenthLordAt}th house`);
  if ([6].includes(tenthLordAt)) add("job", 2, "The lord of the 10th house sits in the 6th house (service)");
  if (occupied(7) > 0) add("business", 1, "Planets in the 7th house (dealings with the public)");
  if (occupied(3) > 0) add("business", 1, "Planets in the 3rd house (own effort and initiative)");
  if (occupied(6) > 0) add("job", 1, "Planets in the 6th house (service)");
  const merc = house("mercury");
  if ([1, 4, 5, 7, 9, 10].includes(merc)) add("business", 1, `Mercury, the planet of trade, is in the ${merc}th house`);
  if ([7, 10, 11].includes(house("rahu"))) add("business", 1, `Rahu, the planet of risk-taking, is in the ${house("rahu")}th house`);
  if ([6, 10].includes(house("saturn"))) add("job", 1, `Saturn, the planet of steady service, is in the ${house("saturn")}th house`);
  if (house("sun") === 10) add("job", 1, "The Sun in the 10th house (authority, government work)");
  const sixthLordAt = houseOfSign(chart, signOf(chart, lordOfHouse(chart, 6)));
  if ([1, 10].includes(sixthLordAt)) add("job", 1, `The lord of the 6th house sits in the ${sixthLordAt}th house`);
  const seventhLordAt = houseOfSign(chart, signOf(chart, lordOfHouse(chart, 7)));
  if ([1, 10, 11].includes(seventhLordAt)) add("business", 1, `The lord of the 7th house sits in the ${seventhLordAt}th house`);
  const lean: CareerKind["lean"] = business - job >= 2 ? "business" : job - business >= 2 ? "job" : "both";
  return { lean, job, business, reasons, key: `career.${lean}` };
}

// ---- Rudraksha ----

export function rudraksha(chart: BirthChart, now = new Date()): Array<{ planet: GrahaId; mukhi: number; why: "lagna_lord" | "moon_sign_lord" | "mahadasha_lord"; key: string }> {
  const moon = chart.grahas.find((g) => g.id === "moon")!;
  const cur = currentVimshottari(moon.longitude, new Date(chart.birth.utc), now.getTime());
  const picks: Array<[GrahaId, "lagna_lord" | "moon_sign_lord" | "mahadasha_lord"]> = [];
  if (chart.lagna) picks.push([SIGN_LORD[chart.lagna.rashi], "lagna_lord"]);
  picks.push([SIGN_LORD[moon.rashi], "moon_sign_lord"]);
  if (cur) picks.push([cur.mahadasha.lord, "mahadasha_lord"]);
  const seen = new Set<GrahaId>();
  return picks
    .filter(([g]) => (seen.has(g) ? false : (seen.add(g), true)))
    .map(([g, why]) => ({ planet: g, mukhi: RUDRAKSHA_MUKHI[g], why, key: `rudraksha.${RUDRAKSHA_MUKHI[g]}` }));
}

// ---- Ishta Devata ----

export interface IshtaDevata {
  atmakaraka: Planet7;
  karakamsa: number;
  /** The 12th sign from the Karakamsa, in the Navamsa. */
  sign: number;
  /** Planets in that sign in the Navamsa; when none, its lord. */
  planets: GrahaId[];
  usedLord: boolean;
  deities: Array<{ planet: GrahaId; deity: string; key: string }>;
}

/** Atmakaraka: the planet (Sun to Saturn) with the most degrees in its sign. */
export function atmakaraka(chart: BirthChart): Planet7 {
  let best: Planet7 = "sun";
  let deg = -1;
  for (const p of PLANETS7) {
    const g = chart.grahas.find((x) => x.id === p)!;
    if (g.degreeInRashi > deg) {
      deg = g.degreeInRashi;
      best = p;
    }
  }
  return best;
}

export function ishtaDevata(chart: BirthChart): IshtaDevata {
  const ak = atmakaraka(chart);
  const d9 = (g: GrahaId) => vargaSign("D9", chart.grahas.find((x) => x.id === g)!.longitude);
  const karakamsa = d9(ak);
  const sign = ((karakamsa - 1 + 11) % 12) + 1;
  const there = chart.grahas.filter((g) => d9(g.id) === sign).map((g) => g.id);
  const planets = there.length ? there : [SIGN_LORD[sign] as GrahaId];
  return {
    atmakaraka: ak,
    karakamsa,
    sign,
    planets,
    usedLord: there.length === 0,
    deities: planets.map((p) => ({ planet: p, deity: ISHTA_DEITY[p], key: `ishta.${p}` })),
  };
}

// ---- suitable Nakshatras for marriage ----

/** Every Nakshatra with the sign(s) it falls in: 27 Nakshatras, 9 of them across two signs. */
export function nakshatraSignPairs(): Array<{ nakshatra: number; rashi: number; moonDegree: number }> {
  const out: Array<{ nakshatra: number; rashi: number; moonDegree: number }> = [];
  for (let n = 1; n <= 27; n++) {
    const start = (n - 1) * (360 / 27);
    const end = n * (360 / 27);
    const s1 = Math.floor(start / 30) + 1;
    const s2 = Math.floor((end - 1e-9) / 30) + 1;
    // A middle degree of the part in each sign, for Vashya (which can depend on the degree).
    out.push({ nakshatra: n, rashi: s1, moonDegree: ((Math.min(end, s1 * 30) + start) / 2) % 30 });
    if (s2 !== s1) out.push({ nakshatra: n, rashi: s2, moonDegree: ((end + s2 * 30 - 30) / 2) % 30 });
  }
  return out;
}

export interface NakshatraMatch {
  nakshatra: number;
  name: string;
  rashi: number;
  total: number;
  nadiDosha: boolean;
  bhakootDosha: boolean;
  /** 18 or more with no Nadi or Bhakoot dosha. */
  suitable: boolean;
}

/** `side` is the person's own side: their Moon is the groom's when "groom". */
export function marriageNakshatras(person: Person, side: "groom" | "bride"): NakshatraMatch[] {
  return nakshatraSignPairs()
    .map((o) => {
      const r = side === "groom" ? gunaMilan(person, o) : gunaMilan(o, person);
      return {
        nakshatra: o.nakshatra,
        name: NAKSHATRAS[o.nakshatra - 1].name,
        rashi: o.rashi,
        total: r.total,
        nadiDosha: r.nadiDosha,
        bhakootDosha: r.bhakootDosha,
        suitable: r.total >= 18 && !r.nadiDosha && !r.bhakootDosha,
      };
    })
    .sort((a, b) => Number(b.suitable) - Number(a.suitable) || b.total - a.total || a.nakshatra - b.nakshatra);
}

// ---- house facing ----

/** Directions that suit each element of the Moon sign (fire east, earth south, air west, water north). */
const ELEMENT_DIRECTION: Record<number, Direction> = { 0: "E", 1: "S", 2: "W", 3: "N" };

export function houseFacing(dir: Direction, moonRashi: number | null): { direction: Direction; rating: "best" | "fine" | "avoid"; suitsYou: boolean | null; yourDirection: Direction | null; keys: string[] } {
  const yourDirection = moonRashi ? ELEMENT_DIRECTION[(moonRashi - 1) % 4] : null;
  return {
    direction: dir,
    rating: vastuCheck("entrance", dir) ?? "fine",
    suitsYou: yourDirection ? dir === yourDirection || dir.includes(yourDirection) : null,
    yourDirection,
    keys: ["facing.intro", `facing.${dir}`],
  };
}
