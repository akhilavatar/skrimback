// -----------------------------------------------------------------------------
// Jyotish Mitra round 34 — three chakras.
//
//   sarvatobhadra  The 9 x 9 Sarvatobhadra chakra: 28 Nakshatras (with
//                  Abhijit) round the border, 12 signs in the second ring, the
//                  five tithi groups with their weekdays in the middle. A
//                  planet in a Nakshatra casts vedha along three lines: straight
//                  across and the two diagonals. We check the vedha of today's
//                  planets on four natal points: the birth Nakshatra, the Lagna
//                  sign, the birth tithi group and the birth weekday. Vedha by
//                  Moon, Mercury, Jupiter and Venus helps; by the others it
//                  hinders. Layout as in P.V.R. Narasimha Rao's textbook
//                  (Vedic Astrology: An Integrated Approach, ch. 26), checked
//                  against its worked examples. The name-letter squares are
//                  left out of this version.
//   sudarshana     Parasara's Sudarshana chakra: the houses counted from the
//                  Lagna, the Moon and the Sun side by side, and its dasa:
//                  year N of life runs the Nth house from each (repeating every
//                  12 years); each year splits into 12 one-sign sub-periods
//                  that start each time the Sun moves on 30 degrees.
//   kota           The Kota chakra as in Narapati Jayacharya's Swarodaya
//                  (round 39 check): 28 Nakshatras with Abhijit, counted
//                  forward from the birth Nakshatra, seven each to the east,
//                  south, west and north. In each direction they run Bahya
//                  (outside), Prakara (walls), Madhya or Durgantara (middle),
//                  Stambha (pillar, the heart), then Madhya, Prakara, Bahya.
//                  The first three of each seven are the entry path, the last
//                  three the exit path. A planet moving forward on the entry
//                  path is coming in; a retrograde planet (and Rahu and Ketu,
//                  which always move back) goes the other way. Kota Swami is
//                  the lord of the Moon sign; Kota Pala is the lord of the
//                  birth Nakshatra (some follow the Navamsa lord instead).
//                  Malefics coming in or in the Stambha call for care;
//                  benefics there protect.
//
// No lifespan or death timing is drawn from any of these.
// -----------------------------------------------------------------------------
import * as Astronomy from "astronomy-engine";
import { grahaPositions, norm360, siderealBodyLongitude, sunRiseSet, type GrahaId, type NodeType } from "./astro.js";
import type { BirthChart } from "./chartService.js";
import { SIGN_LORD } from "./dignity.js";
import { registerCatalogEntries } from "./textCatalog.js";

registerCatalogEntries({ id: "chakras", label: "Chakras: Sarvatobhadra, Sudarshana, Kota" }, [
  { key: "chakra.sarvatobhadra", label: "Sarvatobhadra chakra: how to read it", hasTone: false },
  { key: "chakra.sudarshana", label: "Sudarshana chakra: how to read it", hasTone: false },
  { key: "chakra.sudarshana.year", label: "Sudarshana dasa: how the year is judged", hasTone: false },
  { key: "chakra.kota", label: "Kota chakra: how to read it", hasTone: false },
  { key: "chakra.kota.paths", label: "Kota chakra: entry and exit paths", hasTone: false },
  { key: "chakra.kota.swami_pala", label: "Kota Swami and Kota Pala", hasTone: false },
]);

const BENEFIC = new Set<GrahaId>(["moon", "mercury", "jupiter", "venus"]);
const DAY = 86_400_000;

// ---- Nakshatras with Abhijit (28) ----
/** The 28 Nakshatras, Abhijit in the last quarter of Uttara Ashadha (276°40′ to 280°53′20″). */
export const NAK28 = [
  "Ashwini", "Bharani", "Krittika", "Rohini", "Mrigashira", "Ardra", "Punarvasu", "Pushya", "Ashlesha", "Magha",
  "Purva Phalguni", "Uttara Phalguni", "Hasta", "Chitra", "Swati", "Vishakha", "Anuradha", "Jyeshtha", "Mula",
  "Purva Ashadha", "Uttara Ashadha", "Abhijit", "Shravana", "Dhanishta", "Shatabhisha", "Purva Bhadrapada", "Uttara Bhadrapada", "Revati",
];
/** Index (0–27) into NAK28 for a sidereal longitude. */
export function nak28(lon: number): number {
  const l = norm360(lon);
  if (l >= 276 + 40 / 60 && l < 280 + 53 / 60 + 20 / 3600) return 21;
  const n27 = Math.floor(l / (360 / 27));
  return n27 <= 20 ? n27 : n27 + 1;
}

// ---- Sarvatobhadra ----
export type SbcCell =
  | { kind: "nakshatra"; index: number; name: string }
  | { kind: "rashi"; rashi: number }
  | { kind: "tithi"; group: "Nanda" | "Bhadra" | "Jaya" | "Rikta" | "Poorna"; weekdays: number[] }
  | { kind: "letter" };

const SBC: SbcCell[][] = (() => {
  const g: SbcCell[][] = Array.from({ length: 9 }, () => Array.from({ length: 9 }, () => ({ kind: "letter" }) as SbcCell));
  const nk = (name: string): SbcCell => ({ kind: "nakshatra", index: NAK28.indexOf(name), name });
  // North border (top row), west to east.
  ["Dhanishta", "Shatabhisha", "Purva Bhadrapada", "Uttara Bhadrapada", "Revati", "Ashwini", "Bharani"].forEach((n, i) => (g[0][1 + i] = nk(n)));
  // East border (right column), north to south.
  ["Krittika", "Rohini", "Mrigashira", "Ardra", "Punarvasu", "Pushya", "Ashlesha"].forEach((n, i) => (g[1 + i][8] = nk(n)));
  // South border (bottom row), east to west.
  ["Magha", "Purva Phalguni", "Uttara Phalguni", "Hasta", "Chitra", "Swati", "Vishakha"].forEach((n, i) => (g[8][7 - i] = nk(n)));
  // West border (left column), south to north.
  ["Anuradha", "Jyeshtha", "Mula", "Purva Ashadha", "Uttara Ashadha", "Abhijit", "Shravana"].forEach((n, i) => (g[7 - i][0] = nk(n)));
  // Signs in the second ring: Aq Pi Ar north, Ta Ge Cn east, Le Vi Li south, Sc Sg Cp west.
  [11, 12, 1].forEach((r, i) => (g[2][3 + i] = { kind: "rashi", rashi: r }));
  [2, 3, 4].forEach((r, i) => (g[3 + i][6] = { kind: "rashi", rashi: r }));
  [5, 6, 7].forEach((r, i) => (g[6][5 - i] = { kind: "rashi", rashi: r }));
  [8, 9, 10].forEach((r, i) => (g[5 - i][2] = { kind: "rashi", rashi: r }));
  // Tithi groups with their weekdays (0 = Sunday).
  g[4][5] = { kind: "tithi", group: "Nanda", weekdays: [0, 2] };
  g[5][4] = { kind: "tithi", group: "Bhadra", weekdays: [1, 3] };
  g[4][3] = { kind: "tithi", group: "Jaya", weekdays: [4] };
  g[3][4] = { kind: "tithi", group: "Rikta", weekdays: [5] };
  g[4][4] = { kind: "tithi", group: "Poorna", weekdays: [6] };
  return g;
})();

const where = (pred: (c: SbcCell) => boolean): [number, number] => {
  for (let r = 0; r < 9; r++) for (let c = 0; c < 9; c++) if (pred(SBC[r][c])) return [r, c];
  throw new Error("not in chakra");
};

/** The squares a planet in this Nakshatra casts vedha on (straight across and both diagonals). */
export function sbcVedha(nakIndex: number): Array<[number, number]> {
  const [r, c] = where((x) => x.kind === "nakshatra" && x.index === nakIndex);
  const straight: [number, number] = r === 0 ? [1, 0] : r === 8 ? [-1, 0] : c === 0 ? [0, 1] : [0, -1];
  const diag: Array<[number, number]> = straight[0] !== 0 ? [[straight[0], 1], [straight[0], -1]] : [[1, straight[1]], [-1, straight[1]]];
  const out: Array<[number, number]> = [];
  for (const [dr, dc] of [straight, ...diag]) {
    let rr = r + dr;
    let cc = c + dc;
    while (rr >= 0 && rr < 9 && cc >= 0 && cc < 9) {
      out.push([rr, cc]);
      rr += dr;
      cc += dc;
    }
  }
  return out;
}

export const TITHI_GROUP = (tithi1to30: number) => (["Nanda", "Bhadra", "Jaya", "Rikta", "Poorna"] as const)[(tithi1to30 - 1) % 5];

export interface SbcPoint {
  what: "birth_nakshatra" | "lagna_sign" | "birth_tithi" | "birth_weekday";
  label: string;
  benefics: GrahaId[];
  malefics: GrahaId[];
}

/** The weekday (0 = Sunday) of the Vedic day of birth, which runs from sunrise. */
export function birthWeekday(chart: BirthChart): number {
  const birth = Date.parse(chart.birth.utc);
  const obs = new Astronomy.Observer(chart.birth.latitude, chart.birth.longitude, 0);
  const rise = sunRiseSet(obs, 1, new Date(birth - DAY), 1.2);
  let sunrise = rise ? rise.date.getTime() : birth;
  if (sunrise > birth) sunrise -= DAY;
  return new Date(sunrise + chart.birth.offsetSeconds * 1000).getUTCDay();
}

export function birthTithi(chart: BirthChart): number {
  const sun = chart.grahas.find((g) => g.id === "sun")!.longitude;
  const moon = chart.grahas.find((g) => g.id === "moon")!.longitude;
  return Math.floor(norm360(moon - sun) / 12) + 1;
}

const WEEKDAYS = ["Sunday", "Monday", "Tuesday", "Wednesday", "Thursday", "Friday", "Saturday"];

export function sarvatobhadra(chart: BirthChart, at: Date, nodeType: NodeType) {
  const now = grahaPositions(at, nodeType);
  const vedhaOn = new Map<string, GrahaId[]>();
  const transits = now.map((p) => ({ planet: p.id, nakshatra: nak28(p.longitude) }));
  for (const t of transits) {
    for (const [r, c] of sbcVedha(t.nakshatra)) {
      const k = `${r},${c}`;
      vedhaOn.set(k, [...(vedhaOn.get(k) ?? []), t.planet]);
    }
  }
  const at2 = (pred: (c: SbcCell) => boolean) => {
    const [r, c] = where(pred);
    const sq = SBC[r][c];
    // Vedha on the square, plus any planet sitting in it (for a Nakshatra square).
    const sitting = sq.kind === "nakshatra" ? transits.filter((t) => t.nakshatra === sq.index).map((t) => t.planet) : [];
    return [...new Set([...(vedhaOn.get(`${r},${c}`) ?? []), ...sitting])];
  };
  const moonLon = chart.grahas.find((g) => g.id === "moon")!.longitude;
  const natalNak = nak28(moonLon);
  const tithi = birthTithi(chart);
  const group = TITHI_GROUP(tithi);
  const weekday = birthWeekday(chart);
  const split = (ps: GrahaId[]) => ({ benefics: ps.filter((p) => BENEFIC.has(p)), malefics: ps.filter((p) => !BENEFIC.has(p)) });
  const points: SbcPoint[] = [
    { what: "birth_nakshatra", label: NAK28[natalNak], ...split(at2((x) => x.kind === "nakshatra" && x.index === natalNak)) },
    ...(chart.lagna ? [{ what: "lagna_sign" as const, label: `Sign ${chart.lagna.rashi}`, ...split(at2((x) => x.kind === "rashi" && x.rashi === chart.lagna!.rashi)) }] : []),
    { what: "birth_tithi", label: `${group} (tithi ${tithi})`, ...split(at2((x) => x.kind === "tithi" && x.group === group)) },
    { what: "birth_weekday", label: WEEKDAYS[weekday], ...split(at2((x) => x.kind === "tithi" && x.weekdays.includes(weekday))) },
  ];
  const good = points.reduce((n, p) => n + p.benefics.length, 0);
  const bad = points.reduce((n, p) => n + p.malefics.length, 0);
  return {
    at: at.toISOString(),
    grid: SBC,
    transits,
    points,
    /** Two or more hits on the natal points are needed before reading anything into it. */
    lean: good >= 2 && good > bad ? ("supportive" as const) : bad >= 2 && bad > good ? ("challenging" as const) : ("mixed" as const),
    key: "chakra.sarvatobhadra",
  };
}

// ---- Sudarshana ----
const signFrom = (base: number, house: number) => ((base - 1 + house - 1) % 12) + 1;

export function sudarshana(chart: BirthChart, at: Date, nodeType: NodeType) {
  const refs = {
    lagna: chart.lagna?.rashi ?? null,
    moon: chart.summary.moonRashi,
    sun: chart.summary.sunRashi,
  };
  const occupants = (sign: number) => chart.grahas.filter((g) => g.rashi === sign).map((g) => g.id);
  const rings = Array.from({ length: 12 }, (_, i) => {
    const h = i + 1;
    return {
      house: h,
      lagna: refs.lagna ? { sign: signFrom(refs.lagna, h), planets: occupants(signFrom(refs.lagna, h)) } : null,
      moon: { sign: signFrom(refs.moon, h), planets: occupants(signFrom(refs.moon, h)) },
      sun: { sign: signFrom(refs.sun, h), planets: occupants(signFrom(refs.sun, h)) },
    };
  });

  // Years start each time the Sun returns to its birth longitude.
  const natalSun = chart.grahas.find((g) => g.id === "sun")!.longitude;
  const birth = Date.parse(chart.birth.utc);
  const sunAt = (ms: number) => siderealBodyLongitude("sun", new Date(ms));
  const sunReaches = (target: number, near: number) => {
    let lo = near - 20 * DAY;
    let hi = near + 20 * DAY;
    const f = (ms: number) => ((norm360(sunAt(ms) - target) + 180) % 360) - 180;
    for (let i = 0; i < 60 && hi - lo > 60_000; i++) {
      const mid = (lo + hi) / 2;
      if (f(mid) < 0) lo = mid;
      else hi = mid;
    }
    return hi;
  };
  const yearsDone = Math.max(0, Math.floor((at.getTime() - birth) / (365.2564 * DAY)));
  let start = sunReaches(natalSun, birth + yearsDone * 365.2564 * DAY);
  let done = yearsDone;
  if (start > at.getTime() && done > 0) {
    done -= 1;
    start = sunReaches(natalSun, birth + done * 365.2564 * DAY);
  }
  const yearNo = done + 1;
  const house = ((yearNo - 1) % 12) + 1;
  const months = Array.from({ length: 12 }, (_, m) => ({
    house: ((house - 1 + m) % 12) + 1,
    start: new Date(sunReaches(natalSun + 30 * m, start + m * 30.44 * DAY)).toISOString(),
  }));
  const month = months.filter((m) => Date.parse(m.start) <= at.getTime()).pop() ?? months[0];

  // How the year's sign stands at the start of the year (the year's chart).
  const startPos = grahaPositions(new Date(start), nodeType);
  const judge = (sign: number) => {
    let good = 0;
    let bad = 0;
    const notes: string[] = [];
    for (const p of startPos) {
      const h = ((Math.floor(norm360(p.longitude) / 30) + 1 - sign + 12) % 12) + 1;
      if (BENEFIC.has(p.id)) {
        if ([1, 4, 5, 7, 8, 9, 10].includes(h)) good++;
        else if (h === 6 || h === 12) bad++;
      } else if ([3, 6, 11].includes(h)) good++;
      else {
        bad++;
        if (p.id === "rahu" && h === 1) notes.push("Rahu sits on the year's sign");
      }
    }
    return { sign, tone: good > bad + 1 ? ("supportive" as const) : bad > good + 1 ? ("challenging" as const) : ("mixed" as const), good, bad, notes };
  };
  return {
    rings,
    year: {
      number: yearNo,
      house,
      start: new Date(start).toISOString(),
      fromLagna: refs.lagna ? judge(signFrom(refs.lagna, house)) : null,
      fromMoon: judge(signFrom(refs.moon, house)),
      fromSun: judge(signFrom(refs.sun, house)),
    },
    month: { ...month, months },
    keys: ["chakra.sudarshana", "chakra.sudarshana.year"],
  };
}

// ---- Kota ----
const KOTA_RING = ["outer", "boundary", "middle", "inner", "middle", "boundary", "outer"] as const;
const KOTA_RING_NAME = { outer: "Bahya", boundary: "Prakara", middle: "Madhya (Durgantara)", inner: "Stambha" } as const;
const KOTA_DIR = ["east", "south", "west", "north"] as const;

/** Where a Nakshatra sits in the fort, counted forward from the birth Nakshatra. */
export function kotaCell(n: number, natal: number) {
  const k = (n - natal + 28) % 28;
  const position = (k % 7) + 1; // 1..7 within its direction
  const ring = KOTA_RING[k % 7];
  return { direction: KOTA_DIR[Math.floor(k / 7)], position, ring, ringName: KOTA_RING_NAME[ring] };
}

/** Moving forward, positions 1–3 lead in and 5–7 lead out; moving back, the other way round. */
export function kotaPath(position: number, backward: boolean): "entering" | "inside" | "leaving" {
  if (position === 4) return "inside";
  return (position < 4) !== backward ? "entering" : "leaving";
}

export function kota(chart: BirthChart, at: Date, nodeType: NodeType) {
  const moon = chart.grahas.find((g) => g.id === "moon")!;
  const natal = nak28(moon.longitude);
  const layout = NAK28.map((name, i) => ({ index: i, name, ...kotaCell(i, natal) }));
  const now = grahaPositions(at, nodeType).map((p) => {
    const backward = p.speed < 0 || p.id === "rahu" || p.id === "ketu";
    const c = kotaCell(nak28(p.longitude), natal);
    return { planet: p.id, nakshatra: nak28(p.longitude), ...c, retrograde: backward, path: kotaPath(c.position, backward), benefic: BENEFIC.has(p.id) };
  });
  const swami = SIGN_LORD[chart.summary.moonRashi] as GrahaId;
  const pala = moon.nakshatraLord;
  const inside = now.filter((p) => p.ring === "inner");
  return {
    birthNakshatra: NAK28[natal],
    layout,
    now,
    kotaSwami: now.find((p) => p.planet === swami)!,
    kotaPala: now.find((p) => p.planet === pala)!,
    caution: inside.filter((p) => !p.benefic).map((p) => p.planet),
    protection: inside.filter((p) => p.benefic).map((p) => p.planet),
    attacking: now.filter((p) => !p.benefic && p.path === "entering").map((p) => p.planet),
    supporting: now.filter((p) => p.benefic && p.path === "entering").map((p) => p.planet),
    key: "chakra.kota",
    keys: ["chakra.kota", "chakra.kota.paths", "chakra.kota.swami_pala"],
  };
}

export function chakras(chart: BirthChart, at: Date, nodeType: NodeType) {
  return { sarvatobhadra: sarvatobhadra(chart, at, nodeType), sudarshana: sudarshana(chart, at, nodeType), kota: kota(chart, at, nodeType) };
}
