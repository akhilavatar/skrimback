// -----------------------------------------------------------------------------
// src/services/rail/liveService.ts — Skrim Rail: where is the train now.
//
// Round 5: the timetable estimate only (label "timetable_estimate"). Round 7
// puts riders' places on top of it. The train, its stops and its route line
// are kept in memory for a few minutes, since every live view needs them.
// -----------------------------------------------------------------------------
import { cumulativeKm, pointAtKm, type LonLat } from "../../data/rail/geo.js";
import { estimateAt, pickRunDate, type Estimate, type EstStop, type RunState } from "../../data/rail/estimate.js";
import { getRoute, getTrain, type RouteRow, type StopRow, type TrainSummary } from "./railService.js";

export type LiveLabel = "timetable_estimate" | "live_riders" | "last_known" | "cell_based";

export interface LiveView {
  trainNumber: string;
  runDate: string;
  state: RunState;
  label: LiveLabel;
  km: number | null;
  lat: number | null;
  lon: number | null;
  lastCode: string | null;
  nextCode: string | null;
  atStation: boolean;
  delayMin: number;
  /** Riders whose places are in this view (round 7); 0 for the timetable estimate. */
  riders: number;
  /** Seconds since the newest rider place used; null for the timetable estimate. */
  ageSec: number | null;
  progress: number;
  etas: Array<{ code: string; arrMs: number | null; depMs: number | null }>;
  computedAt: string;
}

export interface TrainBundle {
  train: TrainSummary;
  stops: StopRow[];
  route: RouteRow | null;
  /** Km along the route per stop (route stop km, else timetable km). */
  stopKm: Array<number | null>;
  line: LonLat[] | null;
  cum: number[] | null;
  est: EstStop[];
}

const CACHE_MS = 5 * 60_000;
const MAX_CACHED = 500;
const cache = new Map<string, { at: number; bundle: TrainBundle | null }>();

export async function trainBundle(number: string, nowMs = Date.now()): Promise<TrainBundle | null> {
  const hit = cache.get(number);
  if (hit && nowMs - hit.at < CACHE_MS) return hit.bundle;
  const t = await getTrain(number);
  let bundle: TrainBundle | null = null;
  if (t) {
    const route = await getRoute(number);
    const line = route && route.points.length > 1 ? (route.points as LonLat[]) : null;
    const routeKm = route && route.stopKm.length === t.stops.length ? route.stopKm : null;
    bundle = {
      train: t.train,
      stops: t.stops,
      route,
      stopKm: routeKm ?? t.stops.map((s) => s.km),
      line,
      cum: line ? cumulativeKm(line) : null,
      est: t.stops.map((s) => ({ code: s.code, arr: s.arr, dep: s.dep })),
    };
  }
  if (cache.size >= MAX_CACHED) cache.delete(cache.keys().next().value as string);
  cache.set(number, { at: nowMs, bundle });
  return bundle;
}

/** Forget cached trains (after an import or an admin correction). */
export function clearTrainCache(number?: string): void {
  if (number) cache.delete(number);
  else cache.clear();
}

/** A map place for a km: on the route line, else between the two stops' places. */
export function placeAtKm(b: TrainBundle, km: number | null): { lat: number; lon: number } | null {
  if (km === null) return null;
  if (b.line && b.cum) {
    const p = pointAtKm(b.line, b.cum, km);
    return { lon: p[0], lat: p[1] };
  }
  for (let i = 0; i + 1 < b.stops.length; i++) {
    const k0 = b.stopKm[i];
    const k1 = b.stopKm[i + 1];
    const a = b.stops[i];
    const c = b.stops[i + 1];
    if (k0 === null || k1 === null || km < k0 || km > k1 || a.lat === null || a.lon === null || c.lat === null || c.lon === null) continue;
    const f = k1 > k0 ? (km - k0) / (k1 - k0) : 0;
    return { lat: a.lat + (c.lat - a.lat) * f, lon: a.lon + (c.lon - a.lon) * f };
  }
  return null;
}

export function viewFromEstimate(b: TrainBundle, e: Estimate, label: LiveLabel, nowMs: number, extra: { riders?: number; ageSec?: number | null; km?: number | null } = {}): LiveView {
  const km = extra.km !== undefined ? extra.km : e.km;
  const place = placeAtKm(b, km);
  return {
    trainNumber: b.train.number,
    runDate: e.runDate,
    state: e.state,
    label,
    km: km === null ? null : Math.round(km * 100) / 100,
    lat: place ? Math.round(place.lat * 1e5) / 1e5 : null,
    lon: place ? Math.round(place.lon * 1e5) / 1e5 : null,
    lastCode: e.lastIdx >= 0 ? b.stops[e.lastIdx].code : null,
    nextCode: e.nextIdx !== null ? b.stops[e.nextIdx].code : null,
    atStation: e.atStation,
    delayMin: e.delayMin,
    riders: extra.riders ?? 0,
    ageSec: extra.ageSec ?? null,
    progress: Math.round(e.progress * 1000) / 1000,
    etas: e.etas.map((x, i) => ({ code: b.stops[i].code, arrMs: x.arrMs, depMs: x.depMs })),
    computedAt: new Date(nowMs).toISOString(),
  };
}

/** Round 5: the timetable estimate for a run (today's best run when no date is given). */
export async function timetableView(number: string, nowMs = Date.now(), runDate?: string): Promise<LiveView | null | "no_run"> {
  const b = await trainBundle(number, nowMs);
  if (!b) return null;
  const date = runDate ?? pickRunDate(b.est, b.train.runDays, nowMs);
  if (!date) return "no_run";
  const e = estimateAt(b.est, b.stopKm, date, nowMs, 0);
  return viewFromEstimate(b, e, "timetable_estimate", nowMs);
}
