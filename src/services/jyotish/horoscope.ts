// -----------------------------------------------------------------------------
// Jyotish Mitra round 9 — horoscopes (Rashifal) and the personal day score.
//
// No AI writes these. A Rashifal is put together from the astrologer's
// approved texts: for each Moon sign, which house each planet is passing
// through counted from that sign, and the text for that placement
// (gochar.<planet>.<house>, written once in round 2's editor).
//
//   day   — the Moon (with the time it changes sign), plus Sun, Mercury,
//           Venus and Mars
//   week  — the Moon through the week, plus the faster planets at mid-week
//   month — Sun, Mercury, Venus and Mars through the month, Jupiter, Saturn
//           and Rahu at mid-month
//   year  — Jupiter, Saturn, Rahu and Ketu through the year
//
// The personal day score (0–100) adds Tarabala, Chandrabala and the
// supportive transits from the person's Moon. Its weights are one table
// below, a first version for the astrologer to tune.
// -----------------------------------------------------------------------------
import { grahaPositions, norm360, rahuTropicalMeanEquinox, siderealBodyLongitude, skyMoment, type GrahaId, type NodeType } from "./astro.js";
import type { BirthChart } from "./chartService.js";
import { SIGN_LORD } from "./dignity.js";
import { GOCHAR_GOOD } from "./gochar.js";
import { dailyPanchang, localMidnightUtc, personalDay, VARAS, type PanchangPlace } from "./panchang.js";
import { registerCatalogEntries } from "./textCatalog.js";

export type Period = "day" | "week" | "month" | "year";

registerCatalogEntries({ id: "horoscope", label: "Horoscope and day score" }, [
  { key: "horoscope.intro", label: "How these horoscopes are made", hasTone: false },
  { key: "score.intro", label: "Your day score: what it counts", hasTone: false },
  { key: "score.good", label: "Day score: a good day", hasTone: false },
  { key: "score.mixed", label: "Day score: a mixed day", hasTone: false },
  { key: "score.gentle", label: "Day score: go gently today", hasTone: false },
  { key: "lucky.intro", label: "Lucky colour, number and direction", hasTone: false },
]);

const DAY = 86_400_000;
const rashiOf = (lon: number) => Math.floor(norm360(lon) / 30) + 1;
const houseFrom = (sign: number, from: number) => ((sign - from + 12) % 12) + 1;
const iso = (ms: number) => new Date(ms).toISOString();

const PERIOD_GRAHAS: Record<Period, GrahaId[]> = {
  day: ["moon", "sun", "mercury", "venus", "mars"],
  week: ["moon", "sun", "mercury", "venus", "mars"],
  month: ["sun", "mercury", "venus", "mars", "jupiter", "saturn", "rahu"],
  year: ["jupiter", "saturn", "rahu", "ketu"],
};
/** Scan step in hours, small enough not to miss a sign change. */
const STEP_HOURS: Record<GrahaId, number> = { moon: 2, sun: 24, mercury: 12, venus: 24, mars: 24, jupiter: 72, saturn: 120, rahu: 120, ketu: 120 };

function lonFn(g: GrahaId, nodeType: NodeType): (t: Date) => number {
  if (g === "rahu" || g === "ketu") {
    return (t) => {
      const m = skyMoment(t);
      const r = norm360(rahuTropicalMeanEquinox(m.time, nodeType) - m.ayanamsha);
      return g === "rahu" ? r : norm360(r + 180);
    };
  }
  return (t) => siderealBodyLongitude(g, t);
}

export interface TransitSpan {
  graha: GrahaId;
  rashi: number;
  start: string;
  end: string;
}

/** The signs a planet passes through in [a, b). */
export function spans(g: GrahaId, a: number, b: number, nodeType: NodeType): TransitSpan[] {
  const lon = lonFn(g, nodeType);
  const step = STEP_HOURS[g] * 3_600_000;
  const out: TransitSpan[] = [];
  let s = rashiOf(lon(new Date(a)));
  let segStart = a;
  for (let t = a; t < b; ) {
    const n = Math.min(t + step, b);
    const s2 = rashiOf(lon(new Date(n)));
    if (s2 !== s) {
      let lo = t;
      let hi = n;
      while (hi - lo > 60_000) {
        const mid = (lo + hi) / 2;
        if (rashiOf(lon(new Date(mid))) === s) lo = mid;
        else hi = mid;
      }
      out.push({ graha: g, rashi: s, start: iso(segStart), end: iso(hi) });
      segStart = hi;
      s = s2;
    }
    t = n;
  }
  out.push({ graha: g, rashi: s, start: iso(segStart), end: iso(b) });
  return out;
}

/** Start and end (UTC) of a day, ISO week (Monday first), month or year in a zone. */
export function periodWindow(period: Period, date: string, zone: string): { start: number; end: number; from: string; to: string } | null {
  const [y, m, d] = date.split("-").map(Number);
  let from: string;
  let to: string;
  const fmt = (dt: Date) => dt.toISOString().slice(0, 10);
  if (period === "day") {
    from = date;
    to = fmt(new Date(Date.UTC(y, m - 1, d + 1)));
  } else if (period === "week") {
    const wd = (new Date(Date.UTC(y, m - 1, d)).getUTCDay() + 6) % 7; // Monday = 0
    from = fmt(new Date(Date.UTC(y, m - 1, d - wd)));
    to = fmt(new Date(Date.UTC(y, m - 1, d - wd + 7)));
  } else if (period === "month") {
    from = fmt(new Date(Date.UTC(y, m - 1, 1)));
    to = fmt(new Date(Date.UTC(y, m, 1)));
  } else {
    from = `${y}-01-01`;
    to = `${y + 1}-01-01`;
  }
  const a = localMidnightUtc(from, zone);
  const b = localMidnightUtc(to, zone);
  if (!a || !b) return null;
  return { start: a.getTime(), end: b.getTime(), from, to: fmt(new Date(Date.parse(`${to}T12:00:00Z`) - DAY)) };
}

// ---- lucky items ----

export const LUCKY: Record<GrahaId, { colour: string; number: number; direction: string }> = {
  sun: { colour: "Orange", number: 1, direction: "East" },
  moon: { colour: "White", number: 2, direction: "North-west" },
  jupiter: { colour: "Yellow", number: 3, direction: "North-east" },
  rahu: { colour: "Grey", number: 4, direction: "South-west" },
  mercury: { colour: "Green", number: 5, direction: "North" },
  venus: { colour: "Pink", number: 6, direction: "South-east" },
  ketu: { colour: "Brown", number: 7, direction: "North-west" },
  saturn: { colour: "Blue", number: 8, direction: "West" },
  mars: { colour: "Red", number: 9, direction: "South" },
};
const LUCKY_ORDER: GrahaId[] = ["jupiter", "venus", "mercury", "moon", "sun", "mars", "saturn", "rahu", "ketu"];

/** The most helpful planet that is supportive from this sign; else the fallback (weekday lord or sign lord). */
export function luckyFor(houses: Array<{ graha: GrahaId; house: number }>, fallback: GrahaId): { planet: GrahaId; colour: string; number: number; direction: string } {
  const good = new Set(houses.filter((h) => GOCHAR_GOOD[h.graha].includes(h.house)).map((h) => h.graha));
  const planet = LUCKY_ORDER.find((g) => good.has(g)) ?? fallback;
  return { planet, ...LUCKY[planet] };
}

// ---- Rashifal ----

export interface RashifalItem {
  graha: GrahaId;
  house: number;
  start: string;
  end: string;
  /** Text key in the explanation library. */
  key: string;
  supportive: boolean;
}

export interface Rashifal {
  period: Period;
  from: string;
  to: string;
  timeZone: string;
  transits: TransitSpan[];
  signs: Array<{ sign: number; items: RashifalItem[]; lucky: ReturnType<typeof luckyFor> }>;
}

const rashifalCache = new Map<string, Rashifal>();

export function rashifal(period: Period, date: string, zone: string, nodeType: NodeType): Rashifal | null {
  const w = periodWindow(period, date, zone);
  if (!w) return null;
  const ck = `${period}|${w.from}|${zone}|${nodeType}`;
  const hit = rashifalCache.get(ck);
  if (hit) return hit;
  const transits = PERIOD_GRAHAS[period].flatMap((g) => spans(g, w.start, w.end, nodeType));
  const mid = new Date((w.start + w.end) / 2);
  const weekdayLord = VARAS[new Date(`${w.from}T12:00:00Z`).getUTCDay()].lord;
  const signs = Array.from({ length: 12 }, (_, i) => {
    const sign = i + 1;
    const items: RashifalItem[] = transits.map((t) => {
      const house = houseFrom(t.rashi, sign);
      return { graha: t.graha, house, start: t.start, end: t.end, key: `gochar.${t.graha}.${house}`, supportive: GOCHAR_GOOD[t.graha].includes(house) };
    });
    // Lucky items use the planets as they stand at the middle of the period.
    const atMid = items.filter((it) => Date.parse(it.start) <= mid.getTime() && Date.parse(it.end) > mid.getTime());
    return { sign, items, lucky: luckyFor(atMid, period === "day" ? weekdayLord : SIGN_LORD[sign]) };
  });
  const out: Rashifal = { period, from: w.from, to: w.to, timeZone: zone, transits, signs };
  if (rashifalCache.size >= 200) rashifalCache.delete(rashifalCache.keys().next().value as string);
  rashifalCache.set(ck, out);
  return out;
}

// ---- personal day score ----

/** Points for each part of the score (first version; for the astrologer to tune). */
export const SCORE_WEIGHTS = {
  tara: { good: 25, mixed: 12, bad: 0 },
  chandra: { good: 25, bad: 0 },
  gochar: { jupiter: 10, saturn: 10, sun: 6, mars: 6, mercury: 6, venus: 6, rahu: 6 } as Partial<Record<GrahaId, number>>,
};

export interface DayScore {
  date: string;
  score: number;
  label: "good" | "mixed" | "gentle";
  parts: Array<{ part: string; points: number; max: number; detail: string; key: string }>;
  lucky: ReturnType<typeof luckyFor>;
}

export function dayScore(chart: BirthChart, date: string, place: PanchangPlace, nodeType: NodeType): DayScore | null {
  const p = dailyPanchang(date, place, { full: false });
  if (!p.ok) return null;
  const personal = personalDay(p.panchang, chart.summary.birthNakshatra, chart.summary.moonRashi);
  const tara = personal.tarabala[0];
  const chandra = personal.chandrabala[0];
  const noon = new Date((Date.parse(p.panchang.sunrise) + Date.parse(p.panchang.sunset ?? p.panchang.sunrise)) / 2);
  const moonSign = chart.summary.moonRashi;
  const positions = grahaPositions(noon, nodeType).map((g) => ({ graha: g.id, house: houseFrom(rashiOf(g.longitude), moonSign) }));

  const parts: DayScore["parts"] = [];
  parts.push({ part: "Tarabala", points: SCORE_WEIGHTS.tara[tara.quality as "good" | "mixed" | "bad"], max: SCORE_WEIGHTS.tara.good, detail: `${tara.name} Tara at sunrise`, key: "panchang.tarabala" });
  parts.push({ part: "Chandrabala", points: SCORE_WEIGHTS.chandra[chandra.quality], max: SCORE_WEIGHTS.chandra.good, detail: `Moon ${chandra.houseFromMoon}th from your Moon`, key: "panchang.chandrabala" });
  for (const [g, max] of Object.entries(SCORE_WEIGHTS.gochar) as Array<[GrahaId, number]>) {
    const pos = positions.find((x) => x.graha === g)!;
    const good = GOCHAR_GOOD[g].includes(pos.house);
    parts.push({ part: g, points: good ? max : 0, max, detail: `${pos.house}th from your Moon`, key: `gochar.${g}.${pos.house}` });
  }
  const score = Math.round(parts.reduce((s, x) => s + x.points, 0));
  const label = score >= 70 ? "good" : score >= 45 ? "mixed" : "gentle";
  return { date, score, label, parts, lucky: luckyFor(positions, VARAS[p.panchang.weekday.index].lord) };
}

/** Scores for every day of a month (for the good and bad days calendar). */
export function monthScores(chart: BirthChart, year: number, month: number, place: PanchangPlace, nodeType: NodeType): Array<Pick<DayScore, "date" | "score" | "label">> {
  const days = new Date(Date.UTC(year, month, 0)).getUTCDate();
  const out: Array<Pick<DayScore, "date" | "score" | "label">> = [];
  for (let d = 1; d <= days; d++) {
    const date = `${year}-${String(month).padStart(2, "0")}-${String(d).padStart(2, "0")}`;
    const s = dayScore(chart, date, place, nodeType);
    if (s) out.push({ date, score: s.score, label: s.label });
  }
  return out;
}
