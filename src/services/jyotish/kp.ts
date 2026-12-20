// -----------------------------------------------------------------------------
// Jyotish Mitra round 5 — KP (Krishnamurti Paddhati) chart.
//   - house cusps by the Placidus system (KP's standard), sidereal
//   - for every cusp and planet: sign lord, star (Nakshatra) lord, sub-lord
//   - house significators at four levels (KP order):
//       1. planets in the star of the occupants
//       2. occupants of the house
//       3. planets in the star of the cusp's sign lord
//       4. the cusp's sign lord
// AYANAMSHA (round 26): Krishnamurti by default, about 6 minutes below Lahiri,
// as the KP Readers use; JYOTISH_RULE_KP_AYANAMSHA=lahiri keeps Lahiri.
// Placidus has no answer very near the poles; beyond 66° latitude cusps fall
// back to equal houses from the Lagna (noted in the result).
// -----------------------------------------------------------------------------
import * as Astronomy from "astronomy-engine";
import { norm360, skyMoment, type GrahaId } from "./astro.js";
import { SIGN_LORD } from "./dignity.js";
import { krishnamurtiAyanamshaDeg } from "./ayanamsha.js";
import { jyotishRules, type JyotishRules } from "./ruleSettings.js";
import type { BirthChart } from "./chartService.js";
import { registerCatalogEntries } from "./textCatalog.js";

registerCatalogEntries({ id: "kp", label: "KP system" }, [
  { key: "kp.cusp", label: "KP: house cusp", hasTone: false },
  { key: "kp.star_lord", label: "KP: star lord", hasTone: false },
  { key: "kp.sub_lord", label: "KP: sub-lord", hasTone: false },
  { key: "kp.significator", label: "KP: significators", hasTone: false },
]);

const DEG = Math.PI / 180;
/** Vimshottari order and years: Ketu 7, Venus 20, Sun 6, Moon 10, Mars 7, Rahu 18, Jupiter 16, Saturn 19, Mercury 17. */
export const VIMSHOTTARI: Array<[GrahaId, number]> = [
  ["ketu", 7], ["venus", 20], ["sun", 6], ["moon", 10], ["mars", 7], ["rahu", 18], ["jupiter", 16], ["saturn", 19], ["mercury", 17],
];
const NAK = 360 / 27;

export interface KpPoint {
  longitude: number;
  signLord: GrahaId;
  starLord: GrahaId;
  subLord: GrahaId;
}

/** Sign, star and sub lord of a sidereal longitude. */
export function kpLords(longitude: number): KpPoint {
  const lon = norm360(longitude);
  const nakIdx = Math.min(26, Math.floor((lon * 27) / 360));
  const starIdx = nakIdx % 9;
  let within = ((lon - nakIdx * NAK) / NAK) * 120; // position in "years" across the Nakshatra
  let sub: GrahaId = VIMSHOTTARI[starIdx][0];
  for (let i = 0; i < 9; i++) {
    const [g, yrs] = VIMSHOTTARI[(starIdx + i) % 9];
    if (within < yrs || i === 8) { sub = g; break; }
    within -= yrs;
  }
  return { longitude: Math.round(lon * 1e6) / 1e6, signLord: SIGN_LORD[Math.floor(lon / 30) + 1], starLord: VIMSHOTTARI[starIdx][0], subLord: sub };
}

/** Tropical Placidus cusps (index 0 = house 1) from RAMC, latitude, obliquity. Null if not solvable. */
export function placidusCusps(ramcDeg: number, latDeg: number, epsDeg: number, ascTropical: number, mcTropical: number): number[] | null {
  if (Math.abs(latDeg) >= 66) return null;
  const eps = epsDeg * DEG;
  const phi = latDeg * DEG;
  const lonFromRa = (ra: number) => norm360(Math.atan2(Math.sin(ra * DEG), Math.cos(ra * DEG) * Math.cos(eps)) / DEG);
  const solve = (fraction: number, above: boolean): number | null => {
    // above horizon (houses 11, 12): RA = RAMC + f·(90 + AD); below (2, 3): RA = RAMC + 180 − f·(90 − AD)
    const ra0 = above ? ramcDeg + fraction * 90 : ramcDeg + 180 - fraction * 90;
    let lon = lonFromRa(ra0);
    for (let i = 0; i < 50; i++) {
      const dec = Math.asin(Math.sin(eps) * Math.sin(lon * DEG));
      const x = Math.tan(phi) * Math.tan(dec);
      if (Math.abs(x) > 1) return null;
      const ad = Math.asin(x) / DEG;
      const ra = above ? ramcDeg + fraction * (90 + ad) : ramcDeg + 180 - fraction * (90 - ad);
      const next = lonFromRa(ra);
      if (Math.abs(norm360(next - lon + 180) - 180) < 1e-7) return next;
      lon = next;
    }
    return lon;
  };
  const c11 = solve(1 / 3, true);
  const c12 = solve(2 / 3, true);
  const c2 = solve(2 / 3, false);
  const c3 = solve(1 / 3, false);
  if (c11 === null || c12 === null || c2 === null || c3 === null) return null;
  const cusps = [ascTropical, c2, c3, norm360(mcTropical + 180), norm360(c11 + 180), norm360(c12 + 180), norm360(ascTropical + 180), norm360(c2 + 180), norm360(c3 + 180), mcTropical, c11, c12];
  return cusps;
}

export interface KpChart {
  cusps: Array<KpPoint & { house: number }>;
  planets: Array<KpPoint & { id: GrahaId; house: number }>;
  significators: Array<{ house: number; levels: [GrahaId[], GrahaId[], GrahaId[], GrahaId[]] }>;
  houseSystem: "placidus" | "equal";
  /** Round 26: which ayanamsha the KP chart uses (JYOTISH_RULE_KP_AYANAMSHA), and its value. */
  ayanamsha: "lahiri" | "krishnamurti";
  ayanamshaDeg: number;
}

/** Needs a known birth time; returns null otherwise. */
export function kpChart(chart: BirthChart, rules: JyotishRules = jyotishRules()): KpChart | null {
  if (!chart.lagna) return null;
  const utc = new Date(chart.birth.utc);
  const m = skyMoment(utc);
  const ramc = norm360(Astronomy.SiderealTime(m.time) * 15 + chart.birth.longitude);
  const eps = m.trueObliquity;
  const lahiriShift = m.nutationLon + m.ayanamsha; // the main chart is Lahiri
  const ayanamsha = rules.kpAyanamsha;
  const ayanDeg = ayanamsha === "krishnamurti" ? krishnamurtiAyanamshaDeg(m.jdUt) : m.ayanamsha;
  const shift = m.nutationLon + ayanDeg; // tropical (true equinox) → KP sidereal
  const toKp = (lahiriLon: number) => norm360(lahiriLon + m.ayanamsha - ayanDeg);
  const ascTrop = norm360(chart.lagna.longitude + lahiriShift);
  const mcTrop = norm360(Math.atan2(Math.sin(ramc * DEG), Math.cos(ramc * DEG) * Math.cos(eps * DEG)) / DEG);
  const trop = placidusCusps(ramc, chart.birth.latitude, eps, ascTrop, mcTrop);
  const houseSystem = trop ? "placidus" : "equal";
  const sidCusps = trop ? trop.map((c) => norm360(c - shift)) : Array.from({ length: 12 }, (_, i) => norm360(toKp(chart.lagna!.longitude) + i * 30));

  const houseOf = (lon: number): number => {
    for (let i = 0; i < 12; i++) {
      const start = sidCusps[i];
      const end = sidCusps[(i + 1) % 12];
      const span = norm360(end - start);
      if (norm360(lon - start) < span) return i + 1;
    }
    return 1;
  };

  const cusps = sidCusps.map((c, i) => ({ house: i + 1, ...kpLords(c) }));
  const planets = chart.grahas.map((g) => ({ id: g.id, house: houseOf(toKp(g.longitude)), ...kpLords(toKp(g.longitude)) }));

  const significators = kpSignificators(cusps, planets);
  return { cusps, planets, significators, houseSystem, ayanamsha, ayanamshaDeg: Math.round(ayanDeg * 1e6) / 1e6 };
}

/** House significators at KP's four levels, from cusps and planets with their lords and houses. */
export function kpSignificators(
  cusps: Array<KpPoint & { house: number }>,
  planets: Array<KpPoint & { id: GrahaId; house: number }>,
): Array<{ house: number; levels: [GrahaId[], GrahaId[], GrahaId[], GrahaId[]] }> {
  return cusps.map((c) => {
    const occupants = planets.filter((p) => p.house === c.house).map((p) => p.id);
    const inStarOf = (lords: GrahaId[]) => planets.filter((p) => lords.includes(p.starLord)).map((p) => p.id);
    const owner = c.signLord;
    return {
      house: c.house,
      levels: [inStarOf(occupants), occupants, inStarOf([owner]), [owner]] as [GrahaId[], GrahaId[], GrahaId[], GrahaId[]],
    };
  });
}
