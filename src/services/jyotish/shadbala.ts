// -----------------------------------------------------------------------------
// Jyotish Mitra round 4 — Shadbala, the six-fold strength of the seven planets
// (Brihat Parashara Hora Shastra, as laid out in B. V. Raman's "Graha and
// Bhava Balas"). Values are in virupas (60 virupas = 1 rupa).
//
//   1. Sthana bala: uchcha, saptavargaja, ojayugma, kendradi, drekkana
//   2. Dig bala: distance from the planet's weak direction
//   3. Kala bala: nathonnata, paksha, tribhaga, abda, masa, vara, hora, ayana
//   4. Cheshta bala: motion (Sun = ayana, Moon = paksha, others cheshta kendra)
//   5. Naisargika bala: fixed natural strength
//   6. Drik bala: aspects received (benefic minus malefic, quartered)
//
// FIRST VERSION: planetary war (yuddha bala) is not counted yet. The Moon is a
// benefic while waxing. Round 26 settings (ruleSettings.ts): Mercury turns
// malefic when it shares a sign with a malefic; the Sun needs 6.5 rupas
// (BPHS); the year and month lords count days from creation, as in the BPHS
// worked example. The astrologer should compare 5 to 10 charts with a
// reference program before relying on it.
// -----------------------------------------------------------------------------
import { arc, compoundRel, EXALTATION_POINT, MOOLATRIKONA, OWN_SIGNS, PLANETS7, SIGN_LORD, type Planet7 } from "./dignity.js";
import { vargaSign, type Varga } from "./vargas.js";
import { declination, eclipticLatitude, norm360, sunDay } from "./astro.js";
import type { BirthChart } from "./chartService.js";
import { beneficsOf, jyotishRules, type JyotishRules } from "./ruleSettings.js";

const SAPTA_VARGAS: Varga[] = ["D1", "D2", "D3", "D7", "D9", "D12", "D30"];
export const NAISARGIKA: Record<Planet7, number> = { sun: 60, moon: 51.43, venus: 42.86, jupiter: 34.29, mercury: 25.71, mars: 17.14, saturn: 8.57 };
/** Minimum Shadbala (rupas) for a planet to count as strong. */
export const REQUIRED_RUPAS: Record<Planet7, number> = { sun: 5, moon: 6, mars: 5, mercury: 7, jupiter: 6.5, venus: 5.5, saturn: 5 };
const WEEKDAY_LORD: Planet7[] = ["sun", "moon", "mars", "mercury", "jupiter", "venus", "saturn"];
const CHALDEAN: Planet7[] = ["saturn", "jupiter", "mars", "sun", "venus", "mercury", "moon"];
const KALI_EPOCH_JD = 588465.5; // 18 Feb 3102 BCE (Julian), a Friday
// Days counted from creation (Srishti), for the year and month lords in the
// BPHS way: the day number at JD 2400410.5, chosen so that 1 June 1984 is a
// Friday whose year lord is Jupiter and month lord is Venus, as in BPHS's
// worked example. Day number n falls on weekday (n mod 7), 0 = Saturday.
const SRISHTI_DAY_AT_JD = 714404108573;
const SRISHTI_REF_JD = 2400410.5;
/** Required Shadbala with the Sun's value from the rule setting. */
export function requiredRupas(rules: JyotishRules = jyotishRules()): Record<Planet7, number> {
  return { ...REQUIRED_RUPAS, sun: Number(rules.sunMinRupas) };
}
const J2000 = 2451545.0;

/** Mean tropical longitudes (Meeus, mean equinox of date), T = Julian centuries from J2000. */
function meanLongitudes(T: number) {
  return {
    sun: norm360(280.46646 + 36000.76983 * T),
    mercury: norm360(252.250906 + 149474.0722491 * T),
    venus: norm360(181.979801 + 58519.2130302 * T),
    mars: norm360(355.433 + 19141.6964471 * T),
    jupiter: norm360(34.351519 + 3036.3027748 * T),
    saturn: norm360(50.077444 + 1223.5110686 * T),
  };
}

const weekday = (jd0: number) => (((Math.floor(jd0 + 1.5) % 7) + 7) % 7); // 0 = Sunday

export interface ShadbalaRow {
  planet: Planet7;
  sthana: { uchcha: number; saptavargaja: number; ojayugma: number; kendradi: number; drekkana: number; total: number };
  dig: number;
  kala: { nathonnata: number; paksha: number; tribhaga: number; abda: number; masa: number; vara: number; hora: number; ayana: number; yuddha: number; total: number };
  cheshta: number;
  naisargika: number;
  drik: number;
  totalVirupas: number;
  rupas: number;
  requiredRupas: number;
  /** rupas ÷ required; 1 or more counts as strong. */
  ratio: number;
}

export interface Shadbala {
  rows: ShadbalaRow[];
  notes: string[];
}

function drishti(d: number, from: Planet7): number {
  let v = 0;
  if (d >= 30 && d < 60) v = (d - 30) / 2;
  else if (d >= 60 && d < 90) v = d - 60 + 15;
  else if (d >= 90 && d < 120) v = (120 - d) / 2 + 30;
  else if (d >= 120 && d < 150) v = 150 - d;
  else if (d >= 150 && d < 180) v = (d - 150) * 2;
  else if (d >= 180 && d < 300) v = (300 - d) / 2;
  if (from === "saturn" && ((d >= 60 && d < 90) || (d >= 270 && d < 300))) v += 45;
  if (from === "jupiter" && ((d >= 120 && d < 150) || (d >= 240 && d < 270))) v += 30;
  if (from === "mars" && ((d >= 90 && d < 120) || (d >= 210 && d < 240))) v += 15;
  return Math.min(60, v);
}

const SAPTA_VALUE = { great_friend: 22.5, friend: 15, neutral: 7.5, enemy: 3.75, great_enemy: 1.875 } as const;

const r2 = (x: number) => Math.round(x * 100) / 100;

/**
 * Shadbala needs a known birth time (Lagna, houses, sunrise). Returns null
 * when the chart has no Lagna.
 */
export function shadbala(chart: BirthChart, midheaven: number, rules: JyotishRules = jyotishRules()): Shadbala | null {
  if (!chart.lagna) return null;
  const notes: string[] = ["yuddha_not_counted"];
  const utc = new Date(chart.birth.utc);
  const { latitude, longitude } = chart.birth;
  const lon: Record<Planet7, number> = {} as Record<Planet7, number>;
  const speed: Record<Planet7, number> = {} as Record<Planet7, number>;
  const sign: Record<Planet7, number> = {} as Record<Planet7, number>;
  const house: Record<Planet7, number> = {} as Record<Planet7, number>;
  for (const g of chart.grahas) {
    if (g.id === "rahu" || g.id === "ketu") continue;
    lon[g.id] = g.longitude;
    speed[g.id] = g.speed;
    sign[g.id] = g.rashi;
    house[g.id] = g.house;
  }
  const asc = chart.lagna.longitude;
  const elong = norm360(lon.moon - lon.sun); // 0..360, waxing below 180
  const pakshaArc = elong > 180 ? 360 - elong : elong;
  const moonWaxing = elong < 180;
  const benefics = beneficsOf(chart, rules);
  const isBenefic = (p: Planet7) => (p === "moon" ? moonWaxing : benefics.has(p));
  const required = requiredRupas(rules);

  // ---- time pieces
  const day = sunDay(utc, latitude, longitude);
  if (!day.sunrise) notes.push("no_sunrise");
  const lmtHours = (((utc.getUTCHours() + utc.getUTCMinutes() / 60 + utc.getUTCSeconds() / 3600 + longitude / 15) % 24) + 24) % 24;
  const fromMidnight = lmtHours > 12 ? 24 - lmtHours : lmtHours; // 0 at midnight, 12 at noon
  let varaLord: Planet7 | null = null;
  let horaLord: Planet7 | null = null;
  let abdaLord: Planet7 | null = null;
  let masaLord: Planet7 | null = null;
  let tribhagaLord: Planet7 | null = null;
  if (day.sunrise) {
    const sr = day.sunrise;
    const jdSunriseLmt = sr.getTime() / 86_400_000 + 2440587.5 + longitude / 360;
    const jd0 = Math.floor(jdSunriseLmt - 0.5) + 0.5; // local civil date of the sunrise
    const ahargana = Math.round(jd0 - KALI_EPOCH_JD);
    varaLord = WEEKDAY_LORD[weekday(jd0)];
    if (rules.abdaMasa === "kali") {
      abdaLord = WEEKDAY_LORD[weekday(KALI_EPOCH_JD + Math.floor(ahargana / 360) * 360)];
      masaLord = WEEKDAY_LORD[weekday(KALI_EPOCH_JD + Math.floor(ahargana / 30) * 30)];
    } else {
      const n = SRISHTI_DAY_AT_JD + Math.round(jd0 - SRISHTI_REF_JD);
      const lordOfDay = (d: number) => WEEKDAY_LORD[((d % 7) + 6) % 7]; // 0 = Saturday
      abdaLord = lordOfDay(Math.floor(n / 360) * 360 + 1);
      masaLord = lordOfDay(Math.floor(n / 30) * 30 + 1);
    }
    const hoursSinceSunrise = Math.floor((utc.getTime() - sr.getTime()) / 3_600_000);
    horaLord = CHALDEAN[(CHALDEAN.indexOf(varaLord) + hoursSinceSunrise) % 7];
    if (day.sunset && day.nextSunrise) {
      const t = utc.getTime();
      if (day.isDay) {
        const part = Math.min(2, Math.floor(((t - sr.getTime()) / (day.sunset.getTime() - sr.getTime())) * 3));
        tribhagaLord = (["mercury", "sun", "saturn"] as Planet7[])[Math.max(0, part)];
      } else {
        const part = Math.min(2, Math.floor(((t - day.sunset.getTime()) / (day.nextSunrise.getTime() - day.sunset.getTime())) * 3));
        tribhagaLord = (["moon", "venus", "mars"] as Planet7[])[Math.max(0, part)];
      }
    }
  }

  // ---- mean longitudes for cheshta kendra (tropical)
  const T = (utc.getTime() / 86_400_000 + 2440587.5 - J2000) / 36525;
  const mean = meanLongitudes(T);
  const ayan = chart.settings.ayanamshaDeg;
  const tropical = (p: Planet7) => norm360(lon[p] + ayan);

  const rows: ShadbalaRow[] = PLANETS7.map((p) => {
    const degInSign = lon[p] - (sign[p] - 1) * 30;
    // 1. Sthana
    const uchcha = arc(lon[p], EXALTATION_POINT[p] + 180) / 3;
    let saptavargaja = 0;
    for (const v of SAPTA_VARGAS) {
      const s = vargaSign(v, lon[p]);
      const mt = MOOLATRIKONA[p];
      if (v === "D1" && mt.sign === s && degInSign >= mt.from && degInSign < mt.to) saptavargaja += 45;
      else if (OWN_SIGNS[p].includes(s)) saptavargaja += 30;
      else {
        const lord = SIGN_LORD[s];
        saptavargaja += lord === p ? 30 : SAPTA_VALUE[compoundRel(p, lord, sign[p], sign[lord])];
      }
    }
    const navSign = vargaSign("D9", lon[p]);
    const wantsEven = p === "moon" || p === "venus";
    const ojayugma = (sign[p] % 2 === (wantsEven ? 0 : 1) ? 15 : 0) + (navSign % 2 === (wantsEven ? 0 : 1) ? 15 : 0);
    const h = house[p];
    const kendradi = [1, 4, 7, 10].includes(h) ? 60 : [2, 5, 8, 11].includes(h) ? 30 : 15;
    const dk = degInSign < 10 ? 0 : degInSign < 20 ? 1 : 2;
    const drekkana = (["sun", "mars", "jupiter"].includes(p) && dk === 0) || (["mercury", "saturn"].includes(p) && dk === 1) || (["moon", "venus"].includes(p) && dk === 2) ? 15 : 0;
    const sthanaTotal = uchcha + saptavargaja + ojayugma + kendradi + drekkana;

    // 2. Dig: strongest at Lagna (Jupiter, Mercury), MC (Sun, Mars), 7th (Saturn), 4th (Moon, Venus)
    const strongest = p === "jupiter" || p === "mercury" ? asc : p === "sun" || p === "mars" ? midheaven : p === "saturn" ? asc + 180 : midheaven + 180;
    const dig = arc(lon[p], strongest + 180) / 3;

    // 3. Kala
    const nathonnata = p === "mercury" ? 60 : ["moon", "mars", "saturn"].includes(p) ? 60 * (1 - fromMidnight / 12) : 60 * (fromMidnight / 12);
    const pakshaBase = isBenefic(p) ? pakshaArc / 3 : 60 - pakshaArc / 3;
    const paksha = p === "moon" ? pakshaBase * 2 : pakshaBase;
    const tribhaga = p === "jupiter" ? 60 : tribhagaLord === p ? 60 : 0;
    const abda = abdaLord === p ? 15 : 0;
    const masa = masaLord === p ? 30 : 0;
    const vara = varaLord === p ? 45 : 0;
    const hora = horaLord === p ? 60 : 0;
    const dec = declination(p, utc);
    const decTerm = p === "moon" || p === "saturn" ? -dec : p === "mercury" ? Math.abs(dec) : dec;
    const ayanaBase = ((24 + decTerm) / 48) * 60;
    const ayana = p === "sun" ? ayanaBase * 2 : ayanaBase;
    const kalaTotal = nathonnata + paksha + tribhaga + abda + masa + vara + hora + ayana;

    // 4. Cheshta
    let cheshta: number;
    if (p === "sun") cheshta = ayanaBase;
    else if (p === "moon") cheshta = pakshaBase;
    else {
      const outer = p === "mars" || p === "jupiter" || p === "saturn";
      const madhya = outer ? mean[p] : mean.sun;
      const seeghrocha = outer ? mean.sun : mean[p];
      let k = norm360(seeghrocha - (madhya + tropical(p)) / 2);
      if (k > 180) k = 360 - k;
      cheshta = k / 3;
    }

    // 6. Drik
    let drikSum = 0;
    for (const q of PLANETS7) {
      if (q === p) continue;
      const d = norm360(lon[p] - lon[q]);
      const v = drishti(d, q);
      drikSum += isBenefic(q) ? v : -v;
    }
    const drik = drikSum / 4;

    const total = sthanaTotal + dig + kalaTotal + cheshta + NAISARGIKA[p] + drik;
    const rupas = total / 60;
    return {
      planet: p,
      sthana: { uchcha: r2(uchcha), saptavargaja: r2(saptavargaja), ojayugma, kendradi, drekkana, total: r2(sthanaTotal) },
      dig: r2(dig),
      kala: { nathonnata: r2(nathonnata), paksha: r2(paksha), tribhaga, abda, masa, vara, hora, ayana: r2(ayana), yuddha: 0, total: r2(kalaTotal) },
      cheshta: r2(cheshta),
      naisargika: NAISARGIKA[p],
      drik: r2(drik),
      totalVirupas: r2(total),
      rupas: r2(rupas),
      requiredRupas: required[p],
      ratio: r2(rupas / required[p]),
    };
  });
  if (rules.yuddha === "on") applyYuddha(rows, lon, utc, required);
  return { rows, notes };
}

const WAR_PLANETS: Planet7[] = ["mars", "mercury", "jupiter", "venus", "saturn"];

/** Planetary war: pairs within 1°; the one further north wins the gap between their totals. */
export function warPairs(lon: Record<Planet7, number>, lat: (p: Planet7) => number): Array<{ winner: Planet7; loser: Planet7 }> {
  const out: Array<{ winner: Planet7; loser: Planet7 }> = [];
  for (let i = 0; i < WAR_PLANETS.length; i++) {
    for (let j = i + 1; j < WAR_PLANETS.length; j++) {
      const a = WAR_PLANETS[i], b = WAR_PLANETS[j];
      const gap = Math.abs(((lon[a] - lon[b] + 540) % 360) - 180);
      if (gap >= 1) continue;
      out.push(lat(a) >= lat(b) ? { winner: a, loser: b } : { winner: b, loser: a });
    }
  }
  return out;
}

function applyYuddha(rows: ShadbalaRow[], lon: Record<Planet7, number>, utc: Date, required: Record<Planet7, number>) {
  const row = (p: Planet7) => rows.find((r) => r.planet === p)!;
  for (const { winner, loser } of warPairs(lon, (p) => eclipticLatitude(p as Exclude<Planet7, "sun" | "moon">, utc))) {
    const w = row(winner), l = row(loser);
    const diff = Math.abs(w.totalVirupas - l.totalVirupas);
    for (const [r, d] of [[w, diff], [l, -diff]] as Array<[ShadbalaRow, number]>) {
      r.kala.yuddha = r2(r.kala.yuddha + d);
      r.kala.total = r2(r.kala.total + d);
      r.totalVirupas = r2(r.totalVirupas + d);
      r.rupas = r2(r.totalVirupas / 60);
      r.ratio = r2(r.rupas / required[r.planet]);
    }
  }
}
