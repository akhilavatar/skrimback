// -----------------------------------------------------------------------------
// src/services/rail/liveMapService.ts — Skrim Rail live-map round 2.
//
// liveMap: every train on the move now, each with its place and where it will
// be MOVE_SEC later, so the app can glide the markers without asking again
// every second. Places come from the same live view as a single train's page:
// riders sharing on board when there are any, else the timetable estimate, and
// the label says which.
//
// networkLines: the lines those trains run on, thinned for a whole-country
// view, and the stations where trains start or end. The app draws these on a
// plain background, so the map needs no base map (and shows no borders).
//
// Both are worked out once for everyone and kept for a few seconds (map) or
// minutes (lines); nothing here is about a person. At most
// RAIL_LIVE_MAP_MAX_TRAINS are sent; `total` says how many are really running.
// -----------------------------------------------------------------------------
import { pool } from "../../db/pool.js";
import { config } from "../../config.js";
import { bearingDeg, haversineKm, simplifyLine, type LonLat } from "../../data/rail/geo.js";
import { DAY_MIN, addDays, istDate, runTimeMs, runsOn } from "../../data/rail/time.js";
import { liveView, trainBundle, placeAtKm, type LiveLabel } from "./liveService.js";
import { estimateAt } from "../../data/rail/estimate.js";

export const MOVE_SEC = 60;
const SNAPSHOT_MS = 15_000;
const INDEX_MS = 5 * 60_000;
const LINES_MS = 10 * 60_000;
const LINE_TOLERANCE_M = 400;
const BATCH = 25;
/** A late train is still on the map this long after its timetable end. */
const LATE_ALLOW_MIN = 6 * 60;

export interface MapTrain {
  number: string;
  name: string;
  type: string | null;
  demo: boolean;
  runDate: string;
  fromName: string;
  toName: string;
  label: LiveLabel;
  lat: number;
  lon: number;
  /** Where it will be `moveSec` later. */
  lat2: number;
  lon2: number;
  bearing: number;
  kmph: number;
  delayMin: number;
  atStation: boolean;
  nextName: string | null;
  nextAtMs: number | null;
}

export interface LiveMap { at: string; moveSec: number; total: number; trains: MapTrain[] }

interface IndexRow { number: string; runDays: number; first: number; last: number; demo: boolean }
let index: { at: number; rows: IndexRow[] } | null = null;
let snapshot: { at: number; value: Promise<LiveMap> } | null = null;
let lines: { at: number; value: Promise<NetworkLines> } | null = null;

export function clearLiveMapCache(): void {
  index = null;
  snapshot = null;
  lines = null;
}

async function trainIndex(nowMs: number): Promise<IndexRow[]> {
  if (index && nowMs - index.at < INDEX_MS) return index.rows;
  const r = await pool.query(
    `SELECT t.number, t.run_days, t.source_id,
            min(coalesce(s.dep_min, s.arr_min)) AS first_min, max(coalesce(s.arr_min, s.dep_min)) AS last_min
       FROM rail_trains t JOIN rail_train_stops s ON s.train_number = t.number
      WHERE t.active GROUP BY t.number, t.run_days, t.source_id ORDER BY t.number`,
  );
  const rows = r.rows
    .filter((x: any) => x.first_min !== null && x.last_min !== null)
    .map((x: any) => ({ number: x.number, runDays: Number(x.run_days), first: x.first_min, last: x.last_min, demo: String(x.source_id ?? "").startsWith("skrim-demo") }));
  index = { at: nowMs, rows };
  return rows;
}

const inWindow = (r: IndexRow, date: string, nowMs: number, lateMin: number) =>
  nowMs >= runTimeMs(date, r.first) && nowMs <= runTimeMs(date, r.last) + lateMin * 60_000;

/** Runs that could be on the move: inside their timetable, or past its end but maybe late. */
function candidateRuns(rows: IndexRow[], nowMs: number): Array<{ row: IndexRow; date: string; due: boolean }> {
  const today = istDate(nowMs);
  const out: Array<{ row: IndexRow; date: string; due: boolean }> = [];
  for (const row of rows) {
    const back = Math.floor((row.last + LATE_ALLOW_MIN) / DAY_MIN);
    for (let d = 0; d <= back; d++) {
      const date = addDays(today, -d);
      if (!runsOn(row.runDays, date)) continue;
      const due = inWindow(row, date, nowMs, 0);
      if (due || inWindow(row, date, nowMs, LATE_ALLOW_MIN)) out.push({ row, date, due });
    }
  }
  return out;
}

const r5 = (n: number) => Math.round(n * 1e5) / 1e5;

async function mapTrain(number: string, demo: boolean, date: string, nowMs: number): Promise<MapTrain | null> {
  const b = await trainBundle(number, nowMs);
  if (!b) return null;
  const v = await liveView(number, nowMs, date);
  if (!v || v === "no_run" || v.state !== "running" || v.km === null || v.lat === null || v.lon === null) return null;
  // How far the timetable (with the known delay) moves it in the next minute.
  const now = estimateAt(b.est, b.stopKm, date, nowMs, v.delayMin);
  const soon = estimateAt(b.est, b.stopKm, date, nowMs + MOVE_SEC * 1000, v.delayMin);
  const ahead = v.label === "last_known" || now.km === null || soon.km === null ? 0 : Math.max(0, soon.km - now.km);
  const there = placeAtKm(b, v.km + ahead) ?? { lat: v.lat, lon: v.lon };
  // The direction is taken over a longer piece of line, so a standing train still points along it.
  const end = b.stopKm[b.stopKm.length - 1] ?? v.km;
  const a = placeAtKm(b, Math.max(0, v.km - 0.5));
  const c = placeAtKm(b, Math.min(end, v.km + 0.5));
  const next = v.nextCode ? b.stops.findIndex((s, i) => s.code === v.nextCode && i >= b.stops.findIndex((x) => x.code === v.lastCode)) : -1;
  return {
    number,
    name: b.train.name,
    type: b.train.type,
    demo,
    runDate: date,
    fromName: b.train.fromName ?? b.train.fromCode,
    toName: b.train.toName ?? b.train.toCode,
    label: v.label,
    lat: v.lat,
    lon: v.lon,
    lat2: r5(there.lat),
    lon2: r5(there.lon),
    bearing: a && c ? Math.round(bearingDeg([a.lon, a.lat], [c.lon, c.lat])) : 0,
    kmph: Math.round((ahead / MOVE_SEC) * 3600),
    delayMin: v.delayMin,
    atStation: v.atStation,
    nextName: next >= 0 ? b.stops[next].name : null,
    nextAtMs: next >= 0 ? (v.etas[next]?.arrMs ?? v.etas[next]?.depMs ?? null) : null,
  };
}

async function buildMap(nowMs: number): Promise<LiveMap> {
  const runs = candidateRuns(await trainIndex(nowMs), nowMs);
  // Runs inside their timetable first; a run past its end only shows if riders prove it's still going.
  const due = runs.filter((r) => r.due);
  const maybe = runs.filter((r) => !r.due);
  const max = config.rail.liveMapMaxTrains;
  const picked = [...due.slice(0, max), ...maybe.slice(0, Math.max(0, max - due.length))];
  const trains: MapTrain[] = [];
  for (let i = 0; i < picked.length; i += BATCH) {
    const part = await Promise.all(picked.slice(i, i + BATCH).map((r) => mapTrain(r.row.number, r.row.demo, r.date, nowMs)));
    for (const t of part) if (t) trains.push(t);
  }
  return { at: new Date(nowMs).toISOString(), moveSec: MOVE_SEC, total: Math.max(due.length, trains.length), trains };
}

/** Every train on the move now (shared by everyone for 15 seconds). */
export function liveMap(nowMs = Date.now()): Promise<LiveMap> {
  if (snapshot && Math.abs(nowMs - snapshot.at) < SNAPSHOT_MS) return snapshot.value;
  const value = buildMap(nowMs);
  const mine = { at: nowMs, value };
  snapshot = mine;
  value.catch(() => { if (snapshot === mine) snapshot = null; });
  return value;
}

export interface NetworkLines {
  lines: LonLat[][];
  /** Stations where a train starts or ends, busiest first. */
  hubs: Array<{ code: string; name: string; lat: number; lon: number; trains: number }>;
}

async function buildLines(): Promise<NetworkLines> {
  const r = await pool.query(
    `SELECT r.points FROM rail_routes r JOIN rail_trains t ON t.number = r.train_number AND t.active
      ORDER BY r.length_km DESC, r.train_number LIMIT $1`,
    [config.rail.liveMapMaxLines],
  );
  // The same line is used by many trains (and in both directions): draw each piece once.
  const seen = new Set<string>();
  const out: LonLat[][] = [];
  const cell = (p: LonLat) => `${p[0].toFixed(2)},${p[1].toFixed(2)}`;
  for (const row of r.rows as Array<{ points: LonLat[] }>) {
    const pts = simplifyLine(row.points, LINE_TOLERANCE_M);
    let run: LonLat[] = [];
    for (let i = 0; i + 1 < pts.length; i++) {
      const a = cell(pts[i]);
      const b = cell(pts[i + 1]);
      const key = a < b ? `${a}|${b}` : `${b}|${a}`;
      if (seen.has(key)) {
        if (run.length > 1) out.push(run);
        run = [];
        continue;
      }
      seen.add(key);
      if (run.length === 0) run.push(pts[i]);
      run.push(pts[i + 1]);
    }
    if (run.length > 1) out.push(run);
  }
  const h = await pool.query(
    `SELECT s.code, s.name, s.lat, s.lon, count(*)::int AS n
       FROM rail_trains t CROSS JOIN LATERAL (VALUES (t.from_code), (t.to_code)) e(code)
       JOIN rail_stations s ON s.code = e.code
      WHERE t.active AND s.lat IS NOT NULL AND s.lon IS NOT NULL
      GROUP BY s.code, s.name, s.lat, s.lon ORDER BY n DESC, s.name LIMIT 120`,
  );
  // Neighbouring stations of one city (Secunderabad and Hyderabad) don't both need a name at country zoom.
  const hubs: NetworkLines["hubs"] = [];
  for (const x of h.rows as any[]) {
    if (hubs.some((k) => haversineKm([k.lon, k.lat], [x.lon, x.lat]) < 12)) continue;
    hubs.push({ code: x.code, name: x.name, lat: x.lat, lon: x.lon, trains: x.n });
  }
  return { lines: out, hubs };
}

export function networkLines(nowMs = Date.now()): Promise<NetworkLines> {
  if (lines && nowMs - lines.at < LINES_MS) return lines.value;
  const value = buildLines();
  const mine = { at: nowMs, value };
  lines = mine;
  value.catch(() => { if (lines === mine) lines = null; });
  return value;
}
