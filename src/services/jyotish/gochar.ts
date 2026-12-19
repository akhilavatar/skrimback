// -----------------------------------------------------------------------------
// Jyotish Mitra round 8 — transits (Gochar) against a birth chart.
//
//   - where every planet is now (or on a date), counted from the birth Moon
//     and the Lagna, and whether that house is a supportive one from the Moon
//     (classical Gochar table; Vedha is not applied yet)
//   - Sade Sati (Saturn in the 12th, 1st and 2nd from the Moon) with its three
//     phases, and Dhaiya (Saturn in the 4th or 8th), across a lifetime
//   - Jupiter, Saturn, Rahu and Ketu sign changes over the coming years
//   - Varshaphal: the solar return chart for a year and its Muntha
// -----------------------------------------------------------------------------
import { angleDiff, grahaPositions, norm360, rahuTropicalMeanEquinox, siderealBodyLongitude, skyMoment, type GrahaId, type NodeType } from "./astro.js";
import { buildChart, type BirthChart } from "./chartService.js";
import { SIGN_LORD } from "./dignity.js";
import { registerCatalogEntries } from "./textCatalog.js";

const DAY = 86_400_000;
const rashiOf = (lon: number) => Math.floor(norm360(lon) / 30) + 1;
const houseFrom = (sign: number, from: number) => ((sign - from + 12) % 12) + 1;

/** Houses from the birth Moon in which each planet's transit is classically supportive. */
export const GOCHAR_GOOD: Record<GrahaId, number[]> = {
  sun: [3, 6, 10, 11],
  moon: [1, 3, 6, 7, 10, 11],
  mars: [3, 6, 11],
  mercury: [2, 4, 6, 8, 10, 11],
  jupiter: [2, 5, 7, 9, 11],
  venus: [1, 2, 3, 4, 5, 8, 9, 11, 12],
  saturn: [3, 6, 11],
  rahu: [3, 6, 11],
  ketu: [3, 6, 11],
};

registerCatalogEntries({ id: "gochar", label: "Transits (Gochar)" }, [
  { key: "gochar.intro", label: "What transits (Gochar) are", hasTone: false },
  { key: "gochar.sade_sati", label: "Sade Sati", hasTone: false },
  { key: "gochar.sade_sati.rising", label: "Sade Sati: first phase (Saturn 12th from Moon)", hasTone: false },
  { key: "gochar.sade_sati.peak", label: "Sade Sati: middle phase (Saturn over the Moon)", hasTone: false },
  { key: "gochar.sade_sati.setting", label: "Sade Sati: last phase (Saturn 2nd from Moon)", hasTone: false },
  { key: "gochar.dhaiya.4", label: "Dhaiya: Saturn 4th from the Moon (Kantaka)", hasTone: false },
  { key: "gochar.dhaiya.8", label: "Dhaiya: Saturn 8th from the Moon (Ashtama)", hasTone: false },
  { key: "gochar.varshaphal", label: "Varshaphal (yearly chart)", hasTone: false },
  { key: "gochar.muntha", label: "Muntha", hasTone: false },
  ...(["sun", "moon", "mars", "mercury", "jupiter", "venus", "saturn", "rahu", "ketu"] as GrahaId[]).flatMap((g) =>
    Array.from({ length: 12 }, (_, h) => ({ key: `gochar.${g}.${h + 1}`, label: `Transit: ${g} in house ${h + 1} from the Moon`, hasTone: true })),
  ),
]);

export interface GocharRow {
  graha: GrahaId;
  rashi: number;
  houseFromMoon: number;
  houseFromLagna: number | null;
  supportive: boolean;
  retrograde: boolean;
}

export function gocharAt(chart: BirthChart, at: Date, nodeType: NodeType): GocharRow[] {
  const moonSign = chart.summary.moonRashi;
  const lagnaSign = chart.lagna?.rashi ?? null;
  return grahaPositions(at, nodeType).map((p) => {
    const rashi = rashiOf(p.longitude);
    const h = houseFrom(rashi, moonSign);
    return {
      graha: p.id,
      rashi,
      houseFromMoon: h,
      houseFromLagna: lagnaSign ? houseFrom(rashi, lagnaSign) : null,
      supportive: GOCHAR_GOOD[p.id].includes(h),
      retrograde: p.id !== "rahu" && p.id !== "ketu" && p.speed < 0,
    };
  });
}

interface Interval {
  sign: number;
  start: number;
  end: number;
}

/** The signs a slow point passes through between two times (step scan, then halving to about an hour). */
function signIntervals(lon: (t: Date) => number, startMs: number, endMs: number, stepDays: number): Interval[] {
  const out: Interval[] = [];
  let t = startMs;
  let s = rashiOf(lon(new Date(t)));
  let segStart = startMs;
  while (t < endMs) {
    const n = Math.min(t + stepDays * DAY, endMs);
    const s2 = rashiOf(lon(new Date(n)));
    if (s2 !== s) {
      let lo = t;
      let hi = n;
      while (hi - lo > 3_600_000) {
        const mid = (lo + hi) / 2;
        if (rashiOf(lon(new Date(mid))) === s) lo = mid;
        else hi = mid;
      }
      out.push({ sign: s, start: segStart, end: hi });
      segStart = hi;
      s = s2;
    }
    t = n;
  }
  out.push({ sign: s, start: segStart, end: endMs });
  return out;
}

const iso = (ms: number) => new Date(ms).toISOString();

export interface SaturnSpell {
  kind: "sade_sati" | "dhaiya_4" | "dhaiya_8";
  start: string;
  end: string;
  phases?: Array<{ phase: "rising" | "peak" | "setting"; start: string; end: string }>;
}

/** Sade Sati and Dhaiya spells from birth for `years` years (Saturn's back-and-forth at sign edges is merged). */
export function saturnSpells(chart: BirthChart, years = 100): SaturnSpell[] {
  const birth = Date.parse(chart.birth.utc);
  const moon = chart.summary.moonRashi;
  const ivs = signIntervals((t) => siderealBodyLongitude("saturn", t), birth, birth + years * 365.25 * DAY, 5);
  const out: SaturnSpell[] = [];
  const phaseOf = (h: number) => (h === 12 ? "rising" : h === 1 ? "peak" : h === 2 ? "setting" : null);
  let i = 0;
  while (i < ivs.length) {
    const h = houseFrom(ivs[i].sign, moon);
    if (phaseOf(h)) {
      const phases: NonNullable<SaturnSpell["phases"]> = [];
      let j = i;
      const inSpell = (k: number) => k < ivs.length && phaseOf(houseFrom(ivs[k].sign, moon)) !== null;
      // A short step back out (Saturn retrograde at a sign edge) doesn't end the spell.
      const dip = (k: number) => k + 1 < ivs.length && !inSpell(k) && inSpell(k + 1) && ivs[k].end - ivs[k].start < 300 * DAY;
      while (inSpell(j) || (j > i && dip(j))) {
        if (!inSpell(j)) { j++; continue; }
        const ph = phaseOf(houseFrom(ivs[j].sign, moon))!;
        const last = phases[phases.length - 1];
        if (last && last.phase === ph) last.end = iso(ivs[j].end);
        else phases.push({ phase: ph, start: iso(ivs[j].start), end: iso(ivs[j].end) });
        j++;
      }
      out.push({ kind: "sade_sati", start: iso(ivs[i].start), end: iso(ivs[j - 1].end), phases });
      i = j;
      continue;
    }
    if (h === 4 || h === 8) {
      let j = i;
      while (j + 1 < ivs.length && houseFrom(ivs[j + 1].sign, moon) === h) j++;
      // A short dip back into the 3rd or 7th and out again still belongs to the same spell.
      while (j + 2 < ivs.length && houseFrom(ivs[j + 2].sign, moon) === h && ivs[j + 1].end - ivs[j + 1].start < 300 * DAY) j += 2;
      out.push({ kind: h === 4 ? "dhaiya_4" : "dhaiya_8", start: iso(ivs[i].start), end: iso(ivs[j].end) });
      i = j + 1;
      continue;
    }
    i++;
  }
  return out;
}

export interface SlowTransit {
  graha: "jupiter" | "saturn" | "rahu" | "ketu";
  rashi: number;
  start: string;
  end: string;
  houseFromMoon: number;
  houseFromLagna: number | null;
}

/** Jupiter, Saturn, Rahu and Ketu through the signs from `fromMs` for `years` years. */
export function slowTransits(chart: BirthChart, fromMs: number, years: number, nodeType: NodeType): SlowTransit[] {
  const end = fromMs + years * 365.25 * DAY;
  const moon = chart.summary.moonRashi;
  const lagna = chart.lagna?.rashi ?? null;
  const rahu = (t: Date) => {
    const m = skyMoment(t);
    return norm360(rahuTropicalMeanEquinox(m.time, nodeType) - m.ayanamsha);
  };
  const rows: SlowTransit[] = [];
  const add = (graha: SlowTransit["graha"], ivs: Interval[]) => {
    for (const iv of ivs) {
      rows.push({ graha, rashi: iv.sign, start: iso(iv.start), end: iso(iv.end), houseFromMoon: houseFrom(iv.sign, moon), houseFromLagna: lagna ? houseFrom(iv.sign, lagna) : null });
    }
  };
  add("jupiter", signIntervals((t) => siderealBodyLongitude("jupiter", t), fromMs, end, 3));
  add("saturn", signIntervals((t) => siderealBodyLongitude("saturn", t), fromMs, end, 5));
  const rahuIvs = signIntervals(rahu, fromMs, end, 5);
  add("rahu", rahuIvs);
  add("ketu", rahuIvs.map((iv) => ({ ...iv, sign: ((iv.sign + 5) % 12) + 1 })));
  return rows.sort((a, b) => a.start.localeCompare(b.start) || a.graha.localeCompare(b.graha));
}

// ---- Varshaphal ----

export interface Varshaphal {
  year: number;
  age: number;
  /** The moment the Sun returns to its birth longitude. */
  returnUtc: string;
  chart: BirthChart;
  muntha: { rashi: number; lord: string; houseFromVarshaLagna: number | null };
}

/** Solar return in `year` at a place (by default the birth place). */
export function varshaphal(chart: BirthChart, year: number, place: { latitude: number; longitude: number }, nodeType: NodeType): Varshaphal | null {
  const birth = new Date(chart.birth.utc);
  const natalSun = chart.grahas.find((g) => g.id === "sun")!.longitude;
  const age = year - birth.getUTCFullYear();
  if (age < 0) return null;
  const guess = Date.UTC(year, birth.getUTCMonth(), Math.min(birth.getUTCDate(), 28), birth.getUTCHours());
  let lo = guess - 4 * DAY;
  let hi = guess + 4 * DAY;
  const g = (ms: number) => angleDiff(siderealBodyLongitude("sun", new Date(ms)), natalSun);
  if (g(lo) > 0 || g(hi) < 0) return null;
  while (hi - lo > 1000) {
    const mid = (lo + hi) / 2;
    if (g(mid) < 0) lo = mid;
    else hi = mid;
  }
  const at = new Date(hi);
  const isoAt = at.toISOString();
  const r = buildChart({
    date: isoAt.slice(0, 10),
    time: isoAt.slice(11, 19),
    timeAccuracy: chart.birth.timeAccuracy === "exact" ? "exact" : "approximate",
    timeWindowMinutes: chart.birth.timeAccuracy === "exact" ? undefined : 60,
    latitude: place.latitude,
    longitude: place.longitude,
    utcOffsetMinutes: 0,
    nodeType,
  });
  if (!r.ok) return null;
  const natalLagna = chart.lagna?.rashi ?? null;
  const munthaSign = natalLagna ? ((natalLagna - 1 + age) % 12) + 1 : ((chart.summary.moonRashi - 1 + age) % 12) + 1;
  return {
    year,
    age,
    returnUtc: isoAt,
    chart: r.chart,
    muntha: {
      rashi: munthaSign,
      lord: SIGN_LORD[munthaSign],
      houseFromVarshaLagna: r.chart.lagna ? houseFrom(munthaSign, r.chart.lagna.rashi) : null,
    },
  };
}
