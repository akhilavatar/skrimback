// -----------------------------------------------------------------------------
// Jyotish Mitra round 7 — the year's Hindu calendar for one place.
//
//   - festivals (Ugadi to Holi) and monthly vrats (Ekadashi with its name,
//     Pradosh, Sankashti and Vinayaka Chaturthi, Masik Shivaratri, Purnima,
//     Amavasya), each found by its Tithi at the time the rule asks for
//     (sunrise, midday, afternoon, Pradosh, midnight or moonrise)
//   - Pitru Paksha with each day's Shraddha Tithi (afternoon rule)
//   - the twelve Sankrantis (Sun entering a sidereal sign)
//   - eclipses, and whether each can be seen from the place
//   - planets changing sign, turning retrograde or direct, and combust (Asta)
//     periods
//   - a person's Tithi birthday for a year
//
// Months are Amanta (new moon to new moon). A Tithi that never touches the
// rule's moment in a month (kshaya) is given to the day on which it began.
// The rules are common North and South Indian practice; regional
// differences are for the astrologer to confirm (see CALENDAR_NOTES).
// -----------------------------------------------------------------------------
import * as Astronomy from "astronomy-engine";
import { angleDiff, norm360, rahuTropicalMeanEquinox, siderealBodyLongitude, skyMoment, sunRiseSet, type GrahaId, type NodeType } from "./astro.js";
import { COMBUST_DEG, RASHIS } from "./chartService.js";
import { LUNAR_MONTHS, localMidnightUtc, tithiName, type PanchangPlace } from "./panchang.js";
import { registerCatalogEntries } from "./textCatalog.js";
import { jyotishRules } from "./ruleSettings.js";
import { regionalMonthStart, type SolarRegion } from "./regionalCalendar.js";

export type RuleMoment = "sunrise" | "madhyahna" | "aparahna" | "pradosh" | "nishita" | "moonrise";

interface FestivalRule {
  id: string;
  name: string;
  /** Amanta month, 0 = Chaitra. */
  month: number;
  /** Tithi 1–30 (16–30 Krishna). */
  tithi: number;
  at: RuleMoment;
}

export const FESTIVAL_RULES: FestivalRule[] = [
  { id: "ugadi", name: "Ugadi / Gudi Padwa (Chaitra Navratri begins)", month: 0, tithi: 1, at: "sunrise" },
  { id: "rama_navami", name: "Rama Navami", month: 0, tithi: 9, at: "madhyahna" },
  { id: "hanuman_jayanti", name: "Hanuman Jayanti (North India)", month: 0, tithi: 15, at: "sunrise" },
  { id: "akshaya_tritiya", name: "Akshaya Tritiya", month: 1, tithi: 3, at: "sunrise" },
  { id: "buddha_purnima", name: "Buddha Purnima", month: 1, tithi: 15, at: "sunrise" },
  { id: "rath_yatra", name: "Jagannath Rath Yatra", month: 3, tithi: 2, at: "sunrise" },
  { id: "guru_purnima", name: "Guru Purnima", month: 3, tithi: 15, at: "sunrise" },
  { id: "nag_panchami", name: "Nag Panchami", month: 4, tithi: 5, at: "sunrise" },
  { id: "raksha_bandhan", name: "Raksha Bandhan", month: 4, tithi: 15, at: "aparahna" },
  { id: "janmashtami", name: "Krishna Janmashtami", month: 4, tithi: 23, at: "nishita" },
  { id: "ganesh_chaturthi", name: "Ganesh Chaturthi", month: 5, tithi: 4, at: "madhyahna" },
  { id: "anant_chaturdashi", name: "Anant Chaturdashi", month: 5, tithi: 14, at: "sunrise" },
  { id: "sharad_navratri", name: "Sharad Navratri begins", month: 6, tithi: 1, at: "sunrise" },
  { id: "durga_ashtami", name: "Durga Ashtami", month: 6, tithi: 8, at: "sunrise" },
  { id: "saraswati_puja_south", name: "Saraswati Puja and Ayudha Puja (South India)", month: 6, tithi: 9, at: "sunrise" },
  { id: "dussehra", name: "Dussehra (Vijayadashami)", month: 6, tithi: 10, at: "aparahna" },
  { id: "sharad_purnima", name: "Sharad Purnima", month: 6, tithi: 15, at: "pradosh" },
  { id: "karwa_chauth", name: "Karwa Chauth", month: 6, tithi: 19, at: "moonrise" },
  { id: "dhanteras", name: "Dhanteras", month: 6, tithi: 28, at: "pradosh" },
  { id: "naraka_chaturdashi", name: "Naraka Chaturdashi", month: 6, tithi: 29, at: "sunrise" },
  { id: "diwali", name: "Diwali (Lakshmi Puja)", month: 6, tithi: 30, at: "pradosh" },
  { id: "govardhan", name: "Govardhan Puja", month: 7, tithi: 1, at: "sunrise" },
  { id: "bhai_dooj", name: "Bhai Dooj", month: 7, tithi: 2, at: "aparahna" },
  { id: "chhath", name: "Chhath Puja (evening offering)", month: 7, tithi: 6, at: "sunrise" },
  { id: "kartik_purnima", name: "Kartik Purnima", month: 7, tithi: 15, at: "sunrise" },
  { id: "vasant_panchami", name: "Vasant Panchami", month: 10, tithi: 5, at: "sunrise" },
  { id: "maha_shivaratri", name: "Maha Shivaratri", month: 10, tithi: 29, at: "nishita" },
  { id: "holika_dahan", name: "Holika Dahan", month: 11, tithi: 15, at: "pradosh" },
];

/** Round 28: festivals set by regional solar months, or by a weekday. */
export const REGIONAL_FESTIVALS = [
  { id: "puthandu", name: "Puthandu (Tamil New Year)" },
  { id: "vishu", name: "Vishu (Kerala)" },
  { id: "pohela_boishakh", name: "Pohela Boishakh (Bengali New Year)" },
  { id: "pana_sankranti", name: "Pana Sankranti (Odia New Year)" },
  { id: "pongal", name: "Thai Pongal" },
  { id: "malayalam_new_year", name: "Malayalam New Year (Chingam 1)" },
  { id: "karthikai_deepam", name: "Karthikai Deepam" },
  { id: "vaikunta_ekadashi", name: "Vaikunta Ekadashi" },
  { id: "varalakshmi_vratam", name: "Varalakshmi Vratam" },
] as const;

/** Ekadashi names by Amanta month: [Shukla, Krishna]. */
export const EKADASHI_NAMES: Array<[string, string]> = [
  ["Kamada", "Varuthini"], ["Mohini", "Apara"], ["Nirjala", "Yogini"], ["Devshayani", "Kamika"],
  ["Shravana Putrada", "Aja"], ["Parsva", "Indira"], ["Papankusha", "Rama"], ["Devutthana", "Utpanna"],
  ["Mokshada", "Saphala"], ["Pausha Putrada", "Shattila"], ["Jaya", "Vijaya"], ["Amalaki", "Papmochani"],
];
const ADHIKA_EKADASHI: [string, string] = ["Padmini", "Parama"];

export const CALENDAR_NOTES = [
  "Months are Amanta (new moon to new moon). In Purnimanta regions the Krishna half carries the next month's name.",
  "When a lunar month is skipped (Kshaya, very rare), its festivals are kept on the same Tithi in the month that follows.",
  "Ekadashi follows the Smarta rule (Ekadashi at sunrise). Vaishnava dates can be a day later.",
  "Raksha Bandhan moves to the next day when the afternoon is in Bhadra and Purnima holds at the next sunrise; check the Bhadra end time before tying a rakhi.",
  "Combustion distances: Mars 17°, Mercury 14° (12° retrograde), Jupiter 11°, Venus 10° (8° retrograde), Saturn 15°.",
  "Regional solar new years and South Indian festivals (Puthandu, Vishu, Pohela Boishakh, Pana Sankranti, Pongal, Karthikai Deepam, Vaikunta Ekadashi) follow each region's solar month rule; the astrologer should confirm local custom.",
  "Saraswati Puja (South) is on Ashvina Shukla Navami at sunrise; some places tie it to the Moola Nakshatra instead.",
];

registerCatalogEntries({ id: "calendar", label: "Festival and vrat calendar" }, [
  ...FESTIVAL_RULES.map((f) => ({ key: `festival.${f.id}`, label: `Festival: ${f.name}`, hasTone: false })),
  { key: "festival.holi", label: "Festival: Holi", hasTone: false },
  { key: "festival.makar_sankranti", label: "Festival: Makar Sankranti", hasTone: false },
  ...REGIONAL_FESTIVALS.map((f) => ({ key: `festival.${f.id}`, label: `Festival: ${f.name}`, hasTone: false })),
  { key: "vrat.ekadashi", label: "Vrat: Ekadashi", hasTone: false },
  { key: "vrat.pradosh", label: "Vrat: Pradosh", hasTone: false },
  { key: "vrat.sankashti", label: "Vrat: Sankashti Chaturthi", hasTone: false },
  { key: "vrat.vinayaka", label: "Vrat: Vinayaka Chaturthi", hasTone: false },
  { key: "vrat.masik_shivaratri", label: "Vrat: Masik Shivaratri", hasTone: false },
  { key: "vrat.purnima", label: "Vrat: Purnima", hasTone: false },
  { key: "vrat.amavasya", label: "Vrat: Amavasya", hasTone: false },
  { key: "calendar.pitru_paksha", label: "Pitru Paksha and Shraddha", hasTone: false },
  { key: "calendar.sankranti", label: "Sankranti", hasTone: false },
  { key: "calendar.eclipse", label: "Eclipses (Grahan) and Sutak", hasTone: false },
  { key: "calendar.transit", label: "A planet changing sign", hasTone: false },
  { key: "calendar.retrograde", label: "Retrograde (Vakri) and direct", hasTone: false },
  { key: "calendar.asta", label: "Combust (Asta) planets", hasTone: false },
  { key: "calendar.tithi_birthday", label: "Tithi birthday", hasTone: false },
]);

// ---- the days of a year ----

const DAY = 86_400_000;
const sunLon = (t: Date) => siderealBodyLongitude("sun", t);
const moonLon = (t: Date) => siderealBodyLongitude("moon", t);
/** 0-based Tithi index (0–29) at a moment. */
export const tithiAt = (t: Date) => Math.floor(norm360(moonLon(t) - sunLon(t)) / 12);
const rashiOf = (lon: number) => Math.floor(lon / 30) + 1;

interface NewMoon {
  at: Date;
  month: number;
  adhika: boolean;
  /** Round 26: a Kshaya (skipped) month just before this one; its festivals fall in this month. */
  alsoMonth: number | null;
}

function newMoonsAround(year: number): NewMoon[] {
  const raw: Date[] = [];
  let t = new Date(Date.UTC(year - 1, 10, 15));
  const stop = Date.UTC(year + 1, 1, 15);
  while (t.getTime() < stop) {
    const nm = Astronomy.SearchMoonPhase(0, t, 40);
    if (!nm) break;
    raw.push(nm.date);
    t = new Date(nm.date.getTime() + 2 * DAY);
  }
  return raw.map((at, i) => {
    const r = rashiOf(sunLon(at));
    const next = raw[i + 1];
    const prev = raw[i - 1];
    const prevSign = prev ? rashiOf(sunLon(prev)) : null;
    const skipped = prevSign !== null && (r - prevSign + 12) % 12 === 2 ? prevSign % 12 + 1 : null;
    return { at, month: r % 12, adhika: next ? rashiOf(sunLon(next)) === r : false, alsoMonth: skipped === null ? null : skipped % 12 };
  });
}

interface CalDay {
  date: string;
  weekday: number;
  sunrise: Date;
  sunset: Date;
  nextSunrise: Date;
  moonrise: Date | null;
  month: number;
  adhika: boolean;
  /** Round 26: the Kshaya month whose festivals also fall in this month, if any. */
  alsoMonth: number | null;
  /** Tithi index at each rule moment (null when that moment doesn't exist, e.g. no moonrise). */
  at: Record<RuleMoment, number | null>;
  /** Is the afternoon (aparahna) inside Vishti Karana (Bhadra)? */
  bhadraAtAparahna: boolean;
}

/** Vishti (Bhadra) is the 7th movable Karana: half-Tithi indexes 8, 15, 22 … 57 − 1. */
export function isVishti(halfTithiIndex: number): boolean {
  return halfTithiIndex >= 1 && halfTithiIndex <= 56 && (halfTithiIndex - 1) % 7 === 6;
}

function moments(d: { sunrise: Date; sunset: Date; nextSunrise: Date; moonrise: Date | null }): Record<RuleMoment, Date | null> {
  const day = d.sunset.getTime() - d.sunrise.getTime();
  const night = d.nextSunrise.getTime() - d.sunset.getTime();
  return {
    sunrise: d.sunrise,
    madhyahna: new Date(d.sunrise.getTime() + day / 2),
    // The 4th of five parts of the daytime, at its middle.
    aparahna: new Date(d.sunrise.getTime() + day * 0.7),
    // Pradosh: about the first hour after sunset.
    pradosh: new Date(d.sunset.getTime() + 60 * 60_000),
    nishita: new Date(d.sunset.getTime() + night / 2),
    moonrise: d.moonrise,
  };
}

const daysCache = new Map<string, CalDay[]>();

/** Every day of `year` (plus one day each side) with sunrise, sunset, moonrise, month and the Tithi at each rule moment. */
function yearDays(year: number, place: PanchangPlace): CalDay[] {
  const key = `${year}|${place.latitude}|${place.longitude}|${place.timeZone}`;
  const hit = daysCache.get(key);
  if (hit) return hit;
  const out = computeYearDays(year, place);
  if (daysCache.size >= 20) daysCache.delete(daysCache.keys().next().value as string);
  daysCache.set(key, out);
  return out;
}

function computeYearDays(year: number, place: PanchangPlace): CalDay[] {
  const obs = new Astronomy.Observer(place.latitude, place.longitude, 0);
  const nms = newMoonsAround(year);
  const riseAfter = (body: Astronomy.Body, dir: 1 | -1, from: Date, limit = 1.2) =>
    (body === Astronomy.Body.Sun ? sunRiseSet(obs, dir, from, limit) : Astronomy.SearchRiseSet(body, obs, dir, from, limit))?.date ?? null;
  // Sunrises from 31 Dec of the year before to 2 Jan of the year after.
  const dates: string[] = [];
  for (let t = Date.UTC(year - 1, 11, 31); t <= Date.UTC(year + 1, 0, 2); t += DAY) dates.push(new Date(t).toISOString().slice(0, 10));
  const rises = dates.map((d) => {
    const m = localMidnightUtc(d, place.timeZone);
    return m ? riseAfter(Astronomy.Body.Sun, 1, m) : null;
  });
  const out: CalDay[] = [];
  for (let i = 0; i < dates.length - 1; i++) {
    const sunrise = rises[i];
    const nextSunrise = rises[i + 1];
    if (!sunrise || !nextSunrise) continue;
    const sunset = riseAfter(Astronomy.Body.Sun, -1, sunrise);
    if (!sunset) continue;
    const moonrise = riseAfter(Astronomy.Body.Moon, 1, sunset, 1);
    const nm = [...nms].reverse().find((n) => n.at.getTime() <= sunrise.getTime());
    const ms = moments({ sunrise, sunset, nextSunrise, moonrise });
    const at = {} as Record<RuleMoment, number | null>;
    for (const k of Object.keys(ms) as RuleMoment[]) at[k] = ms[k] ? tithiAt(ms[k]!) : null;
    const apa = ms.aparahna!;
    const bhadraAtAparahna = isVishti(Math.floor(norm360(moonLon(apa) - sunLon(apa)) / 6));
    out.push({
      date: dates[i],
      weekday: new Date(`${dates[i]}T12:00:00Z`).getUTCDay(),
      sunrise,
      sunset,
      nextSunrise,
      moonrise,
      month: nm ? nm.month : 0,
      adhika: nm ? nm.adhika : false,
      alsoMonth: nm ? nm.alsoMonth : null,
      at,
      bhadraAtAparahna,
    });
  }
  return out;
}

/**
 * Days on which Tithi `tithi` (1–30) holds at `at`. A Tithi that holds at
 * the moment on two days running counts once (the first day). A Tithi that
 * misses the moment entirely (it begins and ends between two of them) goes
 * to the day on which it began.
 */
export function findTithiDays(days: Array<Pick<CalDay, "at">>, tithi: number, at: RuleMoment): number[] {
  const want = tithi - 1;
  const before = (want + 29) % 30;
  const after = (want + 1) % 30;
  const out: number[] = [];
  for (let i = 0; i < days.length; i++) {
    const v = days[i].at[at];
    if (v === null) continue;
    const prev = i > 0 ? days[i - 1].at[at] : null;
    if (v === want && prev !== want) out.push(i);
    else if (v === before && i + 1 < days.length && days[i + 1].at[at] === after) out.push(i);
  }
  return out;
}

export interface CalendarEvent {
  id: string;
  kind: "festival" | "vrat" | "sankranti";
  name: string;
  date: string;
  /** The Amanta month the day falls in. */
  month: string;
  /** Text key for the explanation. */
  key: string;
}

export interface YearCalendar {
  year: number;
  place: PanchangPlace;
  events: CalendarEvent[];
  pitruPaksha: Array<{ date: string; tithi: string }>;
  eclipses: Array<{ kind: "lunar" | "solar"; type: string; peak: string; start: string | null; end: string | null; visibleHere: boolean; obscuration: number | null }>;
  transits: Array<{ graha: GrahaId; date: string; at: string; from: number; to: number }>;
  stations: Array<{ graha: GrahaId; date: string; at: string; turns: "retrograde" | "direct" }>;
  asta: Array<{ graha: GrahaId; start: string; end: string | null }>;
  notes: string[];
}

function localDate(t: Date, zone: string): string {
  return new Intl.DateTimeFormat("en-CA", { timeZone: zone, year: "numeric", month: "2-digit", day: "2-digit" }).format(t);
}

const yearCache = new Map<string, YearCalendar>();

export function yearCalendar(year: number, place: PanchangPlace, nodeType: NodeType = "mean"): YearCalendar {
  const ck = `${year}|${place.latitude}|${place.longitude}|${place.timeZone}|${nodeType}`;
  const hit = yearCache.get(ck);
  if (hit) return hit;

  const days = yearDays(year, place);
  const inYear = (i: number) => days[i].date.startsWith(`${year}-`);
  const events: CalendarEvent[] = [];
  const push = (e: Omit<CalendarEvent, "month">, i: number) => {
    if (!inYear(i)) return;
    events.push({ ...e, month: `${days[i].adhika ? "Adhika " : ""}${LUNAR_MONTHS[days[i].month]}` });
  };

  for (const f of FESTIVAL_RULES) {
    for (let i of findTithiDays(days, f.tithi, f.at)) {
      if ((days[i].month !== f.month && days[i].alsoMonth !== f.month) || days[i].adhika) continue;
      // Raksha Bandhan avoids Bhadra: if the afternoon falls in Bhadra and Purnima
      // still holds at the next sunrise, the rakhi is tied that day.
      if (f.id === "raksha_bandhan" && days[i].bhadraAtAparahna && days[i + 1]?.at.sunrise === 14) i += 1;
      // Naga Panchami (round 28 setting): a day earlier when Panchami begins in the first 1.2
      // day-hours of the day before and ends in the first tenth of its own day.
      if (f.id === "nag_panchami" && i > 0 && jyotishRules().nagaPanchami === "advance") {
        const prev = days[i - 1];
        const dayHour = (prev.sunset.getTime() - prev.sunrise.getTime()) / 12;
        const startsEarly = tithiAt(prev.sunrise) === 3 && tithiAt(new Date(prev.sunrise.getTime() + 1.2 * dayHour)) === 4;
        const tenth = (days[i].nextSunrise.getTime() - days[i].sunrise.getTime()) / 10;
        const endsEarly = tithiAt(new Date(days[i].sunrise.getTime() + tenth)) !== 4;
        if (startsEarly && endsEarly) i -= 1;
      }
      push({ id: f.id, kind: "festival", name: f.name, date: days[i].date, key: `festival.${f.id}` }, i);
      if (f.id === "holika_dahan" && days[i + 1]) push({ id: "holi", kind: "festival", name: "Holi", date: days[i + 1].date, key: "festival.holi" }, i + 1);
    }
  }

  const vrat = (id: string, name: (i: number) => string, tithi: number, at: RuleMoment, key: string) => {
    for (const i of findTithiDays(days, tithi, at)) push({ id, kind: "vrat", name: name(i), date: days[i].date, key }, i);
  };
  const ekName = (shukla: boolean) => (i: number) => {
    const pair = days[i].adhika ? ADHIKA_EKADASHI : EKADASHI_NAMES[days[i].month];
    return `${pair[shukla ? 0 : 1]} Ekadashi`;
  };
  vrat("ekadashi", ekName(true), 11, "sunrise", "vrat.ekadashi");
  vrat("ekadashi", ekName(false), 26, "sunrise", "vrat.ekadashi");
  const pradoshName = (i: number) => {
    const w = days[i].weekday;
    return w === 1 ? "Soma Pradosh" : w === 2 ? "Bhauma Pradosh" : w === 6 ? "Shani Pradosh" : "Pradosh Vrat";
  };
  vrat("pradosh", pradoshName, 13, "pradosh", "vrat.pradosh");
  vrat("pradosh", pradoshName, 28, "pradosh", "vrat.pradosh");
  vrat("sankashti", (i) => (days[i].weekday === 2 ? "Angaraki Sankashti Chaturthi" : "Sankashti Chaturthi"), 19, "moonrise", "vrat.sankashti");
  vrat("vinayaka", () => "Vinayaka Chaturthi", 4, "madhyahna", "vrat.vinayaka");
  vrat("masik_shivaratri", () => "Masik Shivaratri", 29, "nishita", "vrat.masik_shivaratri");
  vrat("purnima", (i) => `${LUNAR_MONTHS[days[i].month]} Purnima`, 15, "sunrise", "vrat.purnima");
  vrat("amavasya", (i) => `${LUNAR_MONTHS[days[i].month]} Amavasya`, 30, "sunrise", "vrat.amavasya");

  // Sankrantis: the Sun entering each sidereal sign.
  for (const s of signChanges((t) => sunLon(t), year, place.timeZone)) {
    const name = s.to === 10 ? "Makar Sankranti" : `${RASHIS[s.to - 1].name} Sankranti`;
    const i = days.findIndex((d) => d.date === s.date);
    if (i >= 0) push({ id: s.to === 10 ? "makar_sankranti" : `sankranti_${s.to}`, kind: "sankranti", name, date: s.date, key: s.to === 10 ? "festival.makar_sankranti" : "calendar.sankranti" }, i);
  }

  // Round 28: regional solar new years and South Indian festivals.
  const at = (date: string | null) => (date ? days.findIndex((d) => d.date === date) : -1);
  const regional = (id: (typeof REGIONAL_FESTIVALS)[number]["id"], region: SolarRegion, sign: number, y = year) => {
    const i = at(regionalMonthStart(region, sign, y, place));
    const f = REGIONAL_FESTIVALS.find((x) => x.id === id)!;
    if (i >= 0) push({ id, kind: "festival", name: f.name, date: days[i].date, key: `festival.${id}` }, i);
  };
  regional("puthandu", "tamil", 1);
  regional("vishu", "malayalam", 1);
  regional("pohela_boishakh", "bengali", 1);
  regional("pana_sankranti", "odia", 1);
  regional("pongal", "tamil", 10);
  regional("malayalam_new_year", "malayalam", 5);
  // Karthikai Deepam: in Tamil Karthigai, the day the Moon is in Krittika at
  // sunset or in the evening after it. Round 32: when Krittika comes twice in the month, take the one
  // nearest the Purnima that falls in Karthigai (2024: 13 Dec, not 16 Nov).
  const karthigai = [regionalMonthStart("tamil", 8, year, place), regionalMonthStart("tamil", 9, year, place)];
  if (karthigai[0] && karthigai[1]) {
    const inMonth = (i: number) => days[i].date >= karthigai[0]! && days[i].date < karthigai[1]!;
    // Krittika in force at sunset or during the evening (Pradosha, 144 minutes after sunset).
    const krittikaAt = (t: Date) => Math.floor(moonLon(t) / (360 / 27)) === 2;
    const krittika = days
      .map((_, i) => i)
      .filter((i) => inMonth(i) && (krittikaAt(days[i].sunset) || krittikaAt(new Date(days[i].sunset.getTime() + 144 * 60_000))));
    const purnima = findTithiDays(days, 15, "sunrise").filter(inMonth);
    const pick = purnima.length
      ? krittika.reduce<number | null>((best, i) => (best === null || Math.abs(i - purnima[0]) < Math.abs(best - purnima[0]) ? i : best), null)
      : (krittika[0] ?? null);
    if (pick !== null) push({ id: "karthikai_deepam", kind: "festival", name: "Karthikai Deepam", date: days[pick].date, key: "festival.karthikai_deepam" }, pick);
  }
  // Vaikunta Ekadashi: Shukla Ekadashi in Tamil Margazhi (Dhanu), which runs mid-December to mid-January.
  for (const y of [year - 1, year]) {
    const from = regionalMonthStart("tamil", 9, y, place);
    const to = regionalMonthStart("tamil", 10, y + 1, place);
    if (!from || !to) continue;
    for (const i of findTithiDays(days, 11, "sunrise")) {
      if (days[i].date >= from && days[i].date < to) push({ id: "vaikunta_ekadashi", kind: "festival", name: "Vaikunta Ekadashi", date: days[i].date, key: "festival.vaikunta_ekadashi" }, i);
    }
  }
  // Varalakshmi Vratam: the last Friday of the bright half of Shravana, up to Purnima.
  const fridays = days.map((d, i) => ({ d, i })).filter(({ d }) => d.weekday === 5 && d.month === 4 && !d.adhika && d.at.sunrise !== null && d.at.sunrise <= 14);
  const lastFriday = fridays[fridays.length - 1];
  if (lastFriday) push({ id: "varalakshmi_vratam", kind: "festival", name: "Varalakshmi Vratam", date: lastFriday.d.date, key: "festival.varalakshmi_vratam" }, lastFriday.i);

  events.sort((a, b) => a.date.localeCompare(b.date) || a.name.localeCompare(b.name));

  // Pitru Paksha: the Krishna half of Amanta Bhadrapada; Shraddha Tithi by the afternoon rule.
  const pitruPaksha: YearCalendar["pitruPaksha"] = [];
  days.forEach((d, i) => {
    const a = d.at.aparahna;
    if (!inYear(i) || d.month !== 5 || d.adhika || a === null) return;
    // Index 14 is the Bhadrapada Purnima Shraddha, the day before the fortnight proper.
    if (a >= 14) pitruPaksha.push({ date: d.date, tithi: a === 29 ? "Sarva Pitru Amavasya" : tithiName(a) });
  });

  const result: YearCalendar = {
    year,
    place,
    events,
    pitruPaksha,
    eclipses: eclipses(year, place),
    ...planetEvents(year, place.timeZone, nodeType),
    notes: CALENDAR_NOTES,
  };
  if (yearCache.size >= 40) yearCache.delete(yearCache.keys().next().value as string);
  yearCache.set(ck, result);
  return result;
}

// ---- planets ----

/** Times in `year` when `lon` moves into another sign (daily scan, then halving to about a minute). */
function signChanges(lon: (t: Date) => number, year: number, zone: string): Array<{ at: Date; date: string; from: number; to: number }> {
  const out: Array<{ at: Date; date: string; from: number; to: number }> = [];
  const start = Date.UTC(year, 0, 1) - DAY;
  const end = Date.UTC(year + 1, 0, 1) + DAY;
  let t = start;
  let s = rashiOf(lon(new Date(t)));
  while (t < end) {
    const n = t + DAY;
    const s2 = rashiOf(lon(new Date(n)));
    if (s2 !== s) {
      let lo = t;
      let hi = n;
      while (hi - lo > 60_000) {
        const mid = (lo + hi) / 2;
        if (rashiOf(lon(new Date(mid))) === s) lo = mid;
        else hi = mid;
      }
      const at = new Date(hi);
      const date = localDate(at, zone);
      if (date.startsWith(`${year}-`)) out.push({ at, date, from: s, to: s2 });
      s = s2;
    }
    t = n;
  }
  return out;
}

type Moving = Exclude<GrahaId, "moon" | "rahu" | "ketu">;
const MOVING: Moving[] = ["sun", "mars", "mercury", "jupiter", "venus", "saturn"];
const RETRO: Array<Exclude<Moving, "sun">> = ["mars", "mercury", "jupiter", "venus", "saturn"];

export function planetEvents(year: number, zone: string, nodeType: NodeType): Pick<YearCalendar, "transits" | "stations" | "asta"> {
  const transits: YearCalendar["transits"] = [];
  for (const g of MOVING) {
    if (g === "sun") continue; // the Sun's sign changes are the Sankrantis
    for (const c of signChanges((t) => siderealBodyLongitude(g, t), year, zone)) transits.push({ graha: g, date: c.date, at: c.at.toISOString(), from: c.from, to: c.to });
  }
  const rahuLon = (t: Date) => {
    const m = skyMoment(t);
    return norm360(rahuTropicalMeanEquinox(m.time, nodeType) - m.ayanamsha);
  };
  for (const c of signChanges(rahuLon, year, zone)) {
    transits.push({ graha: "rahu", date: c.date, at: c.at.toISOString(), from: c.from, to: c.to });
    const opp = (r: number) => ((r + 5) % 12) + 1;
    transits.push({ graha: "ketu", date: c.date, at: c.at.toISOString(), from: opp(c.from), to: opp(c.to) });
  }
  transits.sort((a, b) => a.at.localeCompare(b.at));

  const speed = (g: Moving, t: number) => angleDiff(siderealBodyLongitude(g, new Date(t + DAY / 2)), siderealBodyLongitude(g, new Date(t - DAY / 2)));
  const stations: YearCalendar["stations"] = [];
  const asta: YearCalendar["asta"] = [];
  const start = Date.UTC(year, 0, 1);
  const end = Date.UTC(year + 1, 0, 1);
  for (const g of RETRO) {
    let t = start;
    let retro = speed(g, t) < 0;
    const limits = COMBUST_DEG[g]!;
    const combustAt = (ms: number) => {
      const d = Math.abs(angleDiff(siderealBodyLongitude(g, new Date(ms)), sunLon(new Date(ms))));
      return d < (speed(g, ms) < 0 ? limits[1] : limits[0]);
    };
    let comb = combustAt(t);
    let combStart: number | null = comb ? t : null;
    const bisect = (lo: number, hi: number, f: (ms: number) => boolean, v: boolean) => {
      while (hi - lo > 15 * 60_000) {
        const mid = (lo + hi) / 2;
        if (f(mid) === v) lo = mid;
        else hi = mid;
      }
      return hi;
    };
    while (t < end) {
      const n = t + DAY;
      const r2 = speed(g, n) < 0;
      if (r2 !== retro) {
        const at = new Date(bisect(t, n, (ms) => speed(g, ms) < 0, retro));
        stations.push({ graha: g, date: localDate(at, zone), at: at.toISOString(), turns: r2 ? "retrograde" : "direct" });
        retro = r2;
      }
      const c2 = combustAt(n);
      if (c2 !== comb) {
        const at = bisect(t, n, combustAt, comb);
        if (c2) combStart = at;
        else {
          asta.push({ graha: g, start: new Date(combStart ?? start).toISOString(), end: new Date(at).toISOString() });
          combStart = null;
        }
        comb = c2;
      }
      t = n;
    }
    if (comb && combStart !== null) asta.push({ graha: g, start: new Date(combStart).toISOString(), end: null });
  }
  stations.sort((a, b) => a.at.localeCompare(b.at));
  asta.sort((a, b) => a.start.localeCompare(b.start));
  return { transits, stations, asta };
}

// ---- eclipses ----

export function eclipses(year: number, place: PanchangPlace): YearCalendar["eclipses"] {
  const obs = new Astronomy.Observer(place.latitude, place.longitude, 0);
  const out: YearCalendar["eclipses"] = [];
  const from = new Date(Date.UTC(year, 0, 1));
  const to = Date.UTC(year + 1, 0, 1);
  const addMin = (t: Date, m: number) => new Date(t.getTime() + m * 60_000);

  let le = Astronomy.SearchLunarEclipse(from);
  for (let i = 0; i < 6 && le.peak.date.getTime() < to; i++) {
    const peak = le.peak.date;
    const half = le.sd_partial > 0 ? le.sd_partial : le.sd_penum;
    const eq = Astronomy.Equator(Astronomy.Body.Moon, peak, obs, true, true);
    const alt = Astronomy.Horizon(peak, obs, eq.ra, eq.dec, "normal").altitude;
    out.push({
      kind: "lunar",
      type: le.kind,
      peak: peak.toISOString(),
      start: addMin(peak, -half).toISOString(),
      end: addMin(peak, half).toISOString(),
      visibleHere: alt > 0,
      obscuration: le.obscuration,
    });
    le = Astronomy.NextLunarEclipse(le.peak);
  }

  let se = Astronomy.SearchGlobalSolarEclipse(from);
  for (let i = 0; i < 6 && se.peak.date.getTime() < to; i++) {
    const peak = se.peak.date;
    const local = Astronomy.SearchLocalSolarEclipse(new Date(peak.getTime() - 1.5 * DAY), obs);
    const sameOne = Math.abs(local.peak.time.date.getTime() - peak.getTime()) < 1.5 * DAY;
    const seen = sameOne && (local.partial_begin.altitude > 0 || local.peak.altitude > 0 || local.partial_end.altitude > 0);
    out.push({
      kind: "solar",
      type: seen ? local.kind : se.kind,
      peak: (seen ? local.peak.time.date : peak).toISOString(),
      start: seen ? local.partial_begin.time.date.toISOString() : null,
      end: seen ? local.partial_end.time.date.toISOString() : null,
      visibleHere: seen,
      obscuration: seen ? local.obscuration : se.obscuration ?? null,
    });
    se = Astronomy.NextGlobalSolarEclipse(se.peak);
  }
  out.sort((a, b) => a.peak.localeCompare(b.peak));
  return out;
}

// ---- Tithi birthday ----

export interface TithiBirthday {
  birthTithi: number;
  birthTithiName: string;
  paksha: "shukla" | "krishna";
  month: string;
  /** Dates in the asked year (Gregorian) when that Tithi falls at sunrise in that month. */
  dates: string[];
}

export function tithiBirthday(birthUtc: Date, year: number, place: PanchangPlace): TithiBirthday {
  const t = tithiAt(birthUtc);
  const nm = Astronomy.SearchMoonPhase(0, birthUtc, -32);
  const month = nm ? rashiOf(sunLon(nm.date)) % 12 : 0;
  const days = yearDays(year, place);
  const dates = findTithiDays(days, t + 1, "sunrise")
    .filter((i) => days[i].month === month && !days[i].adhika && days[i].date.startsWith(`${year}-`))
    .map((i) => days[i].date);
  return { birthTithi: t + 1, birthTithiName: tithiName(t), paksha: t < 15 ? "shukla" : "krishna", month: LUNAR_MONTHS[month], dates };
}
