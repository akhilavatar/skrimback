// -----------------------------------------------------------------------------
// src/services/rail/statsService.ts — Skrim Rail live-map round 7: train facts.
//
//  - sections: distance, time and average speed between stops, from the
//    timetable;
//  - delays: how late the train was at each station on past runs, from riders
//    who were sharing on board. recordDelay() notes one whenever a rider's
//    place puts the train at a station. Old rows go after
//    RAIL_DELAY_LOG_DAYS (railRetentionJob.ts).
// Nothing here is about a person.
// -----------------------------------------------------------------------------
import { pool } from "../../db/pool.js";
import { config } from "../../config.js";
import { delayAt, stopsAroundKm } from "../../data/rail/crowd.js";
import { fillKm } from "../../data/rail/estimate.js";
import { crowdPlace } from "./crowdService.js";
import type { TrainBundle } from "./liveService.js";

/** Late by no more than this counts as on time. */
export const ON_TIME_MIN = 5;

/** A rider's place that would make the train earlier or later than this is not believed. */
const EARLIEST_MIN = -30;
const LATEST_MIN = 12 * 60;

export interface Section { fromCode: string; toCode: string; fromName: string; toName: string; km: number | null; minutes: number | null; kmph: number | null }
export interface TrainStats {
  sections: Section[];
  totalKm: number | null;
  totalMin: number | null;
  haltMin: number;
  /** Average while moving (stops left out), and over the whole trip. */
  movingKmph: number | null;
  overallKmph: number | null;
  delays: {
    /** Runs with at least one station noted, in the days kept. */
    runs: number;
    days: number;
    onTimePct: number | null;
    /** True when these are the demo's made-up delays. */
    demo: boolean;
    stations: Array<{ code: string; name: string; runs: number; avgMin: number; worstMin: number }>;
  };
}

const r1 = (n: number) => Math.round(n * 10) / 10;

export async function trainStats(b: TrainBundle): Promise<TrainStats> {
  const km = fillKm(b.est, b.stopKm);
  const sections: Section[] = [];
  let haltMin = 0;
  let movingMin = 0;
  let movingKm = 0;
  b.stops.forEach((s, i) => {
    if (s.arr !== null && s.dep !== null) haltMin += s.dep - s.arr;
    if (i === 0) return;
    const p = b.stops[i - 1];
    const d = km[i] !== null && km[i - 1] !== null ? Math.max(0, km[i]! - km[i - 1]!) : null;
    const from = p.dep ?? p.arr;
    const to = s.arr ?? s.dep;
    const min = from !== null && to !== null ? to - from : null;
    const kmph = d !== null && min !== null && min > 0 ? Math.round((d / min) * 60) : null;
    if (kmph !== null) { movingMin += min!; movingKm += d!; }
    sections.push({ fromCode: p.code, toCode: s.code, fromName: p.name, toName: s.name, km: d === null ? null : r1(d), minutes: min, kmph });
  });
  const first = b.stops[0].dep ?? b.stops[0].arr;
  const lastStop = b.stops[b.stops.length - 1];
  const last = lastStop.arr ?? lastStop.dep;
  const totalKm = km[0] !== null && km[km.length - 1] !== null ? r1(km[km.length - 1]! - km[0]!) : null;
  const totalMin = first !== null && last !== null ? last - first : null;

  const rows = await pool.query(
    `SELECT to_char(run_date, 'YYYY-MM-DD') AS run_date, station_code, delay_min, source FROM rail_delay_log
      WHERE train_number = $1 AND run_date > current_date - $2::int`,
    [b.train.number, config.rail.delayLogDays],
  );
  const seqOf = new Map(b.stops.map((s, i) => [s.code, i]));
  const byStation = new Map<string, number[]>();
  const lastOfRun = new Map<string, { seq: number; delay: number }>();
  let demo = false;
  for (const x of rows.rows as Array<{ run_date: string; station_code: string; delay_min: number; source: string }>) {
    const seq = seqOf.get(x.station_code);
    if (seq === undefined) continue;
    if (x.source === "demo") demo = true;
    (byStation.get(x.station_code) ?? byStation.set(x.station_code, []).get(x.station_code)!).push(x.delay_min);
    const l = lastOfRun.get(x.run_date);
    if (!l || seq > l.seq) lastOfRun.set(x.run_date, { seq, delay: x.delay_min });
  }
  const ends = [...lastOfRun.values()];
  return {
    sections,
    totalKm,
    totalMin,
    haltMin,
    movingKmph: movingMin > 0 ? Math.round((movingKm / movingMin) * 60) : null,
    overallKmph: totalKm !== null && totalMin ? Math.round((totalKm / totalMin) * 60) : null,
    delays: {
      runs: ends.length,
      days: config.rail.delayLogDays,
      onTimePct: ends.length ? Math.round((ends.filter((e) => e.delay <= ON_TIME_MIN).length / ends.length) * 100) : null,
      demo,
      stations: b.stops.filter((s) => byStation.has(s.code)).map((s) => {
        const d = byStation.get(s.code)!;
        return { code: s.code, name: s.name, runs: d.length, avgMin: Math.round(d.reduce((p, c) => p + c, 0) / d.length), worstMin: Math.max(...d) };
      }),
    },
  };
}

/** After riders' places came in: if they put the train at a station, note how late it is there. */
export async function recordDelay(b: TrainBundle, runDate: string, nowMs = Date.now()): Promise<void> {
  const { fresh } = await crowdPlace(b.train.number, runDate, nowMs);
  if (!fresh || fresh.cellOnly) return; // phone-tower places are too rough for this
  const around = stopsAroundKm(b.stopKm, fresh.km);
  if (!around.atStation || around.lastIdx <= 0) return;
  const delay = delayAt(b.est, b.stopKm, runDate, fresh.km, fresh.at);
  if (delay === null || delay < EARLIEST_MIN || delay > LATEST_MIN) return;
  await pool.query(
    `INSERT INTO rail_delay_log (train_number, run_date, station_code, delay_min, source) VALUES ($1,$2,$3,$4,'riders')
     ON CONFLICT (train_number, run_date, station_code) DO UPDATE SET delay_min = EXCLUDED.delay_min, source = 'riders', recorded_at = now()`,
    [b.train.number, runDate, b.stops[around.lastIdx].code, Math.round(delay)],
  );
}

export async function purgeDelayLog(): Promise<number> {
  const r = await pool.query(`DELETE FROM rail_delay_log WHERE run_date < current_date - $1::int`, [config.rail.delayLogDays]);
  return r.rowCount ?? 0;
}
