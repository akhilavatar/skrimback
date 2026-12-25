// -----------------------------------------------------------------------------
// src/services/rail/adminService.ts — Skrim Rail round 12: data quality and
// timetable corrections, for Skrim Rail admins only (RAIL_ADMIN_USER_IDS,
// else ADMIN_USER_IDS). The quality page shows counts only: no account ids,
// no places.
// -----------------------------------------------------------------------------
import { pool } from "../../db/pool.js";
import { config } from "../../config.js";
import { clearTrainCache } from "./liveService.js";

export function isRailAdmin(userId: string): boolean {
  const list = config.rail.adminUserIds.length > 0 ? config.rail.adminUserIds : config.adminUserIds;
  return list.includes(userId);
}

export interface RailQuality {
  sources: Array<{ id: string; version: string; importedAt: string }>;
  stations: number;
  stationsNoPlace: number;
  trains: number;
  trainsRunDaysUnchecked: number;
  trainsNoRoute: number;
  routes: { tracks: number; mixed: number; straight: number };
  corrections: number;
  last24h: { journeys: number; places: number; accepted: number; rejected: number; rejectReasons: Array<{ reason: string; n: number }>; reports: number; shares: number };
  busiestTrains: Array<{ number: string; journeys: number }>;
}

export async function railQuality(): Promise<RailQuality> {
  const [src, counts, routes, day, reasons, busy] = await Promise.all([
    pool.query(`SELECT id, version, imported_at FROM rail_data_sources ORDER BY id`),
    pool.query(`SELECT
        (SELECT count(*) FROM rail_stations)::int AS stations,
        (SELECT count(*) FROM rail_stations WHERE lat IS NULL OR lon IS NULL)::int AS stations_no_place,
        (SELECT count(*) FROM rail_trains WHERE active)::int AS trains,
        (SELECT count(*) FROM rail_trains WHERE active AND NOT run_days_checked)::int AS unchecked,
        (SELECT count(*) FROM rail_trains t WHERE active AND NOT EXISTS (SELECT 1 FROM rail_routes r WHERE r.train_number = t.number))::int AS no_route,
        (SELECT count(*) FROM rail_stop_overrides)::int AS corrections`),
    pool.query(`SELECT kind, count(*)::int AS n FROM rail_routes GROUP BY kind`),
    pool.query(`SELECT
        (SELECT count(*) FROM rail_journeys WHERE started_at > now() - interval '24 hours')::int AS journeys,
        (SELECT count(*) FROM rail_points WHERE received_at > now() - interval '24 hours')::int AS places,
        (SELECT count(*) FROM rail_points WHERE received_at > now() - interval '24 hours' AND accepted)::int AS accepted,
        (SELECT count(*) FROM rail_points WHERE received_at > now() - interval '24 hours' AND accepted = false)::int AS rejected,
        (SELECT count(*) FROM rail_reports WHERE reported_at > now() - interval '24 hours')::int AS reports,
        (SELECT count(*) FROM rail_shares WHERE created_at > now() - interval '24 hours')::int AS shares`),
    pool.query(`SELECT coalesce(reject_reason, 'unknown') AS reason, count(*)::int AS n FROM rail_points
                 WHERE received_at > now() - interval '24 hours' AND accepted = false GROUP BY 1 ORDER BY 2 DESC LIMIT 8`),
    pool.query(`SELECT train_number AS number, count(*)::int AS journeys FROM rail_journeys
                 WHERE started_at > now() - interval '24 hours' GROUP BY 1 ORDER BY 2 DESC LIMIT 10`),
  ]);
  const c = counts.rows[0];
  const kinds = { tracks: 0, mixed: 0, straight: 0 } as RailQuality["routes"];
  for (const r of routes.rows as any[]) if (r.kind in kinds) kinds[r.kind as keyof typeof kinds] = r.n;
  return {
    sources: src.rows.map((x: any) => ({ id: x.id, version: x.version, importedAt: new Date(x.imported_at).toISOString() })),
    stations: c.stations,
    stationsNoPlace: c.stations_no_place,
    trains: c.trains,
    trainsRunDaysUnchecked: c.unchecked,
    trainsNoRoute: c.no_route,
    routes: kinds,
    corrections: c.corrections,
    last24h: { ...day.rows[0], rejectReasons: reasons.rows },
    busiestTrains: busy.rows,
  };
}

export interface StopCorrection { seq: number; stationCode: string; arr: number | null; dep: number | null; note: string | null; updatedAt: string; importedArr: number | null; importedDep: number | null }

export async function listCorrections(trainNumber: string): Promise<StopCorrection[]> {
  const r = await pool.query(
    `SELECT o.seq, o.station_code, o.arr_min, o.dep_min, o.note, o.updated_at, s.arr_min AS i_arr, s.dep_min AS i_dep
       FROM rail_stop_overrides o LEFT JOIN rail_train_stops s ON s.train_number = o.train_number AND s.seq = o.seq
      WHERE o.train_number = $1 ORDER BY o.seq`,
    [trainNumber],
  );
  return r.rows.map((x: any) => ({ seq: x.seq, stationCode: x.station_code, arr: x.arr_min, dep: x.dep_min, note: x.note ?? null, updatedAt: new Date(x.updated_at).toISOString(), importedArr: x.i_arr ?? null, importedDep: x.i_dep ?? null }));
}

export type SetCorrectionResult = { ok: true } | { ok: false; reason: "no_stop" | "order" };

/** Correct one stop's times. Times must still run in order with the stops either side. */
export async function setCorrection(adminId: string, trainNumber: string, seq: number, input: { arr: number | null; dep: number | null; note?: string | null }): Promise<SetCorrectionResult> {
  const stops = await pool.query(
    `SELECT s.seq, s.station_code,
            CASE WHEN o.seq IS NULL THEN s.arr_min ELSE o.arr_min END AS arr_min,
            CASE WHEN o.seq IS NULL THEN s.dep_min ELSE o.dep_min END AS dep_min
       FROM rail_train_stops s LEFT JOIN rail_stop_overrides o ON o.train_number = s.train_number AND o.seq = s.seq AND o.station_code = s.station_code
      WHERE s.train_number = $1 ORDER BY s.seq`,
    [trainNumber],
  );
  const idx = stops.rows.findIndex((r: any) => r.seq === seq);
  if (idx < 0) return { ok: false, reason: "no_stop" };
  const prev = stops.rows[idx - 1];
  const next = stops.rows[idx + 1];
  const mine = [input.arr, input.dep].filter((x): x is number => x !== null);
  const before = prev ? (prev.dep_min ?? prev.arr_min) : null;
  const after = next ? (next.arr_min ?? next.dep_min) : null;
  if (mine.length === 0 || (input.arr !== null && input.dep !== null && input.dep < input.arr)) return { ok: false, reason: "order" };
  if (before !== null && Math.min(...mine) < before) return { ok: false, reason: "order" };
  if (after !== null && Math.max(...mine) > after) return { ok: false, reason: "order" };
  await pool.query(
    `INSERT INTO rail_stop_overrides (train_number, seq, station_code, arr_min, dep_min, note, updated_by)
     VALUES ($1,$2,$3,$4,$5,$6,$7)
     ON CONFLICT (train_number, seq) DO UPDATE SET station_code = EXCLUDED.station_code, arr_min = EXCLUDED.arr_min, dep_min = EXCLUDED.dep_min,
       note = EXCLUDED.note, updated_by = EXCLUDED.updated_by, updated_at = now()`,
    [trainNumber, seq, stops.rows[idx].station_code, input.arr, input.dep, input.note ?? null, adminId],
  );
  clearTrainCache(trainNumber);
  return { ok: true };
}

export async function removeCorrection(trainNumber: string, seq: number): Promise<boolean> {
  const r = await pool.query(`DELETE FROM rail_stop_overrides WHERE train_number = $1 AND seq = $2`, [trainNumber, seq]);
  clearTrainCache(trainNumber);
  return (r.rowCount ?? 0) > 0;
}
