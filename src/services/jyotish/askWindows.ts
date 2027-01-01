// -----------------------------------------------------------------------------
// Ask Jyotish Mitra (Jan 2027, round 2) — time windows for "when" questions.
//
// Classical timing joins two things: the Vimshottari periods (Mahadasha and
// Antardasha) of planets tied to the question's houses, and the slow planets'
// movement over those houses (Jupiter opens, Saturn tests). For each
// Antardasha in the coming years we count:
//
//   +2 / +1   the Antardasha / Mahadasha lord rules, sits in or signifies the
//             question's houses (the first house counts double)
//   −1        that lord sits in the 6th, 8th or 12th and isn't one of them
//   +1        Jupiter is on, or aspects (5th, 7th, 9th), the main house for at
//             least a third of the period
//   −1        Saturn is on, or aspects (3rd, 7th, 10th), the main house for
//             most of the period
//
// 4 or more is a strong window, 2–3 a good one. "Care" windows (for questions
// about periods to approach with care) are the reverse: lords in the 6th, 8th
// or 12th, or Saturn pressing on the main house. A window is a tendency, never
// a date: the texts say so.
//
// Love, marriage and children windows never start before age 18.
// -----------------------------------------------------------------------------
import type { GrahaId, NodeType } from "./astro.js";
import type { BirthChart } from "./chartService.js";
import { vimshottari } from "./dasha.js";
import { slowTransits, type SlowTransit } from "./gochar.js";
import type { Recipe } from "./ask.js";

export type WindowStrength = "strong" | "good" | "care";

export interface AskWindow {
  start: string;
  end: string;
  strength: WindowStrength;
  mahadasha: GrahaId;
  antardasha: GrahaId;
  /** Jupiter supports the main house for part of it. */
  jupiter: boolean;
  /** Saturn presses on the main house for most of it. */
  saturn: boolean;
  /** Age at the start and the end (whole years). */
  ageFrom: number;
  ageTo: number;
  points: number;
}

const OWN: Record<string, number[]> = { sun: [5], moon: [4], mars: [1, 8], mercury: [3, 6], jupiter: [9, 12], venus: [2, 7], saturn: [10, 11] };
const houseFrom = (sign: number, from: number) => ((sign - from + 12) % 12) + 1;
const YEAR = 365.25 * 24 * 3600 * 1000;
const DUSTHANA = new Set([6, 8, 12]);

/** Houses (counted from `from`) that planet `g` rules. Rahu and Ketu rule none. */
function ruled(g: GrahaId, from: number): number[] {
  return (OWN[g] ?? []).map((s) => houseFrom(s, from));
}

/** Is the slow planet on `house` or aspecting it, given the sign it transits? */
function touches(houseOfPlanet: number, house: number, aspects: number[]): boolean {
  if (houseOfPlanet === house) return true;
  return aspects.some((a) => ((houseOfPlanet - 1 + a - 1) % 12) + 1 === house);
}

/** Share of [a, b) during which `pred` holds for the transit rows of one planet. */
function share(rows: SlowTransit[], a: number, b: number, pred: (r: SlowTransit) => boolean): number {
  let on = 0;
  for (const r of rows) {
    if (!pred(r)) continue;
    const s = Math.max(a, Date.parse(r.start));
    const e = Math.min(b, Date.parse(r.end));
    if (e > s) on += e - s;
  }
  return b > a ? on / (b - a) : 0;
}

export interface WindowOptions {
  fromMs: number;
  years: number;
  mode: "good" | "care";
  /** No window before this age (love, marriage, children: 18). */
  minAge?: number;
}

/** The time windows in the coming years for a question's houses. */
export function timeWindows(chart: BirthChart, recipe: Recipe, nodeType: NodeType, o: WindowOptions): AskWindow[] {
  const basisSign = chart.lagna?.rashi ?? chart.summary.moonRashi;
  const main = recipe.houses[0];
  const houses = new Set(recipe.houses);
  const houseOf = Object.fromEntries(chart.grahas.map((g) => [g.id, g.house])) as Record<GrahaId, number>;
  const tie = (g: GrahaId): number => {
    let t = 0;
    const own = ruled(g, basisSign);
    if (own.includes(main) || houseOf[g] === main) t += 2;
    else if (own.some((h) => houses.has(h)) || houses.has(houseOf[g])) t += 1;
    if (recipe.karakas.includes(g)) t += 1;
    return Math.min(t, 2);
  };
  const hidden = (g: GrahaId) => DUSTHANA.has(houseOf[g]) && !houses.has(houseOf[g]);
  const birth = Date.parse(chart.birth.utc);
  const from = Math.max(o.fromMs, o.minAge ? birth + o.minAge * YEAR : o.fromMs);
  const to = o.fromMs + o.years * YEAR;
  if (from >= to) return [];
  const transits = slowTransits(chart, from, (to - from) / YEAR + 0.1, nodeType);
  const hOf = (r: SlowTransit) => (chart.lagna ? r.houseFromLagna ?? r.houseFromMoon : r.houseFromMoon);
  const jup = transits.filter((r) => r.graha === "jupiter");
  const sat = transits.filter((r) => r.graha === "saturn");
  const moon = chart.grahas.find((g) => g.id === "moon")!.longitude;
  const out: AskWindow[] = [];
  for (const md of vimshottari(moon, new Date(chart.birth.utc)).mahadashas) {
    for (const ad of md.antardashas ?? []) {
      const a = Math.max(Date.parse(ad.start), from);
      const b = Math.min(Date.parse(ad.end), to);
      if (b <= a) continue;
      const jupiter = share(jup, a, b, (r) => touches(hOf(r), main, [5, 7, 9])) >= 1 / 3;
      const saturn = share(sat, a, b, (r) => touches(hOf(r), main, [3, 7, 10])) >= 1 / 2;
      let points = tie(ad.lord) * 2 + tie(md.lord);
      if (hidden(ad.lord)) points -= 1;
      if (hidden(md.lord)) points -= 1;
      if (jupiter) points += 1;
      if (saturn) points -= 1;
      let strength: WindowStrength | null = null;
      if (o.mode === "good") strength = points >= 4 ? "strong" : points >= 2 ? "good" : null;
      else if ((hidden(ad.lord) && (saturn || hidden(md.lord))) || (saturn && points <= 1)) strength = "care";
      if (!strength) continue;
      out.push({
        start: new Date(a).toISOString(),
        end: new Date(b).toISOString(),
        strength,
        mahadasha: md.lord,
        antardasha: ad.lord,
        jupiter,
        saturn,
        ageFrom: Math.floor((a - birth) / YEAR),
        ageTo: Math.floor((b - birth) / YEAR),
        points,
      });
    }
  }
  return out;
}
