// -----------------------------------------------------------------------------
// src/services/rail/railService.ts — Skrim Rail: reading the timetable.
//
// Round 3: search, one train with its stops, one station with the trains
// that call there, and the data sources (for the "About data" screen).
// -----------------------------------------------------------------------------
import { config } from "../../config.js";
import { pool } from "../../db/pool.js";
import { RAIL_DEMO_MAIN_STATION, RAIL_DEMO_MAIN_TRAIN } from "./demoNetwork.js";

export interface TrainSummary {
  number: string;
  name: string;
  type: string | null;
  runDays: number;
  runDaysChecked: boolean;
  fromCode: string;
  toCode: string;
  fromName: string | null;
  toName: string | null;
  /** Live-map round 1: made-up demo train (local testing only); the app marks it "Demo". */
  demo: boolean;
  /** "2017-11" when this train's timetable is old enough to warn about, else null. */
  oldSince: string | null;
}

export interface StopRow {
  seq: number;
  code: string;
  name: string;
  arr: number | null;
  dep: number | null;
  km: number | null;
  lat: number | null;
  lon: number | null;
  /** Live-map round 1: the name in other scripts, for the 3D name boards. */
  altNames: string[];
}

export interface StationRow {
  code: string;
  name: string;
  state: string | null;
  zone: string | null;
  lat: number | null;
  lon: number | null;
  altNames: string[];
  demo: boolean;
}

/** Every demo data source's id starts with this (demoData.ts, demoNetwork.ts). */
const DEMO_SOURCE_PREFIX = "skrim-demo";
const isDemo = (sourceId: unknown) => String(sourceId ?? "").startsWith(DEMO_SOURCE_PREFIX);

/** The source's "YYYY-MM" when it is more than RAIL_OLD_DATA_MONTHS old. */
export function oldSince(version: unknown, nowMs = Date.now()): string | null {
  const m = /^(\d{4})-(\d{2})/.exec(String(version ?? ""));
  if (!m) return null;
  const now = new Date(nowMs);
  const age = (now.getUTCFullYear() - Number(m[1])) * 12 + (now.getUTCMonth() + 1 - Number(m[2]));
  return age > config.rail.oldDataMonths ? `${m[1]}-${m[2]}` : null;
}

export const TRAIN_SELECT = `SELECT t.number, t.name, t.train_type, t.run_days, t.run_days_checked, t.from_code, t.to_code, t.source_id,
       fs.name AS from_name, ts.name AS to_name, ds.version AS source_version
  FROM rail_trains t
  LEFT JOIN rail_data_sources ds ON ds.id = t.source_id
  LEFT JOIN rail_stations fs ON fs.code = t.from_code
  LEFT JOIN rail_stations ts ON ts.code = t.to_code`;

export function mapTrain(r: any): TrainSummary {
  return {
    number: r.number,
    name: r.name,
    type: r.train_type ?? null,
    runDays: Number(r.run_days),
    runDaysChecked: !!r.run_days_checked,
    fromCode: r.from_code,
    toCode: r.to_code,
    fromName: r.from_name ?? null,
    toName: r.to_name ?? null,
    demo: isDemo(r.source_id),
    oldSince: isDemo(r.source_id) ? null : oldSince(r.source_version),
  };
}

export function mapStation(r: any): StationRow {
  return { code: r.code, name: r.name, state: r.state ?? null, zone: r.zone ?? null, lat: r.lat ?? null, lon: r.lon ?? null, altNames: r.alt_names ?? [], demo: isDemo(r.source_id) };
}

/** Trains by number (starts with) or name (contains); stations by code (starts with) or name (starts with, or any word). */
export async function searchRail(q: string, limit = 20): Promise<{ trains: TrainSummary[]; stations: StationRow[] }> {
  const up = q.toUpperCase();
  const low = q.toLowerCase();
  const trains = await pool.query(
    `${TRAIN_SELECT}
      WHERE t.active AND (t.number LIKE $1 || '%' OR lower(t.name) LIKE '%' || $2 || '%')
      ORDER BY (t.number = $1) DESC, (t.number LIKE $1 || '%') DESC, t.number
      LIMIT $3`,
    [up, low, limit],
  );
  const stations = await pool.query(
    `SELECT code, name, state, zone, lat, lon, alt_names, source_id FROM rail_stations
      WHERE code LIKE $1 || '%' OR lower(name) LIKE $2 || '%' OR lower(name) LIKE '% ' || $2 || '%'
         OR EXISTS (SELECT 1 FROM unnest(alt_names) a WHERE lower(a) LIKE $2 || '%')
      ORDER BY (code = $1) DESC, (lower(name) LIKE $2 || '%') DESC, name
      LIMIT $3`,
    [up, low, limit],
  );
  return { trains: trains.rows.map(mapTrain), stations: stations.rows.map(mapStation) };
}

export async function getTrain(number: string): Promise<{ train: TrainSummary; stops: StopRow[] } | null> {
  const t = await pool.query(`${TRAIN_SELECT} WHERE t.number = $1 AND t.active`, [number]);
  if (t.rowCount === 0) return null;
  const stops = await pool.query(
    // round 12: an admin's correction replaces the stop's times while it still names the same station
    `SELECT s.seq, s.station_code AS code, coalesce(st.name, s.station_code) AS name,
            CASE WHEN o.seq IS NULL THEN s.arr_min ELSE o.arr_min END AS arr_min,
            CASE WHEN o.seq IS NULL THEN s.dep_min ELSE o.dep_min END AS dep_min,
            s.km, st.lat, st.lon, st.alt_names
       FROM rail_train_stops s
       LEFT JOIN rail_stations st ON st.code = s.station_code
       LEFT JOIN rail_stop_overrides o ON o.train_number = s.train_number AND o.seq = s.seq AND o.station_code = s.station_code
      WHERE s.train_number = $1 ORDER BY s.seq`,
    [number],
  );
  return {
    train: mapTrain(t.rows[0]),
    stops: stops.rows.map((r: any) => ({ seq: r.seq, code: r.code, name: r.name, arr: r.arr_min, dep: r.dep_min, km: r.km, lat: r.lat, lon: r.lon, altNames: r.alt_names ?? [] })),
  };
}

export interface StationTrain {
  number: string;
  name: string;
  runDays: number;
  seq: number;
  arr: number | null;
  dep: number | null;
  fromCode: string;
  toCode: string;
}

export async function getStation(code: string, limit = 400): Promise<{ station: StationRow; trains: StationTrain[] } | null> {
  const s = await pool.query(`SELECT code, name, state, zone, lat, lon, alt_names, source_id FROM rail_stations WHERE code = $1`, [code]);
  if (s.rowCount === 0) return null;
  const trains = await pool.query(
    `SELECT t.number, t.name, t.run_days, t.from_code, t.to_code, st.seq,
            CASE WHEN o.seq IS NULL THEN st.arr_min ELSE o.arr_min END AS arr_min,
            CASE WHEN o.seq IS NULL THEN st.dep_min ELSE o.dep_min END AS dep_min
       FROM rail_train_stops st JOIN rail_trains t ON t.number = st.train_number AND t.active
       LEFT JOIN rail_stop_overrides o ON o.train_number = st.train_number AND o.seq = st.seq AND o.station_code = st.station_code
      WHERE st.station_code = $1
      ORDER BY mod(coalesce(CASE WHEN o.seq IS NULL THEN st.dep_min ELSE o.dep_min END, CASE WHEN o.seq IS NULL THEN st.arr_min ELSE o.arr_min END), 1440), t.number
      LIMIT $2`,
    [code, limit],
  );
  return {
    station: mapStation(s.rows[0]),
    trains: trains.rows.map((r: any) => ({ number: r.number, name: r.name, runDays: Number(r.run_days), seq: r.seq, arr: r.arr_min, dep: r.dep_min, fromCode: r.from_code, toCode: r.to_code })),
  };
}

export async function listSources(): Promise<Array<{ id: string; name: string; licence: string; attribution: string; url: string | null; version: string; importedAt: string }>> {
  const r = await pool.query(`SELECT id, name, licence, attribution, url, version, imported_at FROM rail_data_sources ORDER BY id`);
  return r.rows.map((x: any) => ({ id: x.id, name: x.name, licence: x.licence, attribution: x.attribution, url: x.url ?? null, version: x.version, importedAt: new Date(x.imported_at).toISOString() }));
}

/** Live-map round 1: the demo train and station to offer first, or null when the demo network isn't loaded. */
export async function railDemoInfo(): Promise<{ train: string; station: string } | null> {
  const r = await pool.query(`SELECT 1 FROM rail_trains WHERE number = $1 AND active AND source_id LIKE $2 || '%'`, [RAIL_DEMO_MAIN_TRAIN, DEMO_SOURCE_PREFIX]);
  return r.rowCount ? { train: RAIL_DEMO_MAIN_TRAIN, station: RAIL_DEMO_MAIN_STATION } : null;
}

export async function railCounts(): Promise<{ stations: number; trains: number; routes: number }> {
  const r = await pool.query(
    `SELECT (SELECT count(*) FROM rail_stations)::int AS stations, (SELECT count(*) FROM rail_trains WHERE active)::int AS trains, (SELECT count(*) FROM rail_routes)::int AS routes`,
  );
  return r.rows[0];
}

export interface RouteRow {
  points: Array<[number, number]>;
  stopKm: Array<number | null>;
  lengthKm: number;
  kind: "tracks" | "mixed" | "straight";
  builtAt: string;
}

/** Round 4: a train's route line, or null when none has been built yet. */
export async function getRoute(number: string): Promise<RouteRow | null> {
  const r = await pool.query(`SELECT points, stop_km, length_km, kind, built_at FROM rail_routes WHERE train_number = $1`, [number]);
  if (r.rowCount === 0) return null;
  const x: any = r.rows[0];
  return { points: x.points, stopKm: x.stop_km, lengthKm: Number(x.length_km), kind: x.kind, builtAt: new Date(x.built_at).toISOString() };
}
