// -----------------------------------------------------------------------------
// Jyotish Mitra round 43 — the personal horoscope for one saved person.
//
// The general Rashifal reads the sky for everyone with the same Moon sign. This
// one reads it for one chart, for today, this week, this month or this year:
//
//   - each moving planet's sign, counted from the person's own Moon and (when
//     the birth time is known) their own Lagna, with the text for it
//   - how many Ashtakavarga points the planet's own table and the total table
//     give that sign in this chart (a planet passing a sign with 4+ of its own
//     points, or 28+ in total, tends to do well for the person)
//   - the Dasha running in the period (Mahadasha, Antardasha, Pratyantar)
//   - Sade Sati or Dhaiya if Saturn is in one during the period
//   - the partner significator's transit, chosen by gender as the classics do
//     (Venus for a man's wife, Jupiter for a woman's husband; both otherwise)
//   - for a day: the day score and today's timings at the person's location
//     (Rahu Kalam, Yamaganda, Gulika, Abhijit); for a week or a month: the best
//     and the gentlest days
//
// The overall lean is a simple, open sum (weights below, for the astrologer
// to tune); it is guidance, never a promise.
// -----------------------------------------------------------------------------
import { grahaPositions, type GrahaId, type NodeType } from "./astro.js";
import { analyseChart } from "./analysis.js";
import type { BirthChart } from "./chartService.js";
import { currentVimshottari } from "./dasha.js";
import { GOCHAR_GOOD, saturnSpells } from "./gochar.js";
import { dayScore, luckyFor, periodWindow, spans, type Period } from "./horoscope.js";
import { dailyPanchang, VARAS, type PanchangPlace } from "./panchang.js";
import { registerCatalogEntries } from "./textCatalog.js";

export type Gender = "male" | "female" | "other";
export type Lean = "supportive" | "mixed" | "challenging";

registerCatalogEntries({ id: "personal_horoscope", label: "Personal horoscope" }, [
  { key: "personal.intro", label: "Personal horoscope: how it is made", hasTone: false },
  { key: "personal.overall.supportive", label: "Personal horoscope: a supportive time", hasTone: false },
  { key: "personal.overall.mixed", label: "Personal horoscope: a mixed time", hasTone: false },
  { key: "personal.overall.challenging", label: "Personal horoscope: a time to go gently", hasTone: false },
  { key: "personal.ashtakavarga.high", label: "Personal horoscope: planet in a high-point sign", hasTone: false },
  { key: "personal.ashtakavarga.low", label: "Personal horoscope: planet in a low-point sign", hasTone: false },
  { key: "personal.partner.male", label: "Personal horoscope: Venus as the partner significator", hasTone: false },
  { key: "personal.partner.female", label: "Personal horoscope: Jupiter as the partner significator", hasTone: false },
  { key: "personal.partner.other", label: "Personal horoscope: Venus and Jupiter for relationships", hasTone: false },
  { key: "personal.sade_sati", label: "Personal horoscope: Sade Sati in this period", hasTone: false },
  { key: "personal.dhaiya", label: "Personal horoscope: Dhaiya in this period", hasTone: false },
  { key: "personal.dasha", label: "Personal horoscope: how the running Dasha colours the period", hasTone: false },
]);

const PERIOD_GRAHAS: Record<Period, GrahaId[]> = {
  day: ["moon", "sun", "mercury", "venus", "mars", "jupiter", "saturn", "rahu", "ketu"],
  week: ["moon", "sun", "mercury", "venus", "mars", "jupiter", "saturn", "rahu", "ketu"],
  month: ["sun", "mercury", "venus", "mars", "jupiter", "saturn", "rahu", "ketu"],
  year: ["jupiter", "saturn", "rahu", "ketu"],
};

/** Points for the overall lean (first version; for the astrologer to tune). */
export const PERSONAL_WEIGHTS: Record<GrahaId, number> = { moon: 6, sun: 6, mercury: 6, venus: 6, mars: 6, jupiter: 14, saturn: 14, rahu: 8, ketu: 6 };

const rashiOf = (lon: number) => Math.floor((((lon % 360) + 360) % 360) / 30) + 1;
const houseFrom = (sign: number, from: number) => ((sign - from + 12) % 12) + 1;
const PLANET7 = new Set<GrahaId>(["sun", "moon", "mars", "mercury", "jupiter", "venus", "saturn"]);

export interface PersonalItem {
  graha: GrahaId;
  rashi: number;
  start: string;
  end: string;
  houseFromMoon: number;
  houseFromLagna: number | null;
  supportive: boolean;
  /** The planet's own Ashtakavarga points in the sign (0–8); null for Rahu and Ketu. */
  ownPoints: number | null;
  /** Sarvashtakavarga points in the sign (out of 56; 28 is average). */
  totalPoints: number;
  key: string;
  lagnaKey: string | null;
}

export interface PersonalHoroscope {
  period: Period;
  from: string;
  to: string;
  timeZone: string;
  gender: Gender | null;
  score: number;
  lean: Lean;
  items: PersonalItem[];
  dasha: { mahadasha: GrahaId; antardasha: GrahaId; pratyantar: GrahaId; antardashaEnd: string; keys: string[] } | null;
  saturn: { kind: "sade_sati" | "dhaiya_4" | "dhaiya_8"; start: string; end: string; key: string } | null;
  partner: Array<{ planet: GrahaId; houseFromMoon: number; supportive: boolean; key: string }>;
  day: { score: number; label: string; timings: Record<"rahuKalam" | "yamaganda" | "gulikaKalam" | "abhijit", { start: string; end: string }> | null } | null;
  bestDays: string[];
  gentleDays: string[];
  lucky: ReturnType<typeof luckyFor>;
  keys: string[];
}

/** Which planet signifies the partner: Venus for a man, Jupiter for a woman, both otherwise. */
export function partnerPlanets(gender: Gender | null): GrahaId[] {
  return gender === "male" ? ["venus"] : gender === "female" ? ["jupiter"] : ["venus", "jupiter"];
}

/** The overall lean from a 0–100 score. */
export function leanOf(score: number): Lean {
  return score >= 62 ? "supportive" : score >= 45 ? "mixed" : "challenging";
}

export function personalHoroscope(
  chart: BirthChart,
  period: Period,
  date: string,
  place: PanchangPlace,
  nodeType: NodeType,
  gender: Gender | null = null,
): PersonalHoroscope | null {
  const w = periodWindow(period, date, place.timeZone);
  if (!w) return null;
  const av = analyseChart(chart).ashtakavarga;
  const moonSign = chart.summary.moonRashi;
  const lagnaSign = chart.lagna?.rashi ?? null;
  const mid = (w.start + w.end) / 2;

  const items: PersonalItem[] = PERIOD_GRAHAS[period].flatMap((g) =>
    spans(g, w.start, w.end, nodeType).map((s) => {
      const hm = houseFrom(s.rashi, moonSign);
      const hl = lagnaSign ? houseFrom(s.rashi, lagnaSign) : null;
      return {
        graha: g,
        rashi: s.rashi,
        start: s.start,
        end: s.end,
        houseFromMoon: hm,
        houseFromLagna: hl,
        supportive: GOCHAR_GOOD[g].includes(hm),
        ownPoints: PLANET7.has(g) ? av.bhinna[g as keyof typeof av.bhinna][s.rashi - 1] : null,
        totalPoints: av.sarva[s.rashi - 1],
        key: `gochar.${g}.${hm}`,
        lagnaKey: hl ? `gochar.${g}.${hl}` : null,
      };
    }),
  );

  // The overall lean: each planet counts by how long it spends in each sign.
  let got = 0;
  let max = 0;
  const span = w.end - w.start;
  for (const it of items) {
    const share = (Date.parse(it.end) - Date.parse(it.start)) / span;
    const wgt = PERSONAL_WEIGHTS[it.graha] * share;
    max += wgt;
    let p = it.supportive ? 0.7 : 0.15;
    if (it.ownPoints !== null) p += it.ownPoints >= 5 ? 0.3 : it.ownPoints >= 4 ? 0.2 : it.ownPoints <= 2 ? -0.1 : 0.05;
    else p += it.totalPoints >= 30 ? 0.2 : it.totalPoints < 25 ? -0.05 : 0.1;
    got += wgt * Math.max(0, Math.min(1, p));
  }
  let score = max ? (got / max) * 100 : 50;

  // Saturn's long spells, if one touches the period.
  const birthMs = Date.parse(chart.birth.utc);
  const years = Math.max(1, Math.ceil((w.end - birthMs) / (365.25 * 86_400_000)) + 1);
  const spell = saturnSpells(chart, years).find((s) => Date.parse(s.start) < w.end && Date.parse(s.end) > w.start) ?? null;
  if (spell) score -= spell.kind === "sade_sati" ? 6 : 4;

  // The Dasha at the middle of the period.
  const moonLon = chart.grahas.find((g) => g.id === "moon")!.longitude;
  const cur = currentVimshottari(moonLon, new Date(birthMs), mid);
  const dasha = cur
    ? {
        mahadasha: cur.mahadasha.lord,
        antardasha: cur.antardasha.lord,
        pratyantar: cur.pratyantar.lord,
        antardashaEnd: cur.antardasha.end,
        keys: ["personal.dasha", `dasha_lord.${cur.mahadasha.lord}`, `antardasha.${cur.mahadasha.lord}.${cur.antardasha.lord}`],
      }
    : null;

  // Partner significator(s) at the middle of the period.
  const at = grahaPositions(new Date(mid), nodeType);
  const partner = partnerPlanets(gender).map((p) => {
    const lon = at.find((x) => x.id === p)!.longitude;
    const h = houseFrom(rashiOf(lon), moonSign);
    return { planet: p, houseFromMoon: h, supportive: GOCHAR_GOOD[p].includes(h), key: `gochar.${p}.${h}` };
  });

  // Day: blend in the day score and give the day's timings here.
  let day: PersonalHoroscope["day"] = null;
  let bestDays: string[] = [];
  let gentleDays: string[] = [];
  if (period === "day") {
    const ds = dayScore(chart, date, place, nodeType);
    const p = dailyPanchang(date, place, { full: true });
    const tm = p.ok ? p.panchang.timings : undefined;
    if (ds) score = score * 0.5 + ds.score * 0.5;
    day = {
      score: ds?.score ?? Math.round(score),
      label: ds?.label ?? "mixed",
      timings: tm ? { rahuKalam: tm.rahuKalam, yamaganda: tm.yamaganda, gulikaKalam: tm.gulikaKalam, abhijit: tm.abhijit } : null,
    };
  } else if (period === "week" || period === "month") {
    const days: Array<{ date: string; score: number }> = [];
    for (let t = Date.parse(`${w.from}T12:00:00Z`); t <= Date.parse(`${w.to}T12:00:00Z`); t += 86_400_000) {
      const d = new Date(t).toISOString().slice(0, 10);
      const s = dayScore(chart, d, place, nodeType);
      if (s) days.push({ date: d, score: s.score });
    }
    const sorted = [...days].sort((a, b) => b.score - a.score || a.date.localeCompare(b.date));
    const n = period === "week" ? 2 : 4;
    bestDays = sorted.filter((d) => d.score >= 60).slice(0, n).map((d) => d.date).sort();
    gentleDays = sorted.reverse().filter((d) => d.score < 45).slice(0, n).map((d) => d.date).sort();
  }

  score = Math.round(Math.max(0, Math.min(100, score)));
  const lean = leanOf(score);
  const atMid = items.filter((it) => Date.parse(it.start) <= mid && Date.parse(it.end) > mid);
  const weekdayLord = VARAS[new Date(`${w.from}T12:00:00Z`).getUTCDay()].lord;
  const lucky = luckyFor(atMid.map((x) => ({ graha: x.graha, house: x.houseFromMoon })), period === "day" ? weekdayLord : (dasha?.mahadasha ?? weekdayLord));

  const keys = new Set<string>(["personal.intro", `personal.overall.${lean}`, `personal.partner.${gender ?? "other"}`]);
  for (const it of items) {
    keys.add(it.key);
    if (it.lagnaKey) keys.add(it.lagnaKey);
  }
  if (items.some((it) => (it.ownPoints ?? 0) >= 5)) keys.add("personal.ashtakavarga.high");
  if (items.some((it) => it.ownPoints !== null && it.ownPoints <= 2)) keys.add("personal.ashtakavarga.low");
  if (spell) keys.add(spell.kind === "sade_sati" ? "personal.sade_sati" : "personal.dhaiya");
  dasha?.keys.forEach((k) => keys.add(k));
  partner.forEach((p) => keys.add(p.key));

  return {
    period,
    from: w.from,
    to: w.to,
    timeZone: place.timeZone,
    gender,
    score,
    lean,
    items,
    dasha,
    saturn: spell ? { kind: spell.kind, start: spell.start, end: spell.end, key: spell.kind === "sade_sati" ? "personal.sade_sati" : "personal.dhaiya" } : null,
    partner,
    day,
    bestDays,
    gentleDays,
    lucky,
    keys: [...keys],
  };
}
