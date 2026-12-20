// -----------------------------------------------------------------------------
// Jyotish Mitra round 8 — Dashas (planetary periods).
//
//   Vimshottari: 120 years, nine lords. The first period's balance comes from
//     how far the Moon has gone through its birth Nakshatra. Mahadasha →
//     Antardasha → Pratyantar, each part in the same proportions.
//   Yogini: 36 years, eight Yoginis, started from the birth Nakshatra.
//   Char (Jaimini, sign-based): needs the Lagna, so not shown when the birth
//     time is unknown.
//
// A year is 365.25 days here (setting for the astrologer to confirm; some
// schools use 360 or 365.2564).
// -----------------------------------------------------------------------------
import type { GrahaId } from "./astro.js";
import type { BirthChart } from "./chartService.js";
import { DEBILITATION_SIGN, EXALTATION_SIGN, SIGN_LORD, type Planet7 } from "./dignity.js";
import { VIMSHOTTARI } from "./kp.js";
import { registerCatalogEntries } from "./textCatalog.js";
import { jyotishRules, type JyotishRules } from "./ruleSettings.js";

export const DASHA_YEAR_DAYS = 365.25;
const YEAR_MS = DASHA_YEAR_DAYS * 86_400_000;
const NAK = 360 / 27;

registerCatalogEntries({ id: "dasha", label: "Dashas" }, [
  { key: "dasha.vimshottari", label: "Vimshottari Dasha", hasTone: false },
  { key: "dasha.antardasha", label: "Antardasha (sub-period)", hasTone: false },
  { key: "dasha.pratyantar", label: "Pratyantar Dasha", hasTone: false },
  { key: "dasha.yogini", label: "Yogini Dasha", hasTone: false },
  { key: "dasha.char", label: "Char Dasha (Jaimini)", hasTone: false },
  ...VIMSHOTTARI.flatMap(([md]) => VIMSHOTTARI.map(([ad]) => ({ key: `antardasha.${md}.${ad}`, label: `${md} Mahadasha, ${ad} Antardasha`, hasTone: true }))),
]);

export interface Period<L extends string = string> {
  lord: L;
  start: string;
  end: string;
}
export interface VimPeriod extends Period<GrahaId> {
  antardashas?: Array<VimPeriod>;
}

const iso = (ms: number) => new Date(ms).toISOString();

/** Splits [start, start+years) into the nine sub-periods starting from `from`. */
function vimSplit(fromIdx: number, startMs: number, years: number): Array<{ idx: number; start: number; end: number }> {
  const out: Array<{ idx: number; start: number; end: number }> = [];
  let t = startMs;
  for (let i = 0; i < 9; i++) {
    const idx = (fromIdx + i) % 9;
    const len = (years * VIMSHOTTARI[idx][1]) / 120;
    out.push({ idx, start: t, end: t + len * YEAR_MS });
    t += len * YEAR_MS;
  }
  return out;
}

export interface Vimshottari {
  /** Lord and how much of the first Mahadasha was left at birth (years). */
  balance: { lord: GrahaId; years: number };
  mahadashas: VimPeriod[];
}

/** Vimshottari from the Moon's sidereal longitude at birth, for 120 years. */
export function vimshottari(moonLongitude: number, birthUtc: Date): Vimshottari {
  const nak = Math.floor((moonLongitude * 27) / 360) % 27;
  const frac = (moonLongitude - nak * NAK) / NAK;
  const first = nak % 9;
  const firstYears = VIMSHOTTARI[first][1];
  // The first Mahadasha began before birth; its sub-periods keep their full proportions.
  const mdStart = birthUtc.getTime() - frac * firstYears * YEAR_MS;
  const birth = birthUtc.getTime();
  const mds: VimPeriod[] = [];
  let t = mdStart;
  for (let i = 0; i < 9; i++) {
    const idx = (first + i) % 9;
    const years = VIMSHOTTARI[idx][1];
    const end = t + years * YEAR_MS;
    const ads = vimSplit(idx, t, years)
      .filter((a) => a.end > birth)
      .map((a) => ({ lord: VIMSHOTTARI[a.idx][0], start: iso(Math.max(a.start, birth)), end: iso(a.end) }));
    mds.push({ lord: VIMSHOTTARI[idx][0], start: iso(Math.max(t, birth)), end: iso(end), antardashas: ads });
    t = end;
  }
  return { balance: { lord: VIMSHOTTARI[first][0], years: round2(firstYears * (1 - frac)) }, mahadashas: mds };
}

/** Pratyantar dashas inside one Antardasha (full proportions of the whole Antardasha). */
export function pratyantars(mdLord: GrahaId, adLord: GrahaId, adFullStartMs: number): Period<GrahaId>[] {
  const mdYears = VIMSHOTTARI.find(([g]) => g === mdLord)![1];
  const adIdx = VIMSHOTTARI.findIndex(([g]) => g === adLord);
  const adYears = (mdYears * VIMSHOTTARI[adIdx][1]) / 120;
  return vimSplit(adIdx, adFullStartMs, adYears).map((p) => ({ lord: VIMSHOTTARI[p.idx][0], start: iso(p.start), end: iso(p.end) }));
}

export interface CurrentDasha {
  at: string;
  mahadasha: Period<GrahaId>;
  antardasha: Period<GrahaId>;
  pratyantar: Period<GrahaId>;
  pratyantars: Period<GrahaId>[];
}

/** Which Mahadasha, Antardasha and Pratyantar run at `atMs`. */
export function currentVimshottari(moonLongitude: number, birthUtc: Date, atMs: number): CurrentDasha | null {
  const nak = Math.floor((moonLongitude * 27) / 360) % 27;
  const frac = (moonLongitude - nak * NAK) / NAK;
  const first = nak % 9;
  let t = birthUtc.getTime() - frac * VIMSHOTTARI[first][1] * YEAR_MS;
  for (let i = 0; i < 9; i++) {
    const idx = (first + i) % 9;
    const years = VIMSHOTTARI[idx][1];
    const end = t + years * YEAR_MS;
    if (atMs >= t && atMs < end) {
      for (const ad of vimSplit(idx, t, years)) {
        if (atMs >= ad.start && atMs < ad.end) {
          const pds = pratyantars(VIMSHOTTARI[idx][0], VIMSHOTTARI[ad.idx][0], ad.start);
          const pd = pds.find((p) => atMs >= Date.parse(p.start) && atMs < Date.parse(p.end)) ?? pds[pds.length - 1];
          return {
            at: iso(atMs),
            mahadasha: { lord: VIMSHOTTARI[idx][0], start: iso(t), end: iso(end) },
            antardasha: { lord: VIMSHOTTARI[ad.idx][0], start: iso(ad.start), end: iso(ad.end) },
            pratyantar: pd,
            pratyantars: pds,
          };
        }
      }
    }
    t = end;
  }
  return null;
}

// ---- Yogini ----

export const YOGINIS: Array<{ name: string; lord: GrahaId; years: number }> = [
  { name: "Mangala", lord: "moon", years: 1 },
  { name: "Pingala", lord: "sun", years: 2 },
  { name: "Dhanya", lord: "jupiter", years: 3 },
  { name: "Bhramari", lord: "mars", years: 4 },
  { name: "Bhadrika", lord: "mercury", years: 5 },
  { name: "Ulka", lord: "saturn", years: 6 },
  { name: "Siddha", lord: "venus", years: 7 },
  { name: "Sankata", lord: "rahu", years: 8 },
];

export interface YoginiPeriod extends Period { planet: GrahaId; antardashas: Array<Period & { planet: GrahaId }> }

/** Yogini dasha: first Yogini = (Nakshatra number + 3) counted round the eight; about 120 years. */
export function yogini(moonLongitude: number, birthUtc: Date): YoginiPeriod[] {
  const nak = Math.floor((moonLongitude * 27) / 360) % 27;
  const frac = (moonLongitude - nak * NAK) / NAK;
  const first = (nak + 1 + 3 - 1) % 8; // Nakshatra number (1-based) + 3, as a 1-based count
  const birth = birthUtc.getTime();
  let t = birth - frac * YOGINIS[first].years * YEAR_MS;
  const out: YoginiPeriod[] = [];
  for (let i = 0; out.length < 40 && t < birth + 121 * YEAR_MS; i++) {
    const y = YOGINIS[(first + i) % 8];
    const end = t + y.years * YEAR_MS;
    const subs: Array<Period & { planet: GrahaId }> = [];
    let s = t;
    for (let j = 0; j < 8; j++) {
      const sy = YOGINIS[(first + i + j) % 8];
      const len = ((y.years * sy.years) / 36) * YEAR_MS;
      if (s + len > birth) subs.push({ lord: sy.name, planet: sy.lord, start: iso(Math.max(s, birth)), end: iso(s + len) });
      s += len;
    }
    if (end > birth) out.push({ lord: y.name, planet: y.lord, start: iso(Math.max(t, birth)), end: iso(end), antardashas: subs });
    t = end;
  }
  return out;
}

// ---- Char (Jaimini) ----

/** Signs whose dashas run forward (savya); the rest run backward. 1 = Mesha. */
const SAVYA = new Set([1, 2, 3, 7, 8, 9]);
const signLord = (sign: number): Planet7 => SIGN_LORD[sign];

export interface CharPeriod extends Period<string> {
  sign: number;
  years: number;
}

/**
 * Char Dasha (K. N. Rao's method): the order starts at the Lagna and runs
 * forward when the 9th sign from it is savya, backward otherwise. A sign's
 * years: count from the sign to its lord's sign (forward for savya signs,
 * backward otherwise), less one; 12 when the lord sits in the sign; one year
 * more when the lord is exalted, one less when debilitated.
 * Scorpio and Aquarius (round 26, JYOTISH_RULE_CHAR_CO_LORDS): by default
 * each has two lords, Mars and Ketu for Scorpio, Saturn and Rahu for Aquarius
 * (BPHS). Both in the sign: 12 years. One in the sign: count to the other.
 * Neither: the stronger one counts: more planets with it, then exalted, then
 * a dual sign over a fixed over a movable one, then more degrees in its sign.
 * "mars_saturn" uses Mars and Saturn only.
 * The second cycle gives each sign 12 minus its first-cycle years.
 */
const CO_LORD: Record<number, GrahaId> = { 8: "ketu", 11: "rahu" };
const NODE_EXALT: Partial<Record<GrahaId, number>> = { rahu: 2, ketu: 8 };
const NODE_DEBIL: Partial<Record<GrahaId, number>> = { rahu: 8, ketu: 2 };
const modality = (sign: number) => ((sign - 1) % 3); // 0 movable, 1 fixed, 2 dual

export function charDasha(chart: BirthChart, rules: JyotishRules = jyotishRules()): CharPeriod[] | null {
  if (!chart.lagna) return null;
  const lagna = chart.lagna.rashi;
  const ninth = ((lagna + 7) % 12) + 1;
  const forward = SAVYA.has(ninth);
  const signOf = Object.fromEntries(chart.grahas.map((g) => [g.id, g.rashi])) as Record<GrahaId, number>;
  const degreeOf = Object.fromEntries(chart.grahas.map((g) => [g.id, g.degreeInRashi])) as Record<GrahaId, number>;
  const lordFor = (sign: number): { lord: GrahaId; both: boolean } => {
    const main: GrahaId = signLord(sign);
    const co = rules.charCoLords === "nodes" ? CO_LORD[sign] : undefined;
    if (!co) return { lord: main, both: false };
    const inMain = signOf[main] === sign;
    const inCo = signOf[co] === sign;
    if (inMain && inCo) return { lord: main, both: true };
    if (inMain) return { lord: co, both: false };
    if (inCo) return { lord: main, both: false };
    const company = (g: GrahaId) => chart.grahas.filter((x) => x.id !== g && x.rashi === signOf[g]).length;
    const exalted = (g: GrahaId) => (g === "rahu" || g === "ketu" ? NODE_EXALT[g] : EXALTATION_SIGN[g as Planet7]) === signOf[g];
    const score = (g: GrahaId): number[] => [company(g), exalted(g) ? 1 : 0, modality(signOf[g]), degreeOf[g]];
    const a = score(main), b = score(co);
    for (let i = 0; i < a.length; i++) if (a[i] !== b[i]) return { lord: a[i] > b[i] ? main : co, both: false };
    return { lord: main, both: false };
  };
  const yearsOf = (sign: number): number => {
    const { lord, both } = lordFor(sign);
    if (both) return 12;
    const at = signOf[lord];
    let n = SAVYA.has(sign) ? ((at - sign + 12) % 12) + 1 : ((sign - at + 12) % 12) + 1;
    n = n - 1;
    if (n === 0) n = 12;
    const node = lord === "rahu" || lord === "ketu";
    if ((node ? NODE_EXALT[lord] : EXALTATION_SIGN[lord as Planet7]) === at) n += 1;
    if ((node ? NODE_DEBIL[lord] : DEBILITATION_SIGN[lord as Planet7]) === at) n -= 1;
    return Math.max(1, Math.min(12, n));
  };
  const order = Array.from({ length: 12 }, (_, i) => (forward ? ((lagna - 1 + i) % 12) + 1 : ((lagna - 1 - i + 24) % 12) + 1));
  const birth = Date.parse(chart.birth.utc);
  const out: CharPeriod[] = [];
  let t = birth;
  for (const cycle of [1, 2]) {
    for (const sign of order) {
      const first = yearsOf(sign);
      const years = cycle === 1 ? first : 12 - first;
      if (years <= 0) continue;
      const end = t + years * YEAR_MS;
      out.push({ lord: lordFor(sign).lord, sign, years, start: iso(t), end: iso(end) });
      t = end;
    }
  }
  return out;
}

const round2 = (x: number) => Math.round(x * 100) / 100;
