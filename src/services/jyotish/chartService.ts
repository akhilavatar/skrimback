// -----------------------------------------------------------------------------
// Jyotish Mitra round 1 — the birth chart (Kundli basics).
//
// Builds, from a birth date, time and place:
//   - the nine grahas: sidereal longitude, Rashi, degree in the Rashi,
//     Nakshatra and Pada, Nakshatra lord, retrograde and combust flags, house
//   - the Lagna (ascendant) with its Rashi, Nakshatra and Pada
//   - the twelve houses (whole-sign: the Lagna's Rashi is house 1)
//   - the Moon sign (Rashi), Sun sign and birth Nakshatra
//
// Unknown birth time: the chart is cast for 12:00 local time, no Lagna is
// given, and houses are counted from the Moon's Rashi (Chandra Lagna), the
// usual fallback. Approximate time: the Lagna is also worked out an hour
// either side (or the window given) and `lagnaCertain` says whether it stays
// in the same Rashi.
//
// Defaults (each can be changed later with the astrologer): Lahiri
// ayanamsha, mean Rahu (true Rahu on request), whole-sign houses, classical
// combustion distances.
// -----------------------------------------------------------------------------
import { birthToUtc, type LocalBirth, type TimeNote } from "./birthTime.js";
import { GRAHA_ORDER, angleDiff, grahaPositions, norm360, siderealAscendant, skyMoment, type GrahaId, type NodeType } from "./astro.js";

export const ENGINE_VERSION = "jyotish-r1";

export const RASHIS = [
  { id: 1, name: "Mesha", english: "Aries", lord: "mars" },
  { id: 2, name: "Vrishabha", english: "Taurus", lord: "venus" },
  { id: 3, name: "Mithuna", english: "Gemini", lord: "mercury" },
  { id: 4, name: "Karka", english: "Cancer", lord: "moon" },
  { id: 5, name: "Simha", english: "Leo", lord: "sun" },
  { id: 6, name: "Kanya", english: "Virgo", lord: "mercury" },
  { id: 7, name: "Tula", english: "Libra", lord: "venus" },
  { id: 8, name: "Vrishchika", english: "Scorpio", lord: "mars" },
  { id: 9, name: "Dhanu", english: "Sagittarius", lord: "jupiter" },
  { id: 10, name: "Makara", english: "Capricorn", lord: "saturn" },
  { id: 11, name: "Kumbha", english: "Aquarius", lord: "saturn" },
  { id: 12, name: "Meena", english: "Pisces", lord: "jupiter" },
] as const;

const NAKSHATRA_NAMES = [
  "Ashwini", "Bharani", "Krittika", "Rohini", "Mrigashira", "Ardra", "Punarvasu", "Pushya", "Ashlesha",
  "Magha", "Purva Phalguni", "Uttara Phalguni", "Hasta", "Chitra", "Swati", "Vishakha", "Anuradha", "Jyeshtha",
  "Mula", "Purva Ashadha", "Uttara Ashadha", "Shravana", "Dhanishta", "Shatabhisha", "Purva Bhadrapada", "Uttara Bhadrapada", "Revati",
] as const;
/** Vimshottari order of Nakshatra lords, repeating every nine Nakshatras. */
const NAKSHATRA_LORDS: GrahaId[] = ["ketu", "venus", "sun", "moon", "mars", "rahu", "jupiter", "saturn", "mercury"];

export const NAKSHATRAS = NAKSHATRA_NAMES.map((name, i) => ({ id: i + 1, name, lord: NAKSHATRA_LORDS[i % 9] }));

export const GRAHA_NAMES: Record<GrahaId, { name: string; english: string }> = {
  sun: { name: "Surya", english: "Sun" },
  moon: { name: "Chandra", english: "Moon" },
  mars: { name: "Mangal", english: "Mars" },
  mercury: { name: "Budh", english: "Mercury" },
  jupiter: { name: "Guru", english: "Jupiter" },
  venus: { name: "Shukra", english: "Venus" },
  saturn: { name: "Shani", english: "Saturn" },
  rahu: { name: "Rahu", english: "Rahu" },
  ketu: { name: "Ketu", english: "Ketu" },
};

/** Distance from the Sun (degrees) inside which a graha is combust. [direct, retrograde] */
export const COMBUST_DEG: Partial<Record<GrahaId, [number, number]>> = {
  moon: [12, 12],
  mars: [17, 17],
  mercury: [14, 12],
  jupiter: [11, 11],
  venus: [10, 8],
  saturn: [15, 15],
};

export interface Placement {
  longitude: number;
  rashi: number;
  degreeInRashi: number;
  nakshatra: number;
  pada: number;
  nakshatraLord: GrahaId;
}

export function placementOf(longitude: number): Placement {
  const lon = norm360(longitude);
  // Multiply before dividing so exact boundaries (e.g. 120° = start of Magha)
  // don't slip into the previous Nakshatra through floating-point rounding.
  const rashi = Math.min(12, Math.floor(lon / 30) + 1);
  const nakIdx = Math.min(26, Math.floor((lon * 27) / 360));
  const pada = Math.min(4, Math.max(1, Math.floor((lon * 108) / 360) - nakIdx * 4 + 1));
  return {
    longitude: round6(lon),
    rashi,
    degreeInRashi: round6(lon - (rashi - 1) * 30),
    nakshatra: nakIdx + 1,
    pada,
    nakshatraLord: NAKSHATRA_LORDS[nakIdx % 9],
  };
}

const round6 = (x: number) => Math.round(x * 1e6) / 1e6;

export type TimeAccuracy = "exact" | "approximate" | "unknown";

export interface ChartInput extends Omit<LocalBirth, "time"> {
  /** HH:MM[:SS]; ignored when timeAccuracy is "unknown". */
  time?: string;
  timeAccuracy: TimeAccuracy;
  /** For "approximate": how far either side the real time may be (minutes). */
  timeWindowMinutes?: number;
  nodeType: NodeType;
}

export interface GrahaInChart extends Placement {
  id: GrahaId;
  name: string;
  english: string;
  speed: number;
  retrograde: boolean;
  combust: boolean;
  house: number;
}

export interface BirthChart {
  engine: string;
  settings: { ayanamsha: "lahiri"; ayanamshaDeg: number; nodeType: NodeType; houseSystem: "whole_sign"; housesFrom: "lagna" | "moon" };
  birth: { utc: string; offsetSeconds: number; timeAccuracy: TimeAccuracy; notes: TimeNote[]; latitude: number; longitude: number };
  lagna: (Placement & { certain: boolean; rangeRashis: number[] }) | null;
  grahas: GrahaInChart[];
  houses: Array<{ house: number; rashi: number; lord: GrahaId; grahas: GrahaId[] }>;
  summary: { lagnaRashi: number | null; moonRashi: number; sunRashi: number; birthNakshatra: number; birthPada: number };
}

export type ChartResult = { ok: true; chart: BirthChart } | { ok: false; error: "bad_time" | "bad_place" };

export function buildChart(input: ChartInput): ChartResult {
  if (Math.abs(input.latitude) > 89.9 || Math.abs(input.longitude) > 180) return { ok: false, error: "bad_place" };
  const time = input.timeAccuracy === "unknown" ? "12:00" : input.time;
  if (!time) return { ok: false, error: "bad_time" };
  const instant = birthToUtc({ ...input, time });
  if (!instant) return { ok: false, error: "bad_time" };

  const utc = instant.utc;
  const sky = skyMoment(utc);
  const positions = grahaPositions(utc, input.nodeType);
  const sun = positions.find((p) => p.id === "sun")!;
  const moon = positions.find((p) => p.id === "moon")!;

  let lagna: BirthChart["lagna"] = null;
  if (input.timeAccuracy !== "unknown") {
    const asc = siderealAscendant(utc, input.latitude, input.longitude);
    const p = placementOf(asc);
    let rangeRashis = [p.rashi];
    if (input.timeAccuracy === "approximate") {
      const w = (input.timeWindowMinutes ?? 60) * 60_000;
      const early = placementOf(siderealAscendant(new Date(utc.getTime() - w), input.latitude, input.longitude)).rashi;
      const late = placementOf(siderealAscendant(new Date(utc.getTime() + w), input.latitude, input.longitude)).rashi;
      rangeRashis = Array.from(new Set([early, p.rashi, late]));
    }
    lagna = { ...p, certain: rangeRashis.length === 1, rangeRashis };
  }

  const firstHouseRashi = lagna ? lagna.rashi : placementOf(moon.longitude).rashi;
  const houseOf = (rashi: number) => ((rashi - firstHouseRashi + 12) % 12) + 1;

  const grahas: GrahaInChart[] = GRAHA_ORDER.map((id) => {
    const pos = positions.find((p) => p.id === id)!;
    const pl = placementOf(pos.longitude);
    const retrograde = id === "sun" || id === "moon" ? false : pos.speed < 0;
    const limits = COMBUST_DEG[id];
    const combust = limits ? Math.abs(angleDiff(pos.longitude, sun.longitude)) < (retrograde ? limits[1] : limits[0]) : false;
    return { id, ...GRAHA_NAMES[id], ...pl, speed: round6(pos.speed), retrograde, combust, house: houseOf(pl.rashi) };
  });

  const houses = Array.from({ length: 12 }, (_, i) => {
    const rashi = ((firstHouseRashi - 1 + i) % 12) + 1;
    return { house: i + 1, rashi, lord: RASHIS[rashi - 1].lord as GrahaId, grahas: grahas.filter((g) => g.rashi === rashi).map((g) => g.id) };
  });

  const moonPl = placementOf(moon.longitude);
  return {
    ok: true,
    chart: {
      engine: ENGINE_VERSION,
      settings: { ayanamsha: "lahiri", ayanamshaDeg: round6(sky.ayanamsha), nodeType: input.nodeType, houseSystem: "whole_sign", housesFrom: lagna ? "lagna" : "moon" },
      birth: { utc: utc.toISOString(), offsetSeconds: instant.offsetSeconds, timeAccuracy: input.timeAccuracy, notes: instant.notes, latitude: input.latitude, longitude: input.longitude },
      lagna,
      grahas,
      houses,
      summary: { lagnaRashi: lagna?.rashi ?? null, moonRashi: moonPl.rashi, sunRashi: placementOf(sun.longitude).rashi, birthNakshatra: moonPl.nakshatra, birthPada: moonPl.pada },
    },
  };
}
