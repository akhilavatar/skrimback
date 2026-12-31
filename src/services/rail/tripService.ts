// -----------------------------------------------------------------------------
// src/services/rail/tripService.ts — Skrim Rail live-map round 6: my travel log.
//
// A trip is a train, the two stations and the day the person boarded. The
// distance and time come from the timetable when it's added and are kept with
// the trip. Every query is by user_id: nobody can read someone else's log.
// -----------------------------------------------------------------------------
import { pool } from "../../db/pool.js";
import { config } from "../../config.js";
import { fillKm } from "../../data/rail/estimate.js";
import type { TrainBundle } from "./liveService.js";

export interface Trip {
  id: string;
  trainNumber: string;
  trainName: string;
  fromCode: string;
  toCode: string;
  fromName: string;
  toName: string;
  /** The day they boarded, YYYY-MM-DD (India time). */
  boardedOn: string;
  km: number | null;
  minutes: number | null;
  demo: boolean;
  /** Map places of the two stations, when they have one. */
  from: [number, number] | null;
  to: [number, number] | null;
}

const SELECT = `SELECT t.id, t.train_number, t.train_name, t.from_code, t.to_code, t.from_name, t.to_name, to_char(t.boarded_on, 'YYYY-MM-DD') AS boarded_on,
       t.km, t.minutes, t.demo, a.lon AS alon, a.lat AS alat, b.lon AS blon, b.lat AS blat
  FROM rail_trips t LEFT JOIN rail_stations a ON a.code = t.from_code LEFT JOIN rail_stations b ON b.code = t.to_code`;

const map = (r: any): Trip => ({
  id: r.id,
  trainNumber: r.train_number,
  trainName: r.train_name,
  fromCode: r.from_code,
  toCode: r.to_code,
  fromName: r.from_name,
  toName: r.to_name,
  boardedOn: r.boarded_on,
  km: r.km === null ? null : Math.round(Number(r.km) * 10) / 10,
  minutes: r.minutes,
  demo: r.demo,
  from: r.alon !== null && r.alat !== null ? [r.alon, r.alat] : null,
  to: r.blon !== null && r.blat !== null ? [r.blon, r.blat] : null,
});

export async function listTrips(userId: string): Promise<Trip[]> {
  const r = await pool.query(`${SELECT} WHERE t.user_id = $1 ORDER BY t.boarded_on DESC, t.created_at DESC LIMIT $2`, [userId, config.rail.maxTrips]);
  return r.rows.map(map);
}

export type AddTripResult = { ok: true; trip: Trip; already: boolean } | { ok: false; reason: "not_on_route" | "too_many" };

export async function addTrip(userId: string, b: TrainBundle, input: { fromCode: string; toCode: string; boardedOn: string }): Promise<AddTripResult> {
  const from = b.stops.findIndex((s) => s.code === input.fromCode);
  let to = -1;
  for (let i = b.stops.length - 1; i > from; i--) if (b.stops[i].code === input.toCode) { to = i; break; }
  if (from < 0 || to < 0) return { ok: false, reason: "not_on_route" };
  const n = await pool.query(`SELECT count(*)::int AS n FROM rail_trips WHERE user_id = $1`, [userId]);
  if (n.rows[0].n >= config.rail.maxTrips) return { ok: false, reason: "too_many" };
  const km = fillKm(b.est, b.stopKm);
  const dep = b.stops[from].dep ?? b.stops[from].arr;
  const arr = b.stops[to].arr ?? b.stops[to].dep;
  const added = await pool.query(
    `INSERT INTO rail_trips (user_id, train_number, train_name, from_code, to_code, from_name, to_name, boarded_on, km, minutes, demo)
     VALUES ($1,$2,$3,$4,$5,$6,$7,$8,$9,$10,$11) ON CONFLICT ON CONSTRAINT rail_trips_once DO NOTHING RETURNING id`,
    [userId, b.train.number, b.train.name, b.stops[from].code, b.stops[to].code, b.stops[from].name, b.stops[to].name, input.boardedOn,
      km[from] !== null && km[to] !== null ? km[to]! - km[from]! : null, dep !== null && arr !== null ? arr - dep : null, b.train.demo],
  );
  const row = await pool.query(`${SELECT} WHERE t.user_id = $1 AND t.boarded_on = $2 AND t.train_number = $3 AND t.from_code = $4 AND t.to_code = $5`,
    [userId, input.boardedOn, b.train.number, b.stops[from].code, b.stops[to].code]);
  return { ok: true, trip: map(row.rows[0]), already: added.rowCount === 0 };
}

export async function deleteTrip(userId: string, id: string): Promise<boolean> {
  const r = await pool.query(`DELETE FROM rail_trips WHERE id = $1 AND user_id = $2`, [id, userId]);
  return (r.rowCount ?? 0) > 0;
}
