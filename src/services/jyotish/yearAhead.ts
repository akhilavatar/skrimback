// -----------------------------------------------------------------------------
// Jyotish Mitra round 47 — "This year, month by month" for the full report.
//
// Twelve months from the month the report is made, one page each:
//
//   - the overall feel of the month, from the round 43 personal horoscope (the
//     same rules as the Horoscope screen, so the two always agree)
//   - the Dasha running, and any Mahadasha, Antardasha or Pratyantar change
//     inside the month, with its date
//   - the Mudda Dasha period from the Varshaphal year chart
//   - Jupiter, Saturn, Rahu and Ketu changing sign, planets turning retrograde
//     or direct, and eclipses, counted from the person's Moon sign
//   - Sade Sati or Dhaiya, if Saturn is in one
//   - six life areas (career, money, marriage, health, studies, home) marked
//     good, steady or careful from the transits over their houses
//   - about four good dates and four careful dates
//   - the planet that runs the month's sub-period, with a simple practical step
//
// A summary table lists the good and careful months for each area. The area
// rule is a simple, open count (below, for the astrologer to tune). It is
// guidance, never a promise.
// -----------------------------------------------------------------------------
import type { GrahaId, NodeType } from "./astro.js";
import type { BirthChart } from "./chartService.js";
import { currentVimshottari } from "./dasha.js";
import { eclipses, planetEvents } from "./festivalCalendar.js";
import { GOCHAR_GOOD, varshaphal, type Varshaphal } from "./gochar.js";
import { periodWindow } from "./horoscope.js";
import type { PanchangPlace } from "./panchang.js";
import { personalHoroscope, type Gender, type Lean } from "./personalHoroscope.js";
import { localDateOf } from "./regionalCalendar.js";
import { muddaDasha } from "./tajaka.js";
import { registerCatalogEntries } from "./textCatalog.js";

export const YEAR_AHEAD_AREAS = [
  { id: "career", label: "Career and work", houses: [10, 6, 11] },
  { id: "money", label: "Money", houses: [2, 11] },
  { id: "marriage", label: "Marriage and partner", houses: [7] },
  { id: "health", label: "Health", houses: [1, 6, 8] },
  { id: "education", label: "Studies", houses: [4, 5] },
  { id: "property", label: "Home and property", houses: [4, 11] },
] as const;
export type YearAheadAreaId = (typeof YEAR_AHEAD_AREAS)[number]["id"];
export type AreaTone = "good" | "steady" | "careful";

const ALL: GrahaId[] = ["sun", "moon", "mars", "mercury", "jupiter", "venus", "saturn", "rahu", "ketu"];
const INGRESS: GrahaId[] = ["jupiter", "saturn", "rahu", "ketu"];
const STATIONS: GrahaId[] = ["mercury", "venus", "mars", "jupiter", "saturn"];

registerCatalogEntries({ id: "year_ahead", label: "This year, month by month" }, [
  { key: "yearahead.intro", label: "Month by month: how it is made", hasTone: false },
  { key: "yearahead.summary", label: "Month by month: the summary table", hasTone: false },
  { key: "yearahead.dates", label: "Month by month: good and careful dates", hasTone: false },
  ...(["supportive", "mixed", "challenging"] as const).map((l) => ({ key: `yearahead.month.${l}`, label: `Month by month: a ${l} month`, hasTone: false })),
  ...INGRESS.map((g) => ({ key: `yearahead.event.ingress.${g}`, label: `Month by month: ${g} changes sign`, hasTone: false })),
  ...STATIONS.map((g) => ({ key: `yearahead.event.retrograde.${g}`, label: `Month by month: ${g} turns retrograde`, hasTone: false })),
  { key: "yearahead.event.direct", label: "Month by month: a planet turns direct", hasTone: false },
  { key: "yearahead.event.eclipse.solar", label: "Month by month: a solar eclipse", hasTone: false },
  { key: "yearahead.event.eclipse.lunar", label: "Month by month: a lunar eclipse", hasTone: false },
  { key: "yearahead.dasha.change", label: "Month by month: a planet period changes", hasTone: false },
  { key: "yearahead.mudda", label: "Month by month: the year-chart period (Mudda Dasha)", hasTone: false },
  ...YEAR_AHEAD_AREAS.flatMap((a) => (["good", "careful"] as const).map((t) => ({ key: `yearahead.area.${a.id}.${t}`, label: `Month by month: ${a.label}, ${t}`, hasTone: false }))),
  { key: "yearahead.area.steady", label: "Month by month: an area that stays steady", hasTone: false },
  ...ALL.map((g) => ({ key: `yearahead.tip.${g}`, label: `Month by month: supporting ${g}`, hasTone: false })),
]);

export interface YearAheadEvent {
  kind: "ingress" | "retrograde" | "direct" | "eclipse";
  date: string;
  graha: GrahaId | null;
  /** For a sign change: the new sign (1–12) and its house from the Moon. */
  toSign: number | null;
  houseFromMoon: number | null;
  eclipse: "solar" | "lunar" | null;
  visibleHere: boolean | null;
  key: string;
  /** For a sign change: the transit text for the new house. */
  gocharKey: string | null;
}

export interface YearAheadMonth {
  month: string;
  from: string;
  to: string;
  score: number;
  lean: Lean;
  dasha: { mahadasha: GrahaId; antardasha: GrahaId; pratyantar: GrahaId } | null;
  dashaChanges: Array<{ level: "mahadasha" | "antardasha" | "pratyantar"; lord: GrahaId; start: string }>;
  mudda: { planet: string; start: string; end: string } | null;
  events: YearAheadEvent[];
  saturn: "sade_sati" | "dhaiya_4" | "dhaiya_8" | null;
  areas: Array<{ id: YearAheadAreaId; tone: AreaTone; points: number; key: string }>;
  bestDays: string[];
  gentleDays: string[];
  tip: { planet: GrahaId; key: string };
  keys: string[];
}

export interface YearAhead {
  from: string;
  to: string;
  timeZone: string;
  months: YearAheadMonth[];
  summary: {
    areas: Array<{ id: YearAheadAreaId; label: string; good: string[]; careful: string[] }>;
    bestMonths: string[];
    gentleMonths: string[];
  };
  keys: string[];
}

const houseFrom = (sign: number, from: number) => ((sign - from + 12) % 12) + 1;
const ymOf = (y: number, m: number) => `${y}-${String(m).padStart(2, "0")}`;
const STRENGTH: Record<GrahaId, number> = { jupiter: 2, saturn: 2, rahu: 2, ketu: 2, sun: 1, moon: 1, mars: 1, mercury: 1, venus: 1 };

/** Points for one area in one month (exported for tests and tuning). */
export function areaPoints(
  houses: readonly number[],
  atMid: Array<{ graha: GrahaId; houseFromMoon: number; supportive: boolean }>,
  opts: { partner?: Array<{ supportive: boolean }>; lean: Lean },
): number {
  let p = 0;
  for (const it of atMid) {
    if (houses.includes(it.houseFromMoon)) p += it.supportive ? STRENGTH[it.graha] : -STRENGTH[it.graha];
  }
  // Jupiter's 5th, 7th and 9th aspects bless the area's main house.
  const jup = atMid.find((x) => x.graha === "jupiter");
  if (jup && [5, 7, 9].some((a) => ((jup.houseFromMoon + a - 2) % 12) + 1 === houses[0])) p += 1;
  for (const x of opts.partner ?? []) p += x.supportive ? 1 : -1;
  if (opts.lean === "supportive") p += 1;
  else if (opts.lean === "challenging") p -= 1;
  return p;
}

export const toneOf = (points: number): AreaTone => (points >= 2 ? "good" : points <= -3 ? "careful" : "steady");

// The sky's events depend only on the year and the place, so they are shared.
const skyCache = new Map<string, { at: number; events: ReturnType<typeof planetEvents>; ecl: ReturnType<typeof eclipses> }>();
function skyFor(year: number, place: PanchangPlace, nodeType: NodeType) {
  const k = `${year}|${place.latitude.toFixed(2)}|${place.longitude.toFixed(2)}|${place.timeZone}|${nodeType}`;
  const hit = skyCache.get(k);
  if (hit && Date.now() - hit.at < 24 * 3_600_000) return hit;
  const v = { at: Date.now(), events: planetEvents(year, place.timeZone, nodeType), ecl: eclipses(year, place) };
  if (skyCache.size > 100) skyCache.delete(skyCache.keys().next().value as string);
  skyCache.set(k, v);
  return v;
}

/** Twelve months starting with the month of `date` (YYYY-MM-DD, local to `place`). */
export function yearAhead(chart: BirthChart, date: string, place: PanchangPlace, nodeType: NodeType, gender: Gender | null = null): YearAhead | null {
  const [y0, m0] = date.split("-").map(Number);
  if (!y0 || !m0) return null;
  const moonSign = chart.summary.moonRashi;
  const moonLon = chart.grahas.find((g) => g.id === "moon")!.longitude;
  const birth = new Date(chart.birth.utc);
  const years = new Map<number, Varshaphal | null>();
  const varshaFor = (yr: number) => {
    if (!years.has(yr)) years.set(yr, varshaphal(chart, yr, { latitude: place.latitude, longitude: place.longitude }, nodeType));
    return years.get(yr) ?? null;
  };

  const months: YearAheadMonth[] = [];
  for (let i = 0; i < 12; i++) {
    const y = y0 + Math.floor((m0 - 1 + i) / 12);
    const m = ((m0 - 1 + i) % 12) + 1;
    const ym = ymOf(y, m);
    const w = periodWindow("month", `${ym}-01`, place.timeZone);
    const h = personalHoroscope(chart, "month", `${ym}-01`, place, nodeType, gender);
    if (!w || !h) return null;
    const mid = (w.start + w.end) / 2;
    const keys = new Set<string>([`yearahead.month.${h.lean}`]);

    // Dasha and the changes inside the month.
    const c0 = currentVimshottari(moonLon, birth, w.start);
    const c1 = currentVimshottari(moonLon, birth, w.end - 1);
    const inside = (iso: string) => {
      const t = Date.parse(iso);
      return t > w.start && t < w.end;
    };
    const dashaChanges: YearAheadMonth["dashaChanges"] = [];
    if (c1 && inside(c1.mahadasha.start)) dashaChanges.push({ level: "mahadasha", lord: c1.mahadasha.lord, start: c1.mahadasha.start });
    if (c1 && inside(c1.antardasha.start)) dashaChanges.push({ level: "antardasha", lord: c1.antardasha.lord, start: c1.antardasha.start });
    const seen = new Set<string>();
    for (const p of [...(c0?.pratyantars ?? []), ...(c1?.pratyantars ?? [])]) {
      if (inside(p.start) && !seen.has(p.start)) {
        seen.add(p.start);
        dashaChanges.push({ level: "pratyantar", lord: p.lord, start: p.start });
      }
    }
    dashaChanges.sort((a, b) => a.start.localeCompare(b.start));
    if (dashaChanges.length) keys.add("yearahead.dasha.change");
    if (h.dasha) {
      keys.add(`dasha_lord.${h.dasha.mahadasha}`);
      keys.add(`antardasha.${h.dasha.mahadasha}.${h.dasha.antardasha}`);
    }

    // The Mudda Dasha period from the year chart that covers the middle of the month.
    let v = varshaFor(new Date(mid).getUTCFullYear());
    if (v && Date.parse(v.returnUtc) > mid) v = varshaFor(new Date(mid).getUTCFullYear() - 1);
    const md = v ? muddaDasha(moonLon, v.age, Date.parse(v.returnUtc)).find((p) => Date.parse(p.start) <= mid && Date.parse(p.end) > mid) : undefined;
    const mudda = md ? { planet: md.planet, start: md.start, end: md.end } : null;
    if (mudda) keys.add("yearahead.mudda");

    // Sky events in the month.
    const events: YearAheadEvent[] = [];
    const yrs = new Set([new Date(w.start).getUTCFullYear(), new Date(w.end - 1).getUTCFullYear()]);
    for (const yr of yrs) {
      const sky = skyFor(yr, place, nodeType);
      for (const t of sky.events.transits) {
        const at = Date.parse(t.at);
        if (!INGRESS.includes(t.graha) || at < w.start || at >= w.end) continue;
        const hm = houseFrom(t.to, moonSign);
        events.push({ kind: "ingress", date: t.date, graha: t.graha, toSign: t.to, houseFromMoon: hm, eclipse: null, visibleHere: null, key: `yearahead.event.ingress.${t.graha}`, gocharKey: `gochar.${t.graha}.${hm}` });
      }
      for (const s of sky.events.stations) {
        const at = Date.parse(s.at);
        if (!STATIONS.includes(s.graha) || at < w.start || at >= w.end) continue;
        events.push({ kind: s.turns, date: s.date, graha: s.graha, toSign: null, houseFromMoon: null, eclipse: null, visibleHere: null, key: s.turns === "retrograde" ? `yearahead.event.retrograde.${s.graha}` : "yearahead.event.direct", gocharKey: null });
      }
      for (const e of sky.ecl) {
        const at = Date.parse(e.peak);
        if (at < w.start || at >= w.end) continue;
        events.push({ kind: "eclipse", date: localDateOf(new Date(at), place.timeZone), graha: null, toSign: null, houseFromMoon: null, eclipse: e.kind, visibleHere: e.visibleHere, key: `yearahead.event.eclipse.${e.kind}`, gocharKey: null });
      }
    }
    events.sort((a, b) => a.date.localeCompare(b.date));
    for (const e of events) {
      keys.add(e.key);
      if (e.gocharKey) keys.add(e.gocharKey);
    }

    // Saturn's long spells.
    const saturn = h.saturn?.kind ?? null;
    if (h.saturn) keys.add(h.saturn.key);

    // Life areas from the planets in place at the middle of the month.
    const atMid = h.items.filter((it) => Date.parse(it.start) <= mid && Date.parse(it.end) > mid);
    const areas = YEAR_AHEAD_AREAS.map((a) => {
      const points = areaPoints(a.houses, atMid, { partner: a.id === "marriage" ? h.partner : undefined, lean: h.lean });
      const tone = toneOf(points);
      const key = tone === "steady" ? "yearahead.area.steady" : `yearahead.area.${a.id}.${tone}`;
      keys.add(key);
      return { id: a.id, tone, points, key };
    });

    // One planet to support: the lord of the sub-period (Pratyantar) running mid-month,
    // as the classics put remedies on the running period lords.
    const tipPlanet: GrahaId = h.dasha?.pratyantar ?? h.dasha?.antardasha ?? atMid.find((x) => !x.supportive)?.graha ?? "jupiter";
    const tip = { planet: tipPlanet, key: `yearahead.tip.${tipPlanet}` };
    keys.add(tip.key);
    if (h.bestDays.length || h.gentleDays.length) keys.add("yearahead.dates");

    months.push({
      month: ym,
      from: h.from,
      to: h.to,
      score: h.score,
      lean: h.lean,
      dasha: h.dasha ? { mahadasha: h.dasha.mahadasha, antardasha: h.dasha.antardasha, pratyantar: h.dasha.pratyantar } : null,
      dashaChanges,
      mudda,
      events,
      saturn,
      areas,
      bestDays: h.bestDays,
      gentleDays: h.gentleDays,
      tip,
      keys: [...keys],
    });
  }

  const summaryAreas = YEAR_AHEAD_AREAS.map((a) => ({
    id: a.id,
    label: a.label,
    good: months.filter((mo) => mo.areas.find((x) => x.id === a.id)!.tone === "good").map((mo) => mo.month),
    careful: months.filter((mo) => mo.areas.find((x) => x.id === a.id)!.tone === "careful").map((mo) => mo.month),
  }));
  const byScore = [...months].sort((a, b) => b.score - a.score || a.month.localeCompare(b.month));
  const bestMonths = byScore.filter((mo) => mo.lean === "supportive").slice(0, 3).map((mo) => mo.month).sort();
  const gentleMonths = byScore.reverse().filter((mo) => mo.lean === "challenging").slice(0, 3).map((mo) => mo.month).sort();
  const keys = new Set<string>(["yearahead.intro", "yearahead.summary"]);
  for (const mo of months) mo.keys.forEach((k) => keys.add(k));

  return {
    from: months[0].from,
    to: months[months.length - 1].to,
    timeZone: place.timeZone,
    months,
    summary: { areas: summaryAreas, bestMonths, gentleMonths },
    keys: [...keys],
  };
}

// Twelve months is heavy (every day is scored), so a result is kept for a while.
const cache = new Map<string, { at: number; value: YearAhead }>();
export function yearAheadCached(cacheKey: string, make: () => YearAhead | null): YearAhead | null {
  const hit = cache.get(cacheKey);
  if (hit && Date.now() - hit.at < 6 * 3_600_000) return hit.value;
  const value = make();
  if (!value) return null;
  if (cache.size > 200) cache.delete(cache.keys().next().value as string);
  cache.set(cacheKey, { at: Date.now(), value });
  return value;
}
