// -----------------------------------------------------------------------------
// Jyotish Mitra round 36 — sign-based Dashas from P.V.R. Narasimha Rao's
// textbook (Vedic Astrology: An Integrated Approach, chapters 18–21), in our
// own words.
//
//   Narayana      Starts from the stronger of the Lagna and the 7th. Movable
//                 seed: signs in order; fixed seed: every 6th sign; dual seed:
//                 the trines, then the trines of the 10th, 7th and 4th. Forward
//                 when the 9th from the seed is odd-footed (Aries–Gemini,
//                 Libra–Sagittarius), else backward. Saturn in the seed makes
//                 it forward in order; Ketu in the seed reverses the direction.
//   Lagna Kendradi From the same seed: its quadrants, then the next houses,
//                 then the last ones; forward for an odd Lagna.
//   Sudasa        Like Lagna Kendradi but from the Sree Lagna's sign, with
//                 only the unspent share of the first Dasha left at birth.
//   Drig          The 9th house and the three signs it aspects, then the 10th
//                 and the 11th the same way, each in its own direction.
//
// Years (all four): count from the sign to its lord (forward for odd-footed
// signs, backward for even-footed ones) and take one off; 12 when the lord is
// in the sign; one more if the lord is exalted, one less if debilitated.
// Scorpio and Aquarius use the stronger of their two lords. The second cycle
// gives each sign 12 years less its first. Sub-periods: 12 equal parts,
// starting from the sign holding the lord of the stronger of the Dasha sign
// and its 7th (forward from an odd sign; Saturn forward; Ketu reverses).
//
// Kalachakra Dasha is not in this round: its rules differ a lot between books.
// -----------------------------------------------------------------------------
import type { GrahaId } from "./astro.js";
import type { BirthChart } from "./chartService.js";
import { rasiAspects, sreeLagna, strongerSign } from "./chartBasics.js";
import { DEBILITATION_SIGN, EXALTATION_SIGN, SIGN_LORD, type Planet7 } from "./dignity.js";
import { registerCatalogEntries } from "./textCatalog.js";

registerCatalogEntries({ id: "dasha", label: "Dashas" }, [
  { key: "sign_dasha.narayana", label: "Narayana Dasha: what it shows", hasTone: false },
  { key: "sign_dasha.kendradi", label: "Lagna Kendradi Dasha: what it shows", hasTone: false },
  { key: "sign_dasha.sudasa", label: "Sudasa: what it shows", hasTone: false },
  { key: "sign_dasha.drig", label: "Drig Dasha: what it shows", hasTone: false },
]);

const YEAR_MS = 365.2425 * 86_400_000;
const wrap = (n: number) => ((((n - 1) % 12) + 12) % 12) + 1;
const step = (sign: number, n: number, forward: boolean) => wrap(forward ? sign + n : sign - n);
const modality = (sign: number) => (sign - 1) % 3; // 0 movable, 1 fixed, 2 dual
/** Odd-footed signs: Aries, Taurus, Gemini, Libra, Scorpio, Sagittarius. */
export const oddFooted = (sign: number) => [1, 2, 3, 7, 8, 9].includes(sign);
const isOdd = (sign: number) => sign % 2 === 1;

const NODE_EXALT: Partial<Record<GrahaId, number>> = { rahu: 2, ketu: 8 };
const NODE_DEBIL: Partial<Record<GrahaId, number>> = { rahu: 8, ketu: 2 };

export interface SignPeriod {
  sign: number;
  years: number;
  start: string;
  end: string;
  cycle: 1 | 2;
  sub: Array<{ sign: number; start: string; end: string }>;
}

function helpers(chart: BirthChart) {
  const g = (id: GrahaId) => chart.grahas.find((x) => x.id === id)!;
  const has = (sign: number, id: GrahaId) => g(id).rashi === sign;
  /** Scorpio and Aquarius: the stronger of the two lords (more company, then exalted, then further on in its sign). */
  const lordOf = (sign: number): GrahaId => {
    const main = SIGN_LORD[sign] as GrahaId;
    const co: GrahaId | undefined = sign === 8 ? "ketu" : sign === 11 ? "rahu" : undefined;
    if (!co) return main;
    if (has(sign, main) && !has(sign, co)) return co; // the one outside the sign counts
    if (has(sign, co) && !has(sign, main)) return main;
    const company = (id: GrahaId) => chart.grahas.filter((x) => x.id !== id && x.rashi === g(id).rashi).length;
    const exalted = (id: GrahaId) => (id === "rahu" || id === "ketu" ? NODE_EXALT[id] : EXALTATION_SIGN[id as Planet7]) === g(id).rashi;
    const adv = (id: GrahaId) => (id === "rahu" || id === "ketu" ? 30 - g(id).degreeInRashi : g(id).degreeInRashi);
    const a = [company(main), exalted(main) ? 1 : 0, adv(main)];
    const b = [company(co), exalted(co) ? 1 : 0, adv(co)];
    for (let i = 0; i < a.length; i++) if (a[i] !== b[i]) return a[i] > b[i] ? main : co;
    return main;
  };
  const years = (sign: number): number => {
    const lord = lordOf(sign);
    const at = g(lord).rashi;
    let n = (oddFooted(sign) ? ((at - sign + 12) % 12) + 1 : ((sign - at + 12) % 12) + 1) - 1;
    if (n === 0) n = 12;
    const node = lord === "rahu" || lord === "ketu";
    if ((node ? NODE_EXALT[lord] : EXALTATION_SIGN[lord as Planet7]) === at) n += 1;
    if ((node ? NODE_DEBIL[lord] : DEBILITATION_SIGN[lord as Planet7]) === at) n -= 1;
    return Math.max(1, Math.min(12, n));
  };
  const subOrder = (sign: number): number[] => {
    const seed = strongerSign(chart, sign, wrap(sign + 6));
    const from = g(lordOf(seed)).rashi;
    let forward = isOdd(from);
    if (has(seed, "saturn")) forward = true;
    else if (has(seed, "ketu")) forward = !forward;
    return Array.from({ length: 12 }, (_, i) => step(from, i, forward));
  };
  return { years, subOrder, has };
}

/** Lays the signs out in time: two cycles, the first Dasha shortened to `firstShare`. */
function timeline(chart: BirthChart, order: number[], firstShare = 1): SignPeriod[] {
  const { years, subOrder } = helpers(chart);
  const out: SignPeriod[] = [];
  let t = Date.parse(chart.birth.utc);
  for (const cycle of [1, 2] as const) {
    order.forEach((sign, i) => {
      const y1 = years(sign);
      const full = cycle === 1 ? y1 : 12 - y1;
      if (full <= 0) return;
      const share = cycle === 1 && i === 0 ? firstShare : 1;
      const len = full * share * YEAR_MS;
      // Sub-periods split the full Dasha; when only part of it is left at birth, the early ones are already over.
      const startFull = t + len - full * YEAR_MS;
      const part = (full * YEAR_MS) / 12;
      const sub = subOrder(sign)
        .map((s, k) => ({ sign: s, start: startFull + k * part, end: startFull + (k + 1) * part }))
        .filter((p) => p.end > t)
        .map((p) => ({ sign: p.sign, start: new Date(Math.max(p.start, t)).toISOString(), end: new Date(p.end).toISOString() }));
      out.push({ sign, years: Math.round(full * share * 100) / 100, start: new Date(t).toISOString(), end: new Date(t + len).toISOString(), cycle, sub });
      t += len;
    });
  }
  return out;
}

export function narayanaOrder(chart: BirthChart): { seed: number; order: number[] } {
  const lagna = chart.lagna!.rashi;
  const seed = strongerSign(chart, lagna, wrap(lagna + 6));
  const { has } = helpers(chart);
  let forward = oddFooted(wrap(seed + 8));
  let kind = modality(seed);
  if (has(seed, "saturn")) {
    forward = true;
    kind = 0;
  } else if (has(seed, "ketu")) forward = !forward;
  let order: number[];
  if (kind === 0) order = Array.from({ length: 12 }, (_, i) => step(seed, i, forward));
  else if (kind === 1) order = Array.from({ length: 12 }, (_, i) => step(seed, 5 * i, forward));
  else order = [0, 9, 6, 3].flatMap((q) => [0, 4, 8].map((tr) => step(seed, q + tr, forward)));
  return { seed, order };
}

export const kendradiOrder = (seed: number, forward: boolean) => [0, 3, 6, 9, 1, 4, 7, 10, 2, 5, 8, 11].map((n) => step(seed, n, forward));

/** Drig Dasha order: the 9th, 10th and 11th houses, each followed by the signs it aspects in its own direction. */
export function drigOrder(lagna: number): number[] {
  return [9, 10, 11].flatMap((h) => {
    const s = wrap(lagna + h - 1);
    const fwd = oddFooted(s);
    const aspected = rasiAspects(s);
    return [s, ...Array.from({ length: 11 }, (_, i) => step(s, i + 1, fwd)).filter((x) => aspected.includes(x))];
  });
}

export function signDashas(chart: BirthChart, now = new Date()) {
  if (!chart.lagna) return null;
  const lagna = chart.lagna.rashi;
  const { has } = helpers(chart);

  const nar = narayanaOrder(chart);

  const seed = nar.seed;
  let kForward = isOdd(lagna);
  if (has(seed, "saturn")) kForward = true;
  else if (has(seed, "ketu")) kForward = !kForward;

  const sl = sreeLagna(chart)!;
  const slSign = sl.rashi;
  const slShare = (30 - (sl.longitude % 30)) / 30;

  const pack = (id: string, key: string, seedSign: number, periods: SignPeriod[]) => {
    const t = now.getTime();
    const running = periods.find((p) => Date.parse(p.start) <= t && Date.parse(p.end) > t) ?? null;
    const sub = running?.sub.find((p) => Date.parse(p.start) <= t && Date.parse(p.end) > t) ?? null;
    return { id, key, seed: seedSign, periods, running: running ? { sign: running.sign, end: running.end, sub: sub ? { sign: sub.sign, end: sub.end } : null } : null };
  };
  return {
    narayana: pack("narayana", "sign_dasha.narayana", nar.seed, timeline(chart, nar.order)),
    kendradi: pack("kendradi", "sign_dasha.kendradi", seed, timeline(chart, kendradiOrder(seed, kForward))),
    sudasa: pack("sudasa", "sign_dasha.sudasa", slSign, timeline(chart, kendradiOrder(slSign, isOdd(slSign)), slShare)),
    drig: pack("drig", "sign_dasha.drig", wrap(lagna + 8), timeline(chart, drigOrder(lagna))),
  };
}
