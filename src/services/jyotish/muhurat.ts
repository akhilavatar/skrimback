// -----------------------------------------------------------------------------
// Jyotish Mitra round 13 — Muhurat finder.
//
// For an event (marriage, housewarming, vehicle, business, naming, travel,
// property, or a general good start) and a run of days at a place, it finds
// the time windows where:
//   - the weekday suits the event
//   - the Tithi is not Rikta (4th, 9th, 14th) or Amavasya
//   - the Nakshatra is one the event's tradition prefers
//   - the Choghadiya is good (Amrit, Shubh, Labh; Char too for travel and
//     vehicles)
//   - it is outside Rahu Kalam, Yamaganda, Gulika, Durmuhurta and Bhadra
//     (Vishti Karana)
//   - for marriage and housewarming, not in Kharmas or Chaturmas, and with
//     Jupiter and Venus not combust
//   - for each person given, Tarabala and Chandrabala are good
// Windows shorter than 24 minutes are dropped. Each window carries the Lagna
// rising at its start. The tables are a first version for the astrologer.
// -----------------------------------------------------------------------------
import { angleDiff, siderealBodyLongitude } from "./astro.js";
import type { BirthChart } from "./chartService.js";
import { COMBUST_DEG } from "./chartService.js";
import { dailyPanchang, personalDay, type DailyPanchang, type PanchangPlace } from "./panchang.js";
import { registerCatalogEntries } from "./textCatalog.js";

export const MUHURAT_EVENTS = ["marriage", "griha_pravesh", "vehicle", "business", "namkaran", "travel", "property", "general"] as const;
export type MuhuratEvent = (typeof MUHURAT_EVENTS)[number];

/** Preferred Nakshatras (1-based) for each event. */
const GOOD_NAK: Record<MuhuratEvent, number[]> = {
  marriage: [4, 5, 10, 12, 13, 15, 17, 19, 21, 26, 27],
  griha_pravesh: [4, 5, 12, 14, 17, 21, 23, 24, 26, 27],
  vehicle: [1, 4, 5, 7, 8, 13, 14, 15, 17, 22, 23, 24, 27],
  business: [1, 4, 8, 12, 13, 14, 17, 21, 26, 27],
  namkaran: [1, 4, 5, 7, 8, 12, 13, 14, 15, 17, 21, 22, 23, 24, 26, 27],
  travel: [1, 5, 7, 8, 13, 17, 22, 23, 27],
  property: [4, 5, 12, 14, 17, 21, 23, 24, 26, 27],
  general: [1, 4, 5, 7, 8, 12, 13, 14, 15, 17, 21, 22, 23, 24, 26, 27],
};
/** Weekdays (0 = Sunday) that suit the event. */
const GOOD_DAYS: Record<MuhuratEvent, number[]> = {
  marriage: [1, 3, 4, 5],
  griha_pravesh: [1, 3, 4, 5, 6],
  vehicle: [1, 3, 4, 5],
  business: [3, 4, 5],
  namkaran: [1, 3, 4, 5],
  travel: [1, 3, 4, 5],
  property: [1, 3, 4, 5, 6],
  general: [1, 3, 4, 5],
};
/** Rikta Tithis (4, 9, 14 of each half) and Amavasya, as 1–30. */
const BAD_TITHI = new Set([4, 9, 14, 19, 24, 29, 30]);
const NIGHT_OK = new Set<MuhuratEvent>(["marriage", "travel"]);
const CHAR_OK = new Set<MuhuratEvent>(["travel", "vehicle"]);
const STRICT = new Set<MuhuratEvent>(["marriage", "griha_pravesh"]);
/** Fixed signs are preferred for things meant to last. */
const FIXED_LAGNA_PREFERRED = new Set<MuhuratEvent>(["griha_pravesh", "property", "business"]);

registerCatalogEntries({ id: "muhurat", label: "Muhurat" }, [
  { key: "muhurat.intro", label: "How the Muhurat finder works", hasTone: false },
  ...MUHURAT_EVENTS.map((e) => ({ key: `muhurat.${e}`, label: `Muhurat for ${e.replace("_", " ")}`, hasTone: false })),
  { key: "muhurat.kharmas", label: "Kharmas (Sun in Dhanu or Meena)", hasTone: false },
  { key: "muhurat.chaturmas", label: "Chaturmas", hasTone: false },
  { key: "muhurat.bhadra", label: "Bhadra (Vishti Karana)", hasTone: false },
]);

type Iv = [number, number];
const ms = (iso: string | null | undefined, fallback: number) => (iso ? Date.parse(iso) : fallback);

function intersect(a: Iv[], b: Iv[]): Iv[] {
  const out: Iv[] = [];
  for (const [s1, e1] of a) for (const [s2, e2] of b) {
    const s = Math.max(s1, s2);
    const e = Math.min(e1, e2);
    if (e > s) out.push([s, e]);
  }
  return out.sort((x, y) => x[0] - y[0]);
}
function subtract(a: Iv[], bad: Iv[]): Iv[] {
  let cur = a;
  for (const [bs, be] of bad) {
    const next: Iv[] = [];
    for (const [s, e] of cur) {
      if (be <= s || bs >= e) next.push([s, e]);
      else {
        if (bs > s) next.push([s, bs]);
        if (be < e) next.push([be, e]);
      }
    }
    cur = next;
  }
  return cur;
}

/** Turn a list of limbs with end times into intervals over [from, to). */
function limbIntervals<T extends { end: string | null }>(limbs: T[], from: number, to: number, keep: (l: T) => boolean): Iv[] {
  const out: Iv[] = [];
  let start = from;
  for (const l of limbs) {
    const end = Math.min(ms(l.end, to), to);
    if (keep(l) && end > start) out.push([start, end]);
    start = end;
    if (start >= to) break;
  }
  return out;
}

export interface MuhuratWindow {
  start: string;
  end: string;
  lagna: number | null;
  fixedLagna: boolean;
  choghadiya: string;
}

export interface MuhuratDay {
  date: string;
  weekday: string;
  tithi: string;
  nakshatra: string;
  windows: MuhuratWindow[];
}

export interface MuhuratResult {
  event: MuhuratEvent;
  days: MuhuratDay[];
  skipped: Array<{ date: string; why: string }>;
  notes: string[];
}

function combust(planet: "jupiter" | "venus", t: Date): boolean {
  const d = Math.abs(angleDiff(siderealBodyLongitude(planet, t), siderealBodyLongitude("sun", t)));
  return d < COMBUST_DEG[planet]![0];
}

function inChaturmas(p: DailyPanchang): boolean {
  const m = p.month?.amanta;
  const t = p.tithi[0].number;
  if (!m) return false;
  if (m === "Shravana" || m === "Bhadrapada" || m === "Ashwin") return true;
  if (m === "Ashadha") return t >= 11;
  if (m === "Kartika") return t < 11;
  return false;
}

export function findMuhurat(event: MuhuratEvent, fromDate: string, days: number, place: PanchangPlace, people: BirthChart[] = []): MuhuratResult {
  const out: MuhuratDay[] = [];
  const skipped: MuhuratResult["skipped"] = [];
  const start = Date.parse(`${fromDate}T12:00:00Z`);
  for (let i = 0; i < days; i++) {
    const date = new Date(start + i * 86_400_000).toISOString().slice(0, 10);
    const r = dailyPanchang(date, place, { full: true });
    if (!r.ok || !r.panchang.timings || !r.panchang.choghadiya) continue;
    const p = r.panchang;
    const chog = r.panchang.choghadiya;
    const t = r.panchang.timings;
    const rise = Date.parse(p.sunrise);
    const set = ms(p.sunset, rise + 12 * 3_600_000);
    const next = ms(p.nextSunrise, rise + 24 * 3_600_000);
    if (!GOOD_DAYS[event].includes(p.weekday.index)) {
      skipped.push({ date, why: `${p.weekday.english} is not used for this` });
      continue;
    }
    if (STRICT.has(event)) {
      if (p.sunRashi === 9 || p.sunRashi === 12) {
        skipped.push({ date, why: "Kharmas (Sun in Dhanu or Meena)" });
        continue;
      }
      if (inChaturmas(p)) {
        skipped.push({ date, why: "Chaturmas" });
        continue;
      }
      const noon = new Date((rise + set) / 2);
      if (event === "marriage" && (combust("jupiter", noon) || combust("venus", noon))) {
        skipped.push({ date, why: "Jupiter or Venus is combust" });
        continue;
      }
    }
    const end = NIGHT_OK.has(event) ? next : set;
    const goodChog = new Set(["Amrit", "Shubh", "Labh", ...(CHAR_OK.has(event) ? ["Char"] : [])]);
    let windows: Iv[] = chog.filter((c) => goodChog.has(c.name) && (c.isDay || NIGHT_OK.has(event))).map((c) => [Date.parse(c.start), Date.parse(c.end)] as Iv);
    windows = intersect(windows, limbIntervals(p.tithi, rise, end, (t) => !BAD_TITHI.has(t.number)));
    windows = intersect(windows, limbIntervals(p.nakshatra, rise, end, (n) => GOOD_NAK[event].includes(n.number)));
    for (const person of people) {
      const pd = personalDay(p, person.summary.birthNakshatra, person.summary.moonRashi);
      windows = intersect(windows, limbIntervals(pd.tarabala, rise, end, (t) => t.quality === "good"));
      windows = intersect(windows, limbIntervals(pd.chandrabala, rise, end, (c) => c.quality === "good"));
    }
    const bad: Iv[] = [t.rahuKalam, t.yamaganda, t.gulikaKalam, ...t.durmuhurta].map((w) => [Date.parse(w.start), Date.parse(w.end)] as Iv);
    bad.push(...limbIntervals(p.karana, rise, end, (k) => k.name === "Vishti"));
    windows = subtract(windows, bad).filter(([s, e]) => e - s >= 24 * 60_000);
    if (!windows.length) {
      skipped.push({ date, why: "No time that day meets every rule" });
      continue;
    }
    const lagnaAt = (msAt: number) => p.lagna?.find((l) => Date.parse(l.start) <= msAt && Date.parse(l.end) > msAt)?.rashi ?? null;
    const chogAt = (msAt: number) => chog.find((c) => Date.parse(c.start) <= msAt && Date.parse(c.end) > msAt)?.name ?? "";
    out.push({
      date,
      weekday: p.weekday.english,
      tithi: `${p.tithi[0].paksha === "shukla" ? "Shukla" : "Krishna"} ${p.tithi[0].name}`,
      nakshatra: p.nakshatra[0].name,
      windows: windows.map(([s, e]) => {
        const lagna = lagnaAt(s);
        return { start: new Date(s).toISOString(), end: new Date(e).toISOString(), lagna, fixedLagna: !!lagna && [2, 5, 8, 11].includes(lagna), choghadiya: chogAt(s) };
      }),
    });
  }
  return {
    event,
    days: out,
    skipped,
    notes: [
      "A Muhurat finder narrows the choice; for a wedding or housewarming, please confirm the final time with your family astrologer.",
      ...(FIXED_LAGNA_PREFERRED.has(event) ? ["Windows that start in a fixed Lagna (Vrishabha, Simha, Vrishchika, Kumbha) are traditionally preferred for this."] : []),
      "Nakshatra and weekday lists are a first version for the astrologer to confirm.",
    ],
  };
}
