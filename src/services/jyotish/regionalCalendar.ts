// -----------------------------------------------------------------------------
// Jyotish Mitra round 28 — regional solar calendars (Tamil, Malayalam,
// Bengali, Odia).
//
// A solar month starts when the Sun enters a sidereal sign (Sankranti). Each
// region decides which civil day is "day 1" by checking the Sun's sign at a
// set moment of the day (rules as described in Reingold and Dershowitz,
// Calendrical Calculations, ch. 20, in our own words):
//
//   Odia       the next sunrise: the day the Sankranti falls on is day 1
//   Tamil      sunset: a Sankranti before sunset makes that day day 1,
//              otherwise the next day
//   Malayalam  1:12 p.m. by the day's own hours (3/5 of the daylight):
//              a Sankranti before then makes that day day 1
//   Bengali    the midnight at the start of the day: a Sankranti during the
//              day makes the next day day 1 (the special rules for a Sankranti
//              between 11:36 p.m. and 12:24 a.m. are not applied yet)
//
// Years: Tamil (60-year names, from Chithirai), Malayalam Kollam era (from
// Chingam), Bengali San (from Boishakh). The Odia year number is left out
// for the astrologer to confirm.
// -----------------------------------------------------------------------------
import * as Astronomy from "astronomy-engine";
import { angleDiff, norm360, siderealBodyLongitude, sunRiseSet } from "./astro.js";
import { wallClockMs, zoneOffsetSeconds } from "./birthTime.js";

export type SolarRegion = "tamil" | "malayalam" | "bengali" | "odia";
export const SOLAR_REGIONS: SolarRegion[] = ["tamil", "malayalam", "bengali", "odia"];

/** Month names by the Sun's sign, index 0 = Mesha. */
export const SOLAR_MONTHS: Record<SolarRegion, string[]> = {
  tamil: ["Chithirai", "Vaikasi", "Aani", "Aadi", "Aavani", "Purattasi", "Aippasi", "Karthigai", "Margazhi", "Thai", "Maasi", "Panguni"],
  malayalam: ["Medam", "Edavam", "Mithunam", "Karkidakam", "Chingam", "Kanni", "Thulam", "Vrischikam", "Dhanu", "Makaram", "Kumbham", "Meenam"],
  bengali: ["Boishakh", "Joishtho", "Asharh", "Shrabon", "Bhadro", "Ashshin", "Kartik", "Ogrohayon", "Poush", "Magh", "Falgun", "Choitro"],
  odia: ["Baisakha", "Jyeshtha", "Ashadha", "Shrabana", "Bhadraba", "Aswina", "Kartika", "Margasira", "Pousha", "Magha", "Phalguna", "Chaitra"],
};

/** 60-year cycle names (South Indian count), as in panchang.ts. */
const SAMVATSARA_60 = [
  "Prabhava", "Vibhava", "Shukla", "Pramoda", "Prajapati", "Angirasa", "Shrimukha", "Bhava", "Yuva", "Dhatu",
  "Ishvara", "Bahudhanya", "Pramathi", "Vikrama", "Vrisha", "Chitrabhanu", "Subhanu", "Tarana", "Parthiva", "Vyaya",
  "Sarvajit", "Sarvadhari", "Virodhi", "Vikriti", "Khara", "Nandana", "Vijaya", "Jaya", "Manmatha", "Durmukhi",
  "Hevilambi", "Vilambi", "Vikari", "Sharvari", "Plava", "Shubhakrit", "Shobhakrit", "Krodhi", "Vishvavasu", "Parabhava",
  "Plavanga", "Kilaka", "Saumya", "Sadharana", "Virodhikrit", "Paridhavi", "Pramadi", "Ananda", "Rakshasa", "Nala",
  "Pingala", "Kalayukti", "Siddharthi", "Raudra", "Durmati", "Dundubhi", "Rudhirodgari", "Raktakshi", "Krodhana", "Akshaya",
];

export interface SolarPlace {
  latitude: number;
  longitude: number;
  timeZone: string;
}

const DAY_MS = 86_400_000;
const sunLon = (t: Date) => siderealBodyLongitude("sun", t);
const signOf = (lon: number) => Math.floor(norm360(lon) / 30) + 1;

function midnightUtc(date: string, zone: string): Date | null {
  const wall = wallClockMs(date, "00:00");
  if (wall === null) return null;
  let off = zoneOffsetSeconds(zone, wall);
  off = zoneOffsetSeconds(zone, wall - off * 1000);
  return new Date(wall - off * 1000);
}

export function addDays(date: string, n: number): string {
  return new Date(Date.parse(`${date}T00:00:00Z`) + n * DAY_MS).toISOString().slice(0, 10);
}

function daysBetween(a: string, b: string): number {
  return Math.round((Date.parse(`${b}T00:00:00Z`) - Date.parse(`${a}T00:00:00Z`)) / DAY_MS);
}

export function localDateOf(t: Date, zone: string): string {
  return new Intl.DateTimeFormat("en-CA", { timeZone: zone, year: "numeric", month: "2-digit", day: "2-digit" }).format(t);
}

/** The moment the Sun enters `sign` (1–12), found near `guess` (within about two weeks). */
export function sankrantiOf(sign: number, guess: Date): Date {
  const target = (sign - 1) * 30;
  let t = guess.getTime();
  for (let i = 0; i < 12; i++) {
    const lon = sunLon(new Date(t));
    const speed = angleDiff(sunLon(new Date(t + DAY_MS / 2)), sunLon(new Date(t - DAY_MS / 2))) || 1;
    const step = angleDiff(target, lon) / speed;
    t += step * DAY_MS;
    if (Math.abs(step) < 1 / 1440) break; // under a minute
  }
  return new Date(t);
}

/** The Sankranti that started the sign the Sun is in at `t`. */
export function sankrantiBefore(t: Date): { at: Date; sign: number } {
  const lon = sunLon(t);
  const sign = signOf(lon);
  const back = norm360(lon) - (sign - 1) * 30; // degrees into the sign
  return { at: sankrantiOf(sign, new Date(t.getTime() - back * DAY_MS)), sign };
}

function sunTimes(date: string, place: SolarPlace): { sunrise: Date; sunset: Date; nextSunrise: Date } | null {
  const midnight = midnightUtc(date, place.timeZone);
  if (!midnight) return null;
  const obs = new Astronomy.Observer(place.latitude, place.longitude, 0);
  const sunrise = sunRiseSet(obs, 1, midnight, 1)?.date;
  if (!sunrise) return null;
  const sunset = sunRiseSet(obs, -1, sunrise, 1)?.date;
  const nextSunrise = sunRiseSet(obs, 1, new Date(sunrise.getTime() + 60_000), 1.5)?.date;
  if (!sunset || !nextSunrise) return null;
  return { sunrise, sunset, nextSunrise };
}

/** The moment of civil day `date` at which the region reads the Sun's sign. */
export function criticalMoment(region: SolarRegion, date: string, place: SolarPlace): Date | null {
  if (region === "bengali") return midnightUtc(date, place.timeZone);
  const s = sunTimes(date, place);
  if (!s) return null;
  if (region === "odia") return s.nextSunrise;
  if (region === "tamil") return s.sunset;
  return new Date(s.sunrise.getTime() + 0.6 * (s.sunset.getTime() - s.sunrise.getTime())); // malayalam
}

/** Civil date that is day 1 of the month begun by the Sankranti at `sankranti`, for a region. */
export function monthStartDate(region: SolarRegion, sankranti: Date, place: SolarPlace): string | null {
  const d0 = localDateOf(sankranti, place.timeZone);
  for (let k = -1; k <= 2; k++) {
    const d = addDays(d0, k);
    const c = criticalMoment(region, d, place);
    if (c && c.getTime() >= sankranti.getTime()) return d;
  }
  return null;
}

export interface SolarDate {
  region: SolarRegion;
  /** 0 = the month of Mesha. */
  monthIndex: number;
  month: string;
  day: number;
  /** The civil date of day 1. */
  monthStart: string;
  year: { era: string; number: number | null; name: string | null } | null;
}

/** Sun's sign whose month starts each region's year (Mesha, or Simha for Malayalam). */
const YEAR_START_SIGN: Record<SolarRegion, number> = { tamil: 1, malayalam: 5, bengali: 1, odia: 1 };

export function solarDate(region: SolarRegion, date: string, place: SolarPlace): SolarDate | null {
  const c = criticalMoment(region, date, place);
  if (!c) return null;
  const { at, sign } = sankrantiBefore(c);
  const monthStart = monthStartDate(region, at, place);
  if (!monthStart) return null;
  const day = daysBetween(monthStart, date) + 1;
  // Which Gregorian year did this region's year begin in? Step back to its first month.
  const monthsIn = (sign - YEAR_START_SIGN[region] + 12) % 12;
  const approxStart = Date.parse(`${monthStart}T00:00:00Z`) - monthsIn * 30.44 * DAY_MS;
  const startYear = new Date(approxStart).getUTCFullYear();
  let year: SolarDate["year"] = null;
  if (region === "tamil") year = { era: "Tamil year", number: null, name: SAMVATSARA_60[(((startYear - 78 + 11) % 60) + 60) % 60] };
  if (region === "malayalam") year = { era: "Kollam", number: startYear - 824, name: null };
  if (region === "bengali") year = { era: "Bangabda", number: startYear - 593, name: null };
  return { region, monthIndex: sign - 1, month: SOLAR_MONTHS[region][sign - 1], day, monthStart, year };
}

/** Every region's date for one civil day. */
export function regionalDates(date: string, place: SolarPlace): SolarDate[] {
  return SOLAR_REGIONS.map((r) => solarDate(r, date, place)).filter((x): x is SolarDate => x !== null);
}

/** Day 1 of the month that starts with the Sun entering `sign` in Gregorian `year`, by a region's rule. */
export function regionalMonthStart(region: SolarRegion, sign: number, year: number, place: SolarPlace): string | null {
  // Sankrantis come about 14 to 17 days into a Gregorian month: Mesha mid-April, Makara mid-January.
  const month = (sign + 2) % 12; // Mesha (1) → April (index 3)
  return monthStartDate(region, sankrantiOf(sign, new Date(Date.UTC(year, month, 15))), place);
}

export const REGIONAL_NOTES = [
  "Regional solar months start by each region's rule: Odia on the day of the Sankranti, Tamil if it falls before sunset, Malayalam if before 3/5 of the daylight, Bengali on the next day.",
  "The Bengali special rules for a Sankranti close to midnight, and the Odia year number, are left for the astrologer to confirm. Bangladesh keeps 14 April as Pohela Boishakh by law.",
];
