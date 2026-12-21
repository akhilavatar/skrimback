// -----------------------------------------------------------------------------
// Jyotish Mitra round 39 — Kalachakra Dasha, in our own words.
//
// Primary source: Brihat Parashara Hora Shastra (R. Santhanam, vol. 2, the
// Kalachakra Dasha chapter, shlokas 52 onward), with P.V.R. Narasimha Rao's
// tables (Vedic Astrology: An Integrated Approach, ch. 24) to check the
// sequences. Phaladeepika ch. 22 is named as the cross-check; it is not among
// the books we were given, so it was not compared line by line.
//
//   Groups      Savya (forward) and Apasavya (backward) Nakshatras. Savya-1:
//               Ashwini, Krittika, Punarvasu, Ashlesha, Hasta, Swati, Moola,
//               Uttarashadha, Purvabhadra, Revati; Savya-2: Bharani, Pushya,
//               Chitra, Purvashadha, Uttarabhadra (BPHS lists Revati with the
//               first group; one table in the textbook puts it in the second,
//               which does not fit the pattern of threes). Apasavya-1: Rohini,
//               Magha, Vishakha, Shravana; Apasavya-2: the other eight.
//   Padas       Each pada owns 9 signs from the Kalachakra wheel; the wheel
//               simply continues from pada to pada (after Savya-1 pada 4
//               comes Savya-2 pada 1, and so on round).
//   Years       By the sign's lord: Sun 5, Moon 21, Mars 7, Mercury 9,
//               Jupiter 10, Venus 16, Saturn 4.
//   Balance     The share of the Moon's pada already crossed at birth is the
//               same share of the pada's total years (its paramayush), spent
//               before birth.
//   Deha/Jeeva  For a Savya birth, the first Dasha's sign is Deha (body) and
//               the ninth is Jeeva (life); for Apasavya the other way round.
//   Antardasha  Nine signs from the Dasha sign along the same wheel, each in
//               proportion to its years.
//   Gatis       Mandooka (frog: Virgo→Cancer, Leo→Gemini and back), Markati
//               (monkey: Leo→Cancer, Cancer→Leo), Simhavalokana (lion: a jump
//               to a trine: Sagittarius↔Aries, Pisces↔Scorpio). The sign
//               reached by such a jump is marked.
//
// We show no lifespan: the paramayush is only used to find the balance.
// -----------------------------------------------------------------------------
import { DASHA_YEAR_DAYS } from "./dasha.js";
import type { BirthChart } from "./chartService.js";
import { SIGN_LORD } from "./dignity.js";
import { registerCatalogEntries } from "./textCatalog.js";

const [Ar, Ta, Ge, Cn, Le, Vi, Li, Sc, Sg, Cp, Aq, Pi] = [1, 2, 3, 4, 5, 6, 7, 8, 9, 10, 11, 12];

/** The 8 padas of each group in wheel order: group-1 padas 1–4, then group-2 padas 1–4. */
const SAVYA: number[][] = [
  [Ar, Ta, Ge, Cn, Le, Vi, Li, Sc, Sg],
  [Cp, Aq, Pi, Sc, Li, Vi, Cn, Le, Ge],
  [Ta, Ar, Pi, Aq, Cp, Sg, Ar, Ta, Ge],
  [Cn, Le, Vi, Li, Sc, Sg, Cp, Aq, Pi],
  [Sc, Li, Vi, Cn, Le, Ge, Ta, Ar, Pi],
  [Aq, Cp, Sg, Ar, Ta, Ge, Cn, Le, Vi],
  [Li, Sc, Sg, Cp, Aq, Pi, Sc, Li, Vi],
  [Cn, Le, Ge, Ta, Ar, Pi, Aq, Cp, Sg],
];
const APASAVYA: number[][] = [
  [Sg, Cp, Aq, Pi, Ar, Ta, Ge, Le, Cn],
  [Vi, Li, Sc, Pi, Aq, Cp, Sg, Sc, Li],
  [Vi, Le, Cn, Ge, Ta, Ar, Sg, Cp, Aq],
  [Pi, Ar, Ta, Ge, Le, Cn, Vi, Li, Sc],
  [Pi, Aq, Cp, Sg, Sc, Li, Vi, Le, Cn],
  [Ge, Ta, Ar, Sg, Cp, Aq, Pi, Ar, Ta],
  [Ge, Le, Cn, Vi, Li, Sc, Pi, Aq, Cp],
  [Sg, Sc, Li, Vi, Le, Cn, Ge, Ta, Ar],
];
const WHEEL = { savya: SAVYA.flat(), apasavya: APASAVYA.flat() };

/** Nakshatra (1–27) → group and sub-group (0 = first, 1 = second). */
const SAVYA1 = [1, 3, 7, 9, 13, 15, 19, 21, 25, 27];
const SAVYA2 = [2, 8, 14, 20, 26];
const APASAVYA1 = [4, 10, 16, 22];
export function kalachakraGroup(nakshatra: number): { group: "savya" | "apasavya"; sub: 0 | 1 } {
  if (SAVYA1.includes(nakshatra)) return { group: "savya", sub: 0 };
  if (SAVYA2.includes(nakshatra)) return { group: "savya", sub: 1 };
  if (APASAVYA1.includes(nakshatra)) return { group: "apasavya", sub: 0 };
  return { group: "apasavya", sub: 1 };
}

export const KC_YEARS: Record<string, number> = { sun: 5, moon: 21, mars: 7, mercury: 9, jupiter: 10, venus: 16, saturn: 4 };
export const kcYears = (sign: number) => KC_YEARS[SIGN_LORD[sign]];

export type Gati = "mandooka" | "markati" | "simhavalokana" | null;
export function gati(from: number, to: number): Gati {
  const k = `${from}-${to}`;
  if (["6-4", "5-3", "4-6", "3-5"].includes(k)) return "mandooka";
  if (["5-4", "4-5"].includes(k)) return "markati";
  if (["9-1", "1-9", "12-8", "8-12"].includes(k)) return "simhavalokana";
  return null;
}

registerCatalogEntries({ id: "dasha", label: "Dashas" }, [
  { key: "kalachakra.intro", label: "Kalachakra Dasha: what it shows", hasTone: false },
  { key: "kalachakra.deha_jeeva", label: "Kalachakra: Deha and Jeeva signs", hasTone: false },
  { key: "kalachakra.gati.mandooka", label: "Kalachakra: frog's leap (Mandooka gati)", hasTone: true },
  { key: "kalachakra.gati.markati", label: "Kalachakra: monkey's leap (Markati gati)", hasTone: true },
  { key: "kalachakra.gati.simhavalokana", label: "Kalachakra: lion's leap (Simhavalokana gati)", hasTone: true },
]);

export interface KcPeriod { sign: number; lord: string; years: number; start: string; end: string; gati: Gati; deha?: true; jeeva?: true; sub: Array<{ sign: number; start: string; end: string }> }

const YEAR_MS = DASHA_YEAR_DAYS * 86_400_000;

/** Where the first Dasha sits on the wheel and how much of it was spent before birth. */
export function kalachakraStart(moonLongitude: number) {
  const padaSpan = 360 / 108;
  const padaIdx = Math.floor((((moonLongitude % 360) + 360) % 360) / padaSpan); // 0..107
  const nakshatra = Math.floor(padaIdx / 4) + 1;
  const pada = (padaIdx % 4) + 1;
  const { group, sub } = kalachakraGroup(nakshatra);
  const block = sub * 4 + (pada - 1);
  const signs = (group === "savya" ? SAVYA : APASAVYA)[block];
  const paramayush = signs.reduce((s, x) => s + kcYears(x), 0);
  const crossed = (((moonLongitude % 360) + 360) % 360 - padaIdx * padaSpan) / padaSpan;
  let spent = crossed * paramayush;
  let i = 0;
  while (i < 8 && spent >= kcYears(signs[i])) spent -= kcYears(signs[i++]);
  return { nakshatra, pada, group, wheelIndex: block * 9 + i, spentInFirst: spent, padaSigns: signs, paramayush };
}

export function kalachakraDasha(chart: BirthChart, count = 18) {
  const moon = chart.grahas.find((g) => g.id === "moon")!;
  const st = kalachakraStart(moon.longitude);
  const wheel = WHEEL[st.group];
  const at = (n: number) => wheel[((n % 72) + 72) % 72];
  const birthMs = new Date(chart.birth.utc).getTime();
  const periods: KcPeriod[] = [];
  let t = birthMs - st.spentInFirst * YEAR_MS;
  for (let k = 0; k < count; k++) {
    const idx = st.wheelIndex + k;
    const sign = at(idx);
    const years = kcYears(sign);
    const start = t;
    const end = t + years * YEAR_MS;
    const nine = Array.from({ length: 9 }, (_, j) => at(idx + j));
    const total = nine.reduce((s, x) => s + kcYears(x), 0);
    let s = start;
    const sub = nine.map((x) => {
      const len = ((end - start) * kcYears(x)) / total;
      const row = { sign: x, start: new Date(s).toISOString(), end: new Date(s + len).toISOString() };
      s += len;
      return row;
    });
    const prev = k === 0 ? at(idx - 1) : periods[k - 1].sign;
    periods.push({
      sign,
      lord: SIGN_LORD[sign],
      years,
      start: new Date(Math.max(start, birthMs)).toISOString(),
      end: new Date(end).toISOString(),
      gati: k === 0 ? null : gati(prev, sign),
      ...(k === 0 && st.group === "savya" ? { deha: true as const } : {}),
      ...(k === 8 && st.group === "savya" ? { jeeva: true as const } : {}),
      ...(k === 0 && st.group === "apasavya" ? { jeeva: true as const } : {}),
      ...(k === 8 && st.group === "apasavya" ? { deha: true as const } : {}),
      sub: sub.filter((x) => Date.parse(x.end) > birthMs).map((x) => ({ ...x, start: new Date(Math.max(Date.parse(x.start), birthMs)).toISOString() })),
    });
    t = end;
  }
  const deha = at(st.wheelIndex + (st.group === "savya" ? 0 : 8));
  const jeeva = at(st.wheelIndex + (st.group === "savya" ? 8 : 0));
  return {
    group: st.group,
    nakshatra: st.nakshatra,
    pada: st.pada,
    deha,
    jeeva,
    periods,
    keys: ["kalachakra.intro", "kalachakra.deha_jeeva", "kalachakra.gati.mandooka", "kalachakra.gati.markati", "kalachakra.gati.simhavalokana"],
  };
}
