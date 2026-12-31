// -----------------------------------------------------------------------------
// src/services/rail/liveService.ts — Skrim Rail: where is the train now.
//
// Round 5: the timetable estimate (label "timetable_estimate").
// Round 7: riders' places on top: "live_riders" while riders sent places in
// the last 3 minutes, "last_known" for RAIL_LAST_KNOWN_MIN after that (with
// its age), then back to the timetable estimate shifted by the last delay. The train, its stops and its route line
// are kept in memory for a few minutes, since every live view needs them.
// -----------------------------------------------------------------------------
import { cumulativeKm, pointAtKm, type LonLat } from "../../data/rail/geo.js";
import { estimateAt, fillKm, pickRunDate, type Estimate, type EstStop, type RunState } from "../../data/rail/estimate.js";
import { getRoute, getTrain, type RouteRow, type StopRow, type TrainSummary } from "./railService.js";
import { crowdPlace } from "./crowdService.js";
import { delayAt, stopsAroundKm } from "../../data/rail/crowd.js";
import { config } from "../../config.js";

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
const MAX_CACHED = Math.max(500, config.rail.liveMapMaxTrains + 200); // the live map needs all of its trains kept
const cache = new Map<string, { at: number; bundle: TrainBundle | null }>();

export async function trainBundle(number: string, nowMs = Date.now()): Promise<TrainBundle | null> {
  const hit = cache.get(number);
  if (hit && nowMs - hit.at < CACHE_MS) return hit.bundle;
  const t = await getTrain(number);
  let bundle: TrainBundle | null = null;
  if (t) {
    const route = await getRoute(number);
    let line = route && route.points.length > 1 ? (route.points as LonLat[]) : null;
    let stopKm: Array<number | null> = route && route.stopKm.length === t.stops.length ? route.stopKm : t.stops.map((s) => s.km);
    if (!line) {
      // round 7: no route built yet, so join the stations that have a place with straight lines
      const placed = t.stops.map((s, i) => ({ s, i })).filter((x) => x.s.lat !== null && x.s.lon !== null);
      if (placed.length >= 2) {
        line = placed.map((x) => [x.s.lon!, x.s.lat!] as LonLat);
        const c = cumulativeKm(line);
        stopKm = t.stops.map(() => null);
        placed.forEach((x, j) => { stopKm[x.i] = c[j]; });
        stopKm = fillKm(t.stops.map((s) => ({ code: s.code, arr: s.arr, dep: s.dep })), stopKm);
      }
    }
    bundle = {
      train: t.train,
      stops: t.stops,
      route,
      stopKm,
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

/**
 * Round 7: the live view. Riders' combined place when fresh; the last one,
 * labelled "last_known", for a while after; otherwise the timetable estimate
 * (shifted by the last known delay, if any). Expected times always use the
 * best known delay.
 */
export async function liveView(number: string, nowMs = Date.now(), runDate?: string): Promise<LiveView | null | "no_run"> {
  const b = await trainBundle(number, nowMs);
  if (!b) return null;
  const date = runDate ?? pickRunDate(b.est, b.train.runDays, nowMs);
  if (!date) return "no_run";
  const { fresh, last } = await crowdPlace(b.train.number, date, nowMs);
  const crowd = fresh ?? (last && nowMs - last.at <= config.rail.lastKnownMin * 60_000 ? last : null);
  if (!crowd) {
    const lastDelay = last ? delayAt(b.est, b.stopKm, date, last.km, last.at) : null;
    const e = estimateAt(b.est, b.stopKm, date, nowMs, lastDelay ?? 0);
    return viewFromEstimate(b, e, "timetable_estimate", nowMs);
  }
  const delay = delayAt(b.est, b.stopKm, date, crowd.km, crowd.at) ?? 0;
  const e = estimateAt(b.est, b.stopKm, date, nowMs, delay);
  const around = stopsAroundKm(b.stopKm, crowd.km);
  const lastKm = b.stopKm[b.stopKm.length - 1];
  const atEnd = lastKm !== null && around.atStation && around.lastIdx === b.stops.length - 1;
  const label: LiveLabel = fresh ? (fresh.cellOnly ? "cell_based" : "live_riders") : "last_known";
  const view = viewFromEstimate(b, { ...e, state: atEnd ? "arrived" : "running", lastIdx: around.lastIdx, nextIdx: atEnd ? null : around.nextIdx, atStation: around.atStation }, label, nowMs, {
    riders: crowd.riders,
    ageSec: Math.max(0, Math.round((nowMs - crowd.at) / 1000)),
    km: crowd.km,
  });
  return view;
}
