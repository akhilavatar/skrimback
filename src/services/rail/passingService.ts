// -----------------------------------------------------------------------------
// src/services/rail/passingService.ts — Skrim Rail live-map round 5:
// "which train just passed?"
//
// Given a place, finds the route lines that run within `radiusKm` of it, works
// out when each train's run passes the nearest point of its line, and lists
// the ones that went by in the last PAST_MIN minutes and those due in the next
// AHEAD_MIN. The time is the timetable's, moved by the delay riders on board
// have shown (when there is one); the answer says which.
//
// PRIVACY: the place is used for this one answer. It is never stored, logged
// or put in an audit entry, and it arrives in the request body, not the URL.
// -----------------------------------------------------------------------------
import { pool } from "../../db/pool.js";
import { config } from "../../config.js";
import { bearingDeg, haversineKm, pointAtKm, projectOnLine, type LonLat } from "../../data/rail/geo.js";
import { DAY_MIN, addDays, istDate, runTimeMs, runsOn } from "../../data/rail/time.js";
import { delayAt } from "../../data/rail/crowd.js";
import { scheduledAtKm } from "../../data/rail/estimate.js";
import { trainBundle, type TrainBundle } from "./liveService.js";
import { crowdPlace } from "./crowdService.js";

export const PAST_MIN = 45;
export const AHEAD_MIN = 60;
/** A very late train may still pass long after its timetable time. */
const LATE_ALLOW_MIN = 180;
const MAX_ROWS = 20;
const BATCH = 25;

export interface PassingTrain {
  number: string;
  name: string;
  type: string | null;
  demo: boolean;
  runDate: string;
  fromName: string;
  toName: string;
  /** When it passes the nearest point of its line (epoch ms). */
  passMs: number;
  /** Negative = went by this many minutes ago; positive = due in this many. */
  inMin: number;
  delayMin: number | null;
  source: "live_riders" | "last_known" | "timetable";
  offKm: number;
  /** The way it was heading there: N, NE, E, … */
  heading: string;
  stopsHere: string | null;
}

const WINDS = ["N", "NE", "E", "SE", "S", "SW", "W", "NW"];

interface Box { number: string; minLon: number; minLat: number; maxLon: number; maxLat: number }
let boxes: { at: number; rows: Box[] } | null = null;
export function clearPassingCache(): void { boxes = null; }

async function routeBoxes(nowMs: number): Promise<Box[]> {
  if (boxes && nowMs - boxes.at < 10 * 60_000) return boxes.rows;
  const r = await pool.query(
    `SELECT r.train_number AS number, min((p->>0)::float8) AS a, min((p->>1)::float8) AS b, max((p->>0)::float8) AS c, max((p->>1)::float8) AS d
       FROM rail_routes r JOIN rail_trains t ON t.number = r.train_number AND t.active CROSS JOIN LATERAL jsonb_array_elements(r.points) p
      GROUP BY r.train_number ORDER BY r.train_number`,
  );
  const rows = r.rows.map((x: any) => ({ number: x.number, minLon: x.a, minLat: x.b, maxLon: x.c, maxLat: x.d }));
  boxes = { at: nowMs, rows };
  return rows;
}

async function passesOf(b: TrainBundle, here: LonLat, radiusKm: number, nowMs: number): Promise<PassingTrain[]> {
  if (!b.line || !b.cum) return [];
  const proj = projectOnLine(b.line, b.cum, here);
  if (!proj || proj.offM > radiusKm * 1000) return [];
  const at = scheduledAtKm(b.est, b.stopKm, proj.km);
  if (!at) return [];
  const mid = (at.from + at.to) / 2;
  const today = istDate(nowMs);
  const back = Math.floor((mid + LATE_ALLOW_MIN) / DAY_MIN) + 1;
  const out: PassingTrain[] = [];
  for (let d = -1; d <= back; d++) {
    const date = addDays(today, -d);
    if (!runsOn(b.train.runDays, date)) continue;
    const sched = runTimeMs(date, mid);
    const gap = (sched - nowMs) / 60_000;
    if (gap > AHEAD_MIN || gap < -(PAST_MIN + LATE_ALLOW_MIN)) continue;
    const { fresh, last } = await crowdPlace(b.train.number, date, nowMs);
    const crowd = fresh ?? (last && nowMs - last.at <= config.rail.lastKnownMin * 60_000 ? last : null);
    const delay = crowd ? delayAt(b.est, b.stopKm, date, crowd.km, crowd.at) : null;
    const passMs = sched + (delay ?? 0) * 60_000;
    const inMin = Math.round((passMs - nowMs) / 60_000);
    if (inMin > AHEAD_MIN || inMin < -PAST_MIN) continue;
    const total = b.cum[b.cum.length - 1];
    const p = pointAtKm(b.line, b.cum, Math.max(0, proj.km - 0.5));
    const q = pointAtKm(b.line, b.cum, Math.min(total, proj.km + 0.5));
    const stop = b.stops.findIndex((_, i) => b.stopKm[i] !== null && Math.abs(b.stopKm[i]! - proj.km) <= 0.4);
    out.push({
      number: b.train.number,
      name: b.train.name,
      type: b.train.type,
      demo: b.train.demo,
      runDate: date,
      fromName: b.train.fromName ?? b.train.fromCode,
      toName: b.train.toName ?? b.train.toCode,
      passMs: Math.round(passMs),
      inMin,
      delayMin: delay,
      source: delay === null ? "timetable" : fresh ? "live_riders" : "last_known",
      offKm: Math.round(proj.offM / 100) / 10,
      heading: WINDS[Math.round((((bearingDeg(p, q) % 360) + 360) % 360) / 45) % 8],
      stopsHere: stop >= 0 ? b.stops[stop].name : null,
    });
  }
  return out;
}

export async function trainsPassing(lat: number, lon: number, radiusKm: number, nowMs = Date.now()): Promise<{ passed: PassingTrain[]; coming: PassingTrain[]; nearest: { code: string; name: string; km: number } | null }> {
  const here: LonLat = [lon, lat];
  const dLat = radiusKm / 110;
  const dLon = radiusKm / (111 * Math.max(0.2, Math.cos((lat * Math.PI) / 180)));
  const near = (await routeBoxes(nowMs)).filter((b) => lon >= b.minLon - dLon && lon <= b.maxLon + dLon && lat >= b.minLat - dLat && lat <= b.maxLat + dLat);
  const all: PassingTrain[] = [];
  for (let i = 0; i < near.length; i += BATCH) {
    const part = await Promise.all(near.slice(i, i + BATCH).map(async (x) => {
      const b = await trainBundle(x.number, nowMs);
      return b ? passesOf(b, here, radiusKm, nowMs) : [];
    }));
    for (const p of part) all.push(...p);
  }
  // A first pick by a box keeps the distance sum off the whole station table.
  const st = await pool.query(
    `SELECT code, name, lat, lon FROM rail_stations WHERE lat BETWEEN $1::float8 - 1 AND $1::float8 + 1 AND lon BETWEEN $2::float8 - 1 AND $2::float8 + 1
      ORDER BY (lat - $1)^2 + (lon - $2)^2 LIMIT 1`,
    [lat, lon],
  );
  const s: any = st.rows[0];
  return {
    passed: all.filter((t) => t.inMin <= 0).sort((a, b) => b.passMs - a.passMs).slice(0, MAX_ROWS),
    coming: all.filter((t) => t.inMin > 0).sort((a, b) => a.passMs - b.passMs).slice(0, MAX_ROWS),
    nearest: s ? { code: s.code, name: s.name, km: Math.round(haversineKm(here, [s.lon, s.lat]) * 10) / 10 } : null,
  };
}
