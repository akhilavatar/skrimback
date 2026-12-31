// -----------------------------------------------------------------------------
// src/services/rail/betweenService.ts — Skrim Rail: trains between two stations.
// The date asked for is the day the rider BOARDS, so a train that left its
// first station the day before is matched to that earlier run.
// -----------------------------------------------------------------------------
import { pool } from "../../db/pool.js";
import { addDays, DAY_MIN, runsOn } from "../../data/rail/time.js";
import { mapStation, mapTrain, TRAIN_SELECT, type StationRow, type TrainSummary } from "./railService.js";

export interface BetweenTrain extends TrainSummary {
  runDate: string;
  /** Minutes after 00:00 India time on the run date. */
  dep: number;
  arr: number;
  km: number | null;
}

const STATION = `SELECT code, name, state, zone, lat, lon, alt_names, source_id FROM rail_stations WHERE code = $1`;

export async function trainsBetween(from: string, to: string, date: string): Promise<{ from: StationRow; to: StationRow; trains: BetweenTrain[] } | null> {
  const [a, b] = await Promise.all([pool.query(STATION, [from]), pool.query(STATION, [to])]);
  if (!a.rowCount || !b.rowCount) return null;
  // An admin's correction replaces a stop's times while it still names the same station (as in getTrain).
  const rows = await pool.query(
    `WITH stops AS (
       SELECT s.train_number, s.seq, s.station_code, s.km,
              CASE WHEN o.seq IS NULL THEN s.arr_min ELSE o.arr_min END AS arr_min,
              CASE WHEN o.seq IS NULL THEN s.dep_min ELSE o.dep_min END AS dep_min
         FROM rail_train_stops s
         LEFT JOIN rail_stop_overrides o ON o.train_number = s.train_number AND o.seq = s.seq AND o.station_code = s.station_code
        WHERE s.station_code IN ($1, $2)
     )
     SELECT t.*, x.dep_min AS board_dep, y.arr_min AS leave_arr, x.km AS board_km, y.km AS leave_km
       FROM stops x
       JOIN stops y ON y.train_number = x.train_number AND y.seq > x.seq AND y.station_code = $2
       JOIN (${TRAIN_SELECT} WHERE t.active) t ON t.number = x.train_number
      WHERE x.station_code = $1 AND x.dep_min IS NOT NULL AND y.arr_min IS NOT NULL`,
    [from, to],
  );
  const trains: BetweenTrain[] = [];
  const seen = new Set<string>();
  for (const r of rows.rows as any[]) {
    const dep = Number(r.board_dep);
    const arr = Number(r.leave_arr);
    const runDate = addDays(date, -Math.floor(dep / DAY_MIN));
    // a loop train can match twice: keep one row per train
    if (seen.has(r.number) || !runsOn(Number(r.run_days), runDate)) continue;
    seen.add(r.number);
    const km = r.board_km === null || r.leave_km === null ? null : Math.round(Number(r.leave_km) - Number(r.board_km));
    trains.push({ ...mapTrain(r), runDate, dep, arr, km });
  }
  trains.sort((p, q) => (p.dep % DAY_MIN) - (q.dep % DAY_MIN) || p.number.localeCompare(q.number));
  return { from: mapStation(a.rows[0]), to: mapStation(b.rows[0]), trains };
}
