// -----------------------------------------------------------------------------
// Jyotish Mitra round 6 — Panchang for one day at one place.
//
// The Vedic day runs from sunrise to the next sunrise. For the civil date
// asked for, we take the first sunrise after local midnight and work out:
//
//   - the five limbs: Tithi, Nakshatra, Yoga, Karana and Vara (weekday),
//     each with the time it ends (one day can hold two Tithis, and so on)
//   - sunrise, sunset, moonrise, moonset; Moon's and Sun's Rashi
//   - month (Amanta and Purnimanta, with Adhika), Shaka and Vikram year, Ayana
//   - Rahu Kalam, Yamaganda, Gulika Kalam, Abhijit, Brahma Muhurta, Durmuhurta
//   - the 24 Horas, the 16 Choghadiyas, and the Lagna (rising sign) timings
//   - Panchaka (Moon in Kumbha or Meena)
//
// Every time is a UTC instant; the app shows it in the place's time zone.
// Defaults for the astrologer to confirm are listed in PANCHANG_NOTES.
// -----------------------------------------------------------------------------
import * as Astronomy from "astronomy-engine";
import { angleDiff, norm360, siderealAscendant, siderealBodyLongitude, sunRiseSet, type GrahaId } from "./astro.js";
import { wallClockMs, zoneOffsetSeconds } from "./birthTime.js";
import { NAKSHATRAS } from "./chartService.js";
import { registerCatalogEntries } from "./textCatalog.js";
import { jyotishRules, type JyotishRules } from "./ruleSettings.js";
import { regionalDates, REGIONAL_NOTES, type SolarDate } from "./regionalCalendar.js";

export const TITHI_NAMES = [
  "Pratipada", "Dwitiya", "Tritiya", "Chaturthi", "Panchami", "Shashthi", "Saptami", "Ashtami",
  "Navami", "Dashami", "Ekadashi", "Dwadashi", "Trayodashi", "Chaturdashi",
] as const;

export const PANCHANG_YOGA_NAMES = [
  "Vishkambha", "Priti", "Ayushman", "Saubhagya", "Shobhana", "Atiganda", "Sukarma", "Dhriti", "Shula",
  "Ganda", "Vriddhi", "Dhruva", "Vyaghata", "Harshana", "Vajra", "Siddhi", "Vyatipata", "Variyana",
  "Parigha", "Shiva", "Siddha", "Sadhya", "Shubha", "Shukla", "Brahma", "Indra", "Vaidhriti",
] as const;

const MOVABLE_KARANAS = ["Bava", "Balava", "Kaulava", "Taitila", "Gara", "Vanija", "Vishti"] as const;
export const KARANA_NAMES = [...MOVABLE_KARANAS, "Shakuni", "Chatushpada", "Naga", "Kimstughna"] as const;

export const VARAS: Array<{ name: string; english: string; lord: GrahaId }> = [
  { name: "Ravivara", english: "Sunday", lord: "sun" },
  { name: "Somavara", english: "Monday", lord: "moon" },
  { name: "Mangalavara", english: "Tuesday", lord: "mars" },
  { name: "Budhavara", english: "Wednesday", lord: "mercury" },
  { name: "Guruvara", english: "Thursday", lord: "jupiter" },
  { name: "Shukravara", english: "Friday", lord: "venus" },
  { name: "Shanivara", english: "Saturday", lord: "saturn" },
];

export const LUNAR_MONTHS = [
  "Chaitra", "Vaishakha", "Jyeshtha", "Ashadha", "Shravana", "Bhadrapada",
  "Ashwin", "Kartika", "Margashirsha", "Pausha", "Magha", "Phalguna",
] as const;

export const CHOGHADIYA = [
  { name: "Udveg", quality: "bad", lord: "sun" },
  { name: "Char", quality: "neutral", lord: "venus" },
  { name: "Labh", quality: "good", lord: "mercury" },
  { name: "Amrit", quality: "good", lord: "moon" },
  { name: "Kaal", quality: "bad", lord: "saturn" },
  { name: "Shubh", quality: "good", lord: "jupiter" },
  { name: "Rog", quality: "bad", lord: "mars" },
] as const;

/** Hora lords in the Chaldean order (slowest to fastest). */
const HORA_ORDER: GrahaId[] = ["saturn", "jupiter", "mars", "sun", "venus", "mercury", "moon"];

/** 1-based eighth of the daytime, Sunday..Saturday. */
const RAHU_KALAM_PART = [8, 2, 7, 5, 6, 4, 3];
const YAMAGANDA_PART = [5, 4, 3, 2, 1, 7, 6];
const GULIKA_PART = [7, 6, 5, 4, 3, 2, 1];
/** 1-based day muhurtas (of 15); Tuesday also has night muhurta 7. */
const DURMUHURTA_DAY: number[][] = [[14], [9, 12], [4], [8], [6, 12], [4, 9], [1, 2]];

/**
 * Round 21 — start of Varjyam (Tyajya) and Amrit Kalam in ghatis, out of the
 * 60 ghatis of each Nakshatra; each lasts 4 ghatis of that Nakshatra.
 * Commonly printed tables; a few Nakshatras vary between almanacs (Ardra 21
 * or 11, Uttara Phalguni 18 or 1, Mula 20 or 56): astrologer to confirm.
 */
export const VARJYAM_GHATI = [50, 24, 30, 40, 14, 21, 30, 20, 32, 30, 20, 18, 21, 20, 14, 14, 10, 14, 20, 24, 20, 10, 10, 18, 16, 24, 30];
export const AMRIT_GHATI = [42, 48, 54, 52, 38, 35, 54, 44, 56, 54, 44, 42, 45, 44, 38, 38, 34, 38, 44, 48, 44, 34, 34, 42, 40, 48, 54];

/** The 60 Samvatsara names (Prabhava first). */
export const SAMVATSARA_NAMES = [
  "Prabhava", "Vibhava", "Shukla", "Pramoda", "Prajapati", "Angirasa", "Shrimukha", "Bhava", "Yuva", "Dhatu",
  "Ishvara", "Bahudhanya", "Pramathi", "Vikrama", "Vrisha", "Chitrabhanu", "Subhanu", "Tarana", "Parthiva", "Vyaya",
  "Sarvajit", "Sarvadhari", "Virodhi", "Vikriti", "Khara", "Nandana", "Vijaya", "Jaya", "Manmatha", "Durmukhi",
  "Hevilambi", "Vilambi", "Vikari", "Sharvari", "Plava", "Shubhakrit", "Shobhakrit", "Krodhi", "Vishvavasu", "Parabhava",
  "Plavanga", "Kilaka", "Saumya", "Sadharana", "Virodhikrit", "Paridhavi", "Pramadi", "Ananda", "Rakshasa", "Nala",
  "Pingala", "Kalayukti", "Siddharthi", "Raudra", "Durmati", "Dundubhi", "Rudhirodgari", "Raktakshi", "Krodhana", "Akshaya",
];

/**
 * Samvatsara of a Shaka year. South India (Chaitradi lunar year):
 * (Shaka + 11) mod 60, so Shaka 1946 (2024–25) is Krodhi. North India
 * names the year by Jupiter's mean sign, which runs 13 names ahead today
 * (Shaka 1946 is Pingala). Astrologer to confirm the North Indian rule.
 */
export function samvatsara(shaka: number): { south: string; north: string } {
  const at = (n: number) => SAMVATSARA_NAMES[((n % 60) + 60) % 60];
  return { south: at(shaka + 11), north: at(shaka + 24) };
}

/** Ritus by Amanta month pairs (Chaitra and Vaishakha = Vasanta, and so on). */
export const RITUS = ["Vasanta", "Grishma", "Varsha", "Sharad", "Hemanta", "Shishira"] as const;
/** Disha Shool (direction to avoid starting a journey), Sunday..Saturday. */
export const DISHA_SHOOL = ["W", "E", "N", "N", "S", "W", "E"] as const;

export const PANCHANG_NOTES = [
  "Sunrise and sunset use the Sun's upper edge with normal refraction (a server setting can switch to the Sun's centre with no refraction).",
  "Tithi, Nakshatra, Yoga and Karana are those running at sunrise, with their end times.",
  "Month names: Amanta (new moon to new moon) and Purnimanta (full moon to full moon). Adhika when no Sankranti falls in the month; Kshaya (a skipped month) when two fall in it. In an Adhika month the dark half keeps its name in the Purnimanta count unless the setting says otherwise.",
  "Durmuhurta table and Abhijit on Wednesdays are for the astrologer to confirm.",
  "Varjyam and Amrit Kalam: 4 ghatis of the Nakshatra from the common tables; Vijaya Muhurta is the 11th of the 15 day muhurtas; Godhuli is the 24 minutes from sunset.",
  "Samvatsara: South Indian (Chaitradi) name, with the North Indian name beside it. Ritu follows the lunar month.",
  "Vikram year: from Chaitra (North India) and from Kartika, the day after Diwali (Gujarat).",
  ...REGIONAL_NOTES,
];

registerCatalogEntries({ id: "panchang", label: "Panchang" }, [
  { key: "panchang.intro", label: "What a Panchang is", hasTone: false },
  { key: "panchang.tithi", label: "Tithi (lunar day)", hasTone: false },
  { key: "panchang.nakshatra", label: "Nakshatra of the day", hasTone: false },
  { key: "panchang.yoga", label: "Yoga of the day", hasTone: false },
  { key: "panchang.karana", label: "Karana (half Tithi)", hasTone: false },
  { key: "panchang.vara", label: "Vara (weekday)", hasTone: false },
  { key: "panchang.paksha", label: "Shukla and Krishna Paksha", hasTone: false },
  { key: "panchang.month", label: "Amanta and Purnimanta months", hasTone: false },
  { key: "panchang.rahu_kalam", label: "Rahu Kalam", hasTone: false },
  { key: "panchang.yamaganda", label: "Yamaganda", hasTone: false },
  { key: "panchang.gulika", label: "Gulika Kalam", hasTone: false },
  { key: "panchang.abhijit", label: "Abhijit Muhurta", hasTone: false },
  { key: "panchang.brahma", label: "Brahma Muhurta", hasTone: false },
  { key: "panchang.durmuhurta", label: "Durmuhurta", hasTone: false },
  { key: "panchang.hora", label: "Hora", hasTone: false },
  { key: "panchang.choghadiya", label: "Choghadiya", hasTone: false },
  { key: "panchang.lagna_timings", label: "Lagna timings", hasTone: false },
  { key: "panchang.panchaka", label: "Panchaka", hasTone: false },
  { key: "panchang.tarabala", label: "Tarabala", hasTone: false },
  { key: "panchang.chandrabala", label: "Chandrabala", hasTone: false },
  { key: "panchang.varjyam", label: "Varjyam (Tyajyam)", hasTone: false },
  { key: "panchang.amrit_kalam", label: "Amrit Kalam", hasTone: false },
  { key: "panchang.vijaya", label: "Vijaya Muhurta", hasTone: false },
  { key: "panchang.godhuli", label: "Godhuli Muhurta", hasTone: false },
  { key: "panchang.samvatsara", label: "Samvatsara (year name)", hasTone: false },
  { key: "panchang.ritu", label: "Ritu (season)", hasTone: false },
  { key: "panchang.disha_shool", label: "Disha Shool", hasTone: false },
  { key: "panchang.sankalpam", label: "Sankalpam details", hasTone: false },
  ...Array.from({ length: 30 }, (_, i) => ({ key: `tithi.${i + 1}`, label: `Tithi: ${tithiName(i)} (${i < 15 ? "Shukla" : "Krishna"})`, hasTone: false })),
  ...PANCHANG_YOGA_NAMES.map((n, i) => ({ key: `pyoga.${i + 1}`, label: `Panchang Yoga: ${n}`, hasTone: false })),
  ...KARANA_NAMES.map((n) => ({ key: `karana.${n.toLowerCase()}`, label: `Karana: ${n}`, hasTone: false })),
  ...CHOGHADIYA.map((c) => ({ key: `chog.${c.name.toLowerCase()}`, label: `Choghadiya: ${c.name}`, hasTone: false })),
]);

// ---- small helpers ----

const HOUR = 3_600_000;
const iso = (d: Date | null): string | null => (d ? d.toISOString() : null);

export function tithiName(index0: number): string {
  if (index0 === 14) return "Purnima";
  if (index0 === 29) return "Amavasya";
  return TITHI_NAMES[index0 % 15];
}

export function karanaName(index0: number): string {
  if (index0 === 0) return "Kimstughna";
  if (index0 >= 57) return ["Shakuni", "Chatushpada", "Naga"][index0 - 57];
  return MOVABLE_KARANAS[(index0 - 1) % 7];
}

const sunLon = (t: Date) => siderealBodyLongitude("sun", t);
const moonLon = (t: Date) => siderealBodyLongitude("moon", t);
const elongation = (t: Date) => norm360(moonLon(t) - sunLon(t));
const yogaSum = (t: Date) => norm360(moonLon(t) + sunLon(t));

/** First moment after `from` (within `limitHours`) when `q` reaches `target` (mod 360). */
function findCrossing(q: (t: Date) => number, target: number, from: Date, limitHours: number, stepHours = 1): Date | null {
  let a = from;
  for (let h = 0; h < limitHours; h += stepHours) {
    const b = new Date(a.getTime() + stepHours * HOUR);
    const g = angleDiff(q(b), target);
    if (g >= 0 && g < 90) {
      let lo = a.getTime();
      let hi = b.getTime();
      for (let i = 0; i < 24 && hi - lo > 500; i++) {
        const mid = (lo + hi) / 2;
        const gm = angleDiff(q(new Date(mid)), target);
        if (gm >= 0 && gm < 90) hi = mid;
        else lo = mid;
      }
      return new Date(hi);
    }
    a = b;
  }
  return null;
}

export interface Segment {
  /** 0-based index of the limb. */
  index: number;
  /** When it ends; null if not found within the search window. */
  end: Date | null;
}

/** The pieces of a quantity (split into `count` parts of `span` degrees) from `from` until past `to`. */
function segments(q: (t: Date) => number, span: number, count: number, from: Date, to: Date): Segment[] {
  const out: Segment[] = [];
  let t = from;
  let idx = Math.floor((q(t) * count) / 360) % count;
  for (let guard = 0; guard < 8; guard++) {
    const target = ((idx + 1) % count) * span;
    const end = findCrossing(q, target, t, 40);
    out.push({ index: idx, end });
    if (!end || end.getTime() >= to.getTime()) break;
    idx = (idx + 1) % count;
    t = new Date(end.getTime() + 1000);
  }
  return out;
}

/** UTC instant of local midnight at the start of `date` in `zone`. */
export function localMidnightUtc(date: string, zone: string): Date | null {
  const wall = wallClockMs(date, "00:00");
  if (wall === null) return null;
  let off = zoneOffsetSeconds(zone, wall);
  off = zoneOffsetSeconds(zone, wall - off * 1000);
  return new Date(wall - off * 1000);
}

function rise(body: Astronomy.Body, obs: Astronomy.Observer, direction: 1 | -1, from: Date, limitDays: number): Date | null {
  // The Sun follows the sunrise setting (round 28); the Moon always uses its visible edge.
  const r = body === Astronomy.Body.Sun ? sunRiseSet(obs, direction, from, limitDays) : Astronomy.SearchRiseSet(body, obs, direction, from, limitDays);
  return r ? r.date : null;
}

const rashiOf = (lon: number) => Math.floor(lon / 30) + 1;

interface Window {
  start: string;
  end: string;
}
function part(a: Date, b: Date, n: number, i0: number): Window {
  const len = (b.getTime() - a.getTime()) / n;
  return { start: new Date(a.getTime() + len * i0).toISOString(), end: new Date(a.getTime() + len * (i0 + 1)).toISOString() };
}

// ---- month and year ----

const chaitraStartCache = new Map<number, Date | null>();

/** New moon that starts the Chaitra of Gregorian year `y` (Sun in Meena at that new moon). */
function chaitraStart(y: number): Date | null {
  if (chaitraStartCache.has(y)) return chaitraStartCache.get(y)!;
  let t: Date = new Date(Date.UTC(y, 1, 5));
  let found: Date | null = null;
  for (let i = 0; i < 4; i++) {
    const nm = Astronomy.SearchMoonPhase(0, t, 40);
    if (!nm) break;
    if (rashiOf(sunLon(nm.date)) === 12) {
      found = nm.date;
      break;
    }
    t = new Date(nm.date.getTime() + 2 * 86_400_000);
  }
  chaitraStartCache.set(y, found);
  return found;
}

export interface LunarMonth {
  amanta: string;
  purnimanta: string;
  adhika: boolean;
  /**
   * Round 26: when the Sun enters two signs in this month, the month between
   * them is skipped (Kshaya). Its name is given here; the festival calendar
   * moves its festivals to the month that follows. Null in every other month.
   */
  kshaya: string | null;
}

/**
 * Amanta month (new moon to new moon), named by the Sun's sign at the new
 * moon it starts with. Purnimanta: the dark half takes the next month's name,
 * except in an Adhika month when JYOTISH_RULE_PURNIMANTA_ADHIKA is "keep".
 */
export function lunarMonth(at: Date, krishna: boolean, rules: JyotishRules = jyotishRules()): LunarMonth | null {
  const prev = Astronomy.SearchMoonPhase(0, at, -32);
  const next = Astronomy.SearchMoonPhase(0, at, 32);
  if (!prev || !next) return null;
  const r1 = rashiOf(sunLon(prev.date));
  const r2 = rashiOf(sunLon(next.date));
  const m = r1 % 12;
  const adhika = r1 === r2;
  const shift = krishna && !(adhika && rules.purnimantaAdhika === "keep");
  const kshaya = (r2 - r1 + 12) % 12 === 2 ? LUNAR_MONTHS[(m + 1) % 12] : null;
  return { amanta: LUNAR_MONTHS[m], purnimanta: LUNAR_MONTHS[shift ? (m + 1) % 12 : m], adhika, kshaya };
}

function samvat(at: Date): { shaka: number; vikram: number } {
  const y = at.getUTCFullYear();
  const start = chaitraStart(y);
  const after = start ? at.getTime() >= start.getTime() : at.getUTCMonth() >= 3;
  return after ? { shaka: y - 78, vikram: y + 57 } : { shaka: y - 79, vikram: y + 56 };
}

// ---- the day ----

export interface PanchangPlace {
  latitude: number;
  longitude: number;
  timeZone: string;
}

export interface LimbOut {
  number: number;
  name: string;
  /** ISO time it ends, or null if it runs past the search window. */
  end: string | null;
}

export interface DailyPanchang {
  date: string;
  place: PanchangPlace;
  weekday: { index: number; name: string; english: string; lord: GrahaId };
  sunrise: string;
  sunset: string | null;
  nextSunrise: string | null;
  moonrise: string | null;
  moonset: string | null;
  tithi: Array<LimbOut & { paksha: "shukla" | "krishna" }>;
  nakshatra: Array<LimbOut & { lord: GrahaId }>;
  yoga: LimbOut[];
  karana: LimbOut[];
  moonRashi: Array<{ rashi: number; end: string | null }>;
  sunRashi: number;
  month: LunarMonth | null;
  /**
   * Vikram year counted from Chaitra (North India); round 28 adds
   * `vikramKartikadi`, counted from the day after Diwali (Gujarat).
   */
  samvat: { shaka: number; vikram: number; vikramKartikadi?: number };
  ayana: "uttarayana" | "dakshinayana";
  /** Only in the full version (not in the month view). */
  timings?: {
    rahuKalam: Window;
    yamaganda: Window;
    gulikaKalam: Window;
    abhijit: Window;
    brahmaMuhurta: Window | null;
    durmuhurta: Window[];
  };
  hora?: Array<Window & { lord: GrahaId; isDay: boolean }>;
  choghadiya?: Array<Window & { name: string; quality: string; isDay: boolean }>;
  lagna?: Array<{ rashi: number; start: string; end: string }>;
  panchaka?: Array<{ start: string; end: string | null }>;
  /** Round 21: only in the full version. */
  extras?: PanchangExtras;
  /** Round 28, full version only: the Tamil, Malayalam, Bengali and Odia solar dates. */
  regional?: SolarDate[];
  notes: string[];
}

export interface PanchangExtras {
  varjyam: Array<Window & { nakshatra: number }>;
  amritKalam: Array<Window & { nakshatra: number }>;
  vijaya: Window | null;
  godhuli: Window | null;
  samvatsara: { south: string; north: string };
  ritu: (typeof RITUS)[number] | null;
  dishaShool: (typeof DISHA_SHOOL)[number];
  /** The parts a priest reads out in a Sankalpam, at sunrise. */
  sankalpam: {
    samvatsara: string;
    ayana: "uttarayana" | "dakshinayana";
    ritu: string | null;
    masa: string | null;
    paksha: "shukla" | "krishna";
    tithi: string;
    vara: string;
    nakshatra: string;
    yoga: string;
    karana: string | null;
  };
}

export type PanchangResult = { ok: true; panchang: DailyPanchang } | { ok: false; error: "bad_date" | "no_sunrise" };

const cache = new Map<string, DailyPanchang>();
const CACHE_MAX = 800;

export function dailyPanchang(date: string, place: PanchangPlace, opts: { full: boolean } = { full: true }): PanchangResult {
  const key = `${date}|${place.latitude}|${place.longitude}|${place.timeZone}|${opts.full ? 1 : 0}`;
  const hit = cache.get(key);
  if (hit) return { ok: true, panchang: hit };

  const midnight = localMidnightUtc(date, place.timeZone);
  if (!midnight) return { ok: false, error: "bad_date" };
  const obs = new Astronomy.Observer(place.latitude, place.longitude, 0);
  const sunrise = rise(Astronomy.Body.Sun, obs, 1, midnight, 1);
  if (!sunrise) return { ok: false, error: "no_sunrise" };
  const sunset = rise(Astronomy.Body.Sun, obs, -1, sunrise, 1);
  const nextSunrise = rise(Astronomy.Body.Sun, obs, 1, new Date(sunrise.getTime() + 60_000), 1.5);
  const nextMidnight = new Date(midnight.getTime() + 24 * HOUR);
  const inDay = (d: Date | null) => (d && d.getTime() < nextMidnight.getTime() ? d : null);
  const moonrise = inDay(rise(Astronomy.Body.Moon, obs, 1, midnight, 1));
  const moonset = inDay(rise(Astronomy.Body.Moon, obs, -1, midnight, 1));
  const dayEnd = nextSunrise ?? new Date(sunrise.getTime() + 24 * HOUR);

  const wd = new Date(`${date}T12:00:00Z`).getUTCDay();
  const tithiSegs = segments(elongation, 12, 30, sunrise, dayEnd);
  const krishna = tithiSegs[0].index >= 15;
  const sunAtRise = sunLon(sunrise);
  const sunRashi = rashiOf(sunAtRise);

  const p: DailyPanchang = {
    date,
    place,
    weekday: { index: wd, ...VARAS[wd] },
    sunrise: sunrise.toISOString(),
    sunset: iso(sunset),
    nextSunrise: iso(nextSunrise),
    moonrise: iso(moonrise),
    moonset: iso(moonset),
    tithi: tithiSegs.map((s) => ({ number: s.index + 1, name: tithiName(s.index), paksha: s.index < 15 ? "shukla" : "krishna", end: iso(s.end) })),
    nakshatra: segments(moonLon, 360 / 27, 27, sunrise, dayEnd).map((s) => ({
      number: s.index + 1,
      name: NAKSHATRAS[s.index].name,
      lord: NAKSHATRAS[s.index].lord,
      end: iso(s.end),
    })),
    yoga: segments(yogaSum, 360 / 27, 27, sunrise, dayEnd).map((s) => ({ number: s.index + 1, name: PANCHANG_YOGA_NAMES[s.index], end: iso(s.end) })),
    karana: [],
    moonRashi: segments(moonLon, 30, 12, sunrise, dayEnd).map((s) => ({ rashi: s.index + 1, end: iso(s.end) })),
    sunRashi,
    month: lunarMonth(sunrise, krishna),
    samvat: samvat(sunrise),
    ayana: [10, 11, 12, 1, 2, 3].includes(sunRashi) ? "uttarayana" : "dakshinayana",
    notes: PANCHANG_NOTES,
  };

  if (opts.full) {
    p.karana = segments(elongation, 6, 60, sunrise, dayEnd).map((s) => ({ number: s.index + 1, name: karanaName(s.index), end: iso(s.end) }));
    if (sunset && nextSunrise) {
      const prevSunset = rise(Astronomy.Body.Sun, obs, -1, sunrise, -1.5);
      const durm: Window[] = DURMUHURTA_DAY[wd].map((n) => part(sunrise, sunset, 15, n - 1));
      if (wd === 2) durm.push(part(sunset, nextSunrise, 15, 6));
      p.timings = {
        rahuKalam: part(sunrise, sunset, 8, RAHU_KALAM_PART[wd] - 1),
        yamaganda: part(sunrise, sunset, 8, YAMAGANDA_PART[wd] - 1),
        gulikaKalam: part(sunrise, sunset, 8, GULIKA_PART[wd] - 1),
        abhijit: part(sunrise, sunset, 15, 7),
        brahmaMuhurta: prevSunset ? part(prevSunset, sunrise, 15, 13) : null,
        durmuhurta: durm,
      };
      p.hora = horas(sunrise, sunset, nextSunrise, wd);
      p.choghadiya = choghadiyas(sunrise, sunset, nextSunrise, wd);
    }
    p.lagna = lagnaTimings(sunrise, dayEnd, place.latitude, place.longitude);
    // Panchaka: the Moon in Kumbha or Meena (from Dhanishta's third pada to the end of Revati).
    const panchaka: Array<{ start: string; end: string | null }> = [];
    p.moonRashi.forEach((m, i) => {
      if (m.rashi !== 11 && m.rashi !== 12) return;
      const start = i === 0 ? p.sunrise : (p.moonRashi[i - 1].end ?? p.sunrise);
      const last = panchaka[panchaka.length - 1];
      if (last && last.end === start) last.end = m.end;
      else panchaka.push({ start, end: m.end });
    });
    p.panchaka = panchaka;
    p.extras = panchangExtras(p, sunrise, sunset, dayEnd, wd);
    p.regional = regionalDates(date, place);
  }

  // Kartikadi Vikram year: the Chaitradi year, less one before Kartika (Amanta months 0..6).
  if (p.month) {
    const mi = LUNAR_MONTHS.indexOf(p.month.amanta as (typeof LUNAR_MONTHS)[number]);
    if (mi >= 0) p.samvat.vikramKartikadi = mi >= 7 ? p.samvat.vikram : p.samvat.vikram - 1;
  }
  if (cache.size >= CACHE_MAX) cache.delete(cache.keys().next().value as string);
  cache.set(key, p);
  return { ok: true, panchang: p };
}

/** Start of the Nakshatra that is running at `at` (searched up to 30 hours back). */
function nakshatraStart(index0: number, at: Date): Date | null {
  return findCrossing(moonLon, index0 * (360 / 27), new Date(at.getTime() - 30 * HOUR), 31);
}

/** A window that starts `fromGhati` ghatis into a Nakshatra and lasts 4 ghatis of it. */
function ghatiWindow(start: Date, end: Date, fromGhati: number): Window {
  const len = end.getTime() - start.getTime();
  return { start: new Date(start.getTime() + (len * fromGhati) / 60).toISOString(), end: new Date(start.getTime() + (len * (fromGhati + 4)) / 60).toISOString() };
}

function panchangExtras(p: DailyPanchang, sunrise: Date, sunset: Date | null, dayEnd: Date, wd: number): PanchangExtras {
  const varjyam: PanchangExtras["varjyam"] = [];
  const amritKalam: PanchangExtras["amritKalam"] = [];
  const overlaps = (w: Window) => Date.parse(w.end) > sunrise.getTime() && Date.parse(w.start) < dayEnd.getTime();
  let start = nakshatraStart(p.nakshatra[0].number - 1, sunrise);
  for (const n of p.nakshatra) {
    const end = n.end ? new Date(n.end) : null;
    if (start && end) {
      const v = ghatiWindow(start, end, VARJYAM_GHATI[n.number - 1]);
      const a = ghatiWindow(start, end, AMRIT_GHATI[n.number - 1]);
      if (overlaps(v)) varjyam.push({ ...v, nakshatra: n.number });
      if (overlaps(a)) amritKalam.push({ ...a, nakshatra: n.number });
    }
    start = end;
  }
  const masaIndex = p.month ? LUNAR_MONTHS.indexOf(p.month.amanta as (typeof LUNAR_MONTHS)[number]) : -1;
  const ritu = masaIndex >= 0 ? RITUS[Math.floor(masaIndex / 2)] : null;
  const year = samvatsara(p.samvat.shaka);
  const godhuli = sunset ? { start: sunset.toISOString(), end: new Date(sunset.getTime() + 24 * 60_000).toISOString() } : null;
  return {
    varjyam,
    amritKalam,
    vijaya: sunset ? part(sunrise, sunset, 15, 10) : null,
    godhuli,
    samvatsara: year,
    ritu,
    dishaShool: DISHA_SHOOL[wd],
    sankalpam: {
      samvatsara: year.south,
      ayana: p.ayana,
      ritu,
      masa: p.month ? `${p.month.adhika ? "Adhika " : ""}${p.month.amanta}` : null,
      paksha: p.tithi[0].paksha,
      tithi: p.tithi[0].name,
      vara: p.weekday.name,
      nakshatra: p.nakshatra[0].name,
      yoga: p.yoga[0].name,
      karana: p.karana[0]?.name ?? null,
    },
  };
}

export function horas(sunrise: Date, sunset: Date, nextSunrise: Date, weekday: number): Array<Window & { lord: GrahaId; isDay: boolean }> {
  const start = HORA_ORDER.indexOf(VARAS[weekday].lord);
  const out: Array<Window & { lord: GrahaId; isDay: boolean }> = [];
  for (let i = 0; i < 24; i++) {
    const isDay = i < 12;
    const w = isDay ? part(sunrise, sunset, 12, i) : part(sunset, nextSunrise, 12, i - 12);
    out.push({ ...w, lord: HORA_ORDER[(start + i) % 7], isDay });
  }
  return out;
}

/** Day starts at (weekday × 3) mod 7 and steps +1; night starts 5 on and steps −2 (that is, +5). */
export function choghadiyaOrder(weekday: number): { day: number[]; night: number[] } {
  const d0 = (weekday * 3) % 7;
  const n0 = (d0 + 5) % 7;
  return {
    day: Array.from({ length: 8 }, (_, i) => (d0 + i) % 7),
    night: Array.from({ length: 8 }, (_, i) => (n0 + 5 * i) % 7),
  };
}

function choghadiyas(sunrise: Date, sunset: Date, nextSunrise: Date, weekday: number): Array<Window & { name: string; quality: string; isDay: boolean }> {
  const order = choghadiyaOrder(weekday);
  const out: Array<Window & { name: string; quality: string; isDay: boolean }> = [];
  order.day.forEach((c, i) => out.push({ ...part(sunrise, sunset, 8, i), name: CHOGHADIYA[c].name, quality: CHOGHADIYA[c].quality, isDay: true }));
  order.night.forEach((c, i) => out.push({ ...part(sunset, nextSunrise, 8, i), name: CHOGHADIYA[c].name, quality: CHOGHADIYA[c].quality, isDay: false }));
  return out;
}

/** When each Rashi rises, from sunrise to the next sunrise (5-minute scan, then halving to about a second). */
function lagnaTimings(from: Date, to: Date, lat: number, lon: number): Array<{ rashi: number; start: string; end: string }> {
  const STEP = 5 * 60_000;
  const signAt = (ms: number) => rashiOf(siderealAscendant(new Date(ms), lat, lon));
  const out: Array<{ rashi: number; start: string; end: string }> = [];
  let segStart = from.getTime();
  let cur = signAt(segStart);
  for (let t = segStart; t < to.getTime(); ) {
    const n = Math.min(t + STEP, to.getTime());
    const s = signAt(n);
    if (s !== cur) {
      let lo = t;
      let hi = n;
      while (hi - lo > 1000) {
        const mid = (lo + hi) / 2;
        if (signAt(mid) === cur) lo = mid;
        else hi = mid;
      }
      out.push({ rashi: cur, start: new Date(segStart).toISOString(), end: new Date(hi).toISOString() });
      segStart = hi;
      cur = s;
    }
    t = n;
  }
  out.push({ rashi: cur, start: new Date(segStart).toISOString(), end: to.toISOString() });
  return out;
}

// ---- personal strength of the day (needs the person's Moon) ----

export const TARA_NAMES = ["Janma", "Sampat", "Vipat", "Kshema", "Pratyari", "Sadhana", "Naidhana", "Mitra", "Parama Mitra"] as const;
const TARA_QUALITY = ["mixed", "good", "bad", "good", "bad", "good", "bad", "good", "good"] as const;
const CHANDRA_GOOD = new Set([1, 3, 6, 7, 10, 11]);

export interface PersonalDay {
  tarabala: Array<{ nakshatra: number; tara: number; name: string; quality: string; end: string | null }>;
  chandrabala: Array<{ rashi: number; houseFromMoon: number; quality: "good" | "bad"; end: string | null }>;
}

/** Tara counts from the birth Nakshatra (1–27); Chandrabala is the house of the day's Moon from the birth Moon's Rashi. */
export function personalDay(p: DailyPanchang, birthNakshatra: number, birthRashi: number): PersonalDay {
  return {
    tarabala: p.nakshatra.map((n) => {
      const tara = ((n.number - birthNakshatra + 27) % 27) % 9;
      return { nakshatra: n.number, tara: tara + 1, name: TARA_NAMES[tara], quality: TARA_QUALITY[tara], end: n.end };
    }),
    chandrabala: p.moonRashi.map((m) => {
      const house = ((m.rashi - birthRashi + 12) % 12) + 1;
      return { rashi: m.rashi, houseFromMoon: house, quality: CHANDRA_GOOD.has(house) ? "good" : "bad", end: m.end };
    }),
  };
}

// ---- a month at a glance ----

export interface MonthDay {
  date: string;
  sunrise: string;
  sunset: string | null;
  tithi: DailyPanchang["tithi"];
  nakshatra: DailyPanchang["nakshatra"];
  yoga: DailyPanchang["yoga"];
  month: LunarMonth | null;
}

export function monthlyPanchang(year: number, month: number, place: PanchangPlace): MonthDay[] {
  const days = new Date(Date.UTC(year, month, 0)).getUTCDate();
  const out: MonthDay[] = [];
  for (let d = 1; d <= days; d++) {
    const date = `${year}-${String(month).padStart(2, "0")}-${String(d).padStart(2, "0")}`;
    const r = dailyPanchang(date, place, { full: false });
    if (!r.ok) continue;
    const p = r.panchang;
    out.push({ date, sunrise: p.sunrise, sunset: p.sunset, tithi: p.tithi, nakshatra: p.nakshatra, yoga: p.yoga, month: p.month });
  }
  return out;
}
