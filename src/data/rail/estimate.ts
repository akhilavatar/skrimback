// Copy of skrimfront src/lib/rail (Skrim Rail shared rules), kept the same in both repos. Re-copy when one changes.
/**
 * Skrim Rail — where a train should be by its timetable.
 *
 * With no riders on board this is all we know, so the app labels it
 * TIMETABLE ESTIMATE and never draws it as an exact place. A known delay
 * (from riders, round 7) shifts every later time by that many minutes.
 * The same code runs offline in the app (round 15).
 */
import { DAY_MIN, addDays, istDate, runTimeMs, runsOn } from './time.js';

export interface EstStop {
  code: string;
  arr: number | null;
  dep: number | null;
}

export type RunState = 'not_started' | 'running' | 'arrived';

export interface Estimate {
  runDate: string;
  state: RunState;
  /** Km along the route (stop km list given), or null when the stops have no km. */
  km: number | null;
  /** The last stop reached (at it, or left it). -1 before the start. */
  lastIdx: number;
  /** True while the train should be standing at stops[lastIdx]. */
  atStation: boolean;
  /** The next stop ahead, or null after the end. */
  nextIdx: number | null;
  delayMin: number;
  /** Expected times (epoch ms) per stop, timetable plus delay. */
  etas: Array<{ arrMs: number | null; depMs: number | null }>;
  /** 0 at the start, 1 at the end, by time. */
  progress: number;
}

const firstTime = (stops: EstStop[]) => stops[0].dep ?? stops[0].arr ?? 0;
const lastTime = (stops: EstStop[]) => stops[stops.length - 1].arr ?? stops[stops.length - 1].dep ?? firstTime(stops);

/** How many calendar days a run spans (1 for a same-day train). */
export function spanDays(stops: EstStop[]): number {
  return Math.floor(lastTime(stops) / DAY_MIN) + 1;
}

/**
 * The run that matters now: one on the move, else the next to start (today
 * or tomorrow), else the one that finished most recently. Null if the train
 * runs on none of those days.
 */
export function pickRunDate(stops: EstStop[], runDays: number, nowMs: number, delayMin = 0): string | null {
  if (stops.length < 2) return null;
  const today = istDate(nowMs);
  const back = spanDays(stops) + 1;
  let running: string | null = null;
  let upcoming: string | null = null;
  let finished: { date: string; end: number } | null = null;
  for (let d = -1; d <= back; d++) {
    const date = addDays(today, -d);
    if (!runsOn(runDays, date)) continue;
    const start = runTimeMs(date, firstTime(stops));
    const end = runTimeMs(date, lastTime(stops)) + delayMin * 60_000;
    if (start <= nowMs && nowMs <= end) {
      if (!running || start > runTimeMs(running, firstTime(stops))) running = date;
    } else if (start > nowMs) {
      if (!upcoming || start < runTimeMs(upcoming, firstTime(stops))) upcoming = date;
    } else if (!finished || end > finished.end) {
      finished = { date, end };
    }
  }
  if (running) return running;
  // a train that finished in the last two hours still shows as arrived before the next run is shown
  if (finished && nowMs - finished.end < 2 * 3_600_000) return finished.date;
  return upcoming ?? finished?.date ?? null;
}

/** Fills km for stops that have none, by sharing out the gap between neighbours by time. */
export function fillKm(stops: EstStop[], km: Array<number | null>): Array<number | null> {
  const out = km.slice();
  for (let i = 0; i < out.length; i++) {
    if (out[i] !== null) continue;
    let lo = i - 1;
    while (lo >= 0 && out[lo] === null) lo--;
    let hi = i + 1;
    while (hi < out.length && out[hi] === null) hi++;
    if (lo < 0 || hi >= out.length) continue;
    const tLo = stops[lo].dep ?? stops[lo].arr;
    const tHi = stops[hi].arr ?? stops[hi].dep;
    const tI = stops[i].arr ?? stops[i].dep;
    const f = tLo !== null && tHi !== null && tI !== null && tHi > tLo ? (tI - tLo) / (tHi - tLo) : (i - lo) / (hi - lo);
    out[i] = out[lo]! + (out[hi]! - out[lo]!) * Math.max(0, Math.min(1, f));
  }
  return out;
}

export function estimateAt(stops: EstStop[], kmByStop: Array<number | null>, runDate: string, nowMs: number, delayMin = 0): Estimate {
  const shift = delayMin * 60_000;
  const etas = stops.map((s) => ({
    arrMs: s.arr === null ? null : runTimeMs(runDate, s.arr) + shift,
    depMs: s.dep === null ? null : runTimeMs(runDate, s.dep) + shift,
  }));
  const km = fillKm(stops, kmByStop);
  const n = stops.length;
  const startMs = etas[0].depMs ?? etas[0].arrMs!;
  const endMs = etas[n - 1].arrMs ?? etas[n - 1].depMs!;
  const progress = endMs > startMs ? Math.max(0, Math.min(1, (nowMs - startMs) / (endMs - startMs))) : 0;
  const base = { runDate, delayMin, etas, progress };

  if (nowMs < startMs) {
    return { ...base, state: 'not_started', km: km[0], lastIdx: -1, atStation: true, nextIdx: 0 };
  }
  if (nowMs >= endMs) {
    return { ...base, state: 'arrived', km: km[n - 1], lastIdx: n - 1, atStation: true, nextIdx: null };
  }
  for (let i = 0; i < n; i++) {
    const a = etas[i].arrMs ?? etas[i].depMs!;
    const d = etas[i].depMs ?? etas[i].arrMs!;
    if (nowMs >= a && nowMs <= d) {
      return { ...base, state: 'running', km: km[i], lastIdx: i, atStation: true, nextIdx: i + 1 < n ? i + 1 : null };
    }
    if (i + 1 < n) {
      const nextA = etas[i + 1].arrMs ?? etas[i + 1].depMs!;
      if (nowMs > d && nowMs < nextA) {
        const f = nextA > d ? (nowMs - d) / (nextA - d) : 0;
        const k = km[i] !== null && km[i + 1] !== null ? km[i]! + (km[i + 1]! - km[i]!) * f : null;
        return { ...base, state: 'running', km: k, lastIdx: i, atStation: false, nextIdx: i + 1 };
      }
    }
  }
  return { ...base, state: 'running', km: null, lastIdx: 0, atStation: false, nextIdx: 1 };
}

/**
 * Round 7: when does the timetable put the train at this km? Running minutes
 * on the run date, as a range (a stop's arrival to departure when the km is
 * at a stop), or null when it's off the end or the stops have no km.
 */
export function scheduledAtKm(stops: EstStop[], kmByStop: Array<number | null>, atKm: number, stopRadiusKm = 0.4): { from: number; to: number } | null {
  const km = fillKm(stops, kmByStop);
  for (let i = 0; i < stops.length; i++) {
    if (km[i] === null) continue;
    if (Math.abs(atKm - km[i]!) <= stopRadiusKm) {
      const a = stops[i].arr ?? stops[i].dep;
      const d = stops[i].dep ?? stops[i].arr;
      if (a === null || d === null) return null;
      return { from: a, to: d };
    }
  }
  for (let i = 0; i + 1 < stops.length; i++) {
    const k0 = km[i];
    const k1 = km[i + 1];
    if (k0 === null || k1 === null || atKm < k0 || atKm > k1 || k1 <= k0) continue;
    const d = stops[i].dep ?? stops[i].arr;
    const a = stops[i + 1].arr ?? stops[i + 1].dep;
    if (d === null || a === null) return null;
    const t = d + ((atKm - k0) / (k1 - k0)) * (a - d);
    return { from: t, to: t };
  }
  return null;
}
