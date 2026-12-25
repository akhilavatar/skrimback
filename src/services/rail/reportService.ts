// -----------------------------------------------------------------------------
// src/services/rail/reportService.ts — Skrim Rail round 11: riders' reports.
//
// A report is about one train run at one station. Arrived and departed are
// only taken while the train could really be there: within REPORT_WINDOW_MIN
// of its expected time (timetable plus the riders' delay). Summaries never
// say who reported.
// -----------------------------------------------------------------------------
import { pool } from "../../db/pool.js";
import { config } from "../../config.js";
import { runTimeMs } from "../../data/rail/time.js";
import { cleanReportValue, REPORT_WINDOW_MIN, summarizeReports, type ReportKind, type ReportRow, type StationReports } from "../../data/rail/reports.js";
import { liveView, type TrainBundle } from "./liveService.js";

const dateOnly = (v: unknown) => (v instanceof Date ? v.toISOString().slice(0, 10) : String(v).slice(0, 10));

export type AddReportResult = { ok: true } | { ok: false; reason: "bad_value" | "not_on_route" | "not_now" };

export async function addReport(
  userId: string,
  bundle: TrainBundle,
  input: { runDate: string; stationCode: string; kind: ReportKind; value?: string | null },
  nowMs = Date.now(),
): Promise<AddReportResult> {
  const value = cleanReportValue(input.kind, input.value);
  if (value === undefined) return { ok: false, reason: "bad_value" };
  const idx = bundle.stops.findIndex((s) => s.code === input.stationCode);
  if (idx < 0) return { ok: false, reason: "not_on_route" };
  if (input.kind === "arrived" || input.kind === "departed") {
    const stop = bundle.stops[idx];
    const sched = input.kind === "arrived" ? stop.arr ?? stop.dep : stop.dep ?? stop.arr;
    if (sched === null) return { ok: false, reason: "not_now" };
    const live = await liveView(bundle.train.number, nowMs, input.runDate);
    const delay = live && live !== "no_run" ? live.delayMin : 0;
    const expected = runTimeMs(input.runDate, sched) + delay * 60_000;
    if (Math.abs(nowMs - expected) > REPORT_WINDOW_MIN * 60_000) return { ok: false, reason: "not_now" };
  }
  await pool.query(
    `INSERT INTO rail_reports (user_id, train_number, run_date, station_code, kind, value, reported_at)
     VALUES ($1,$2,$3,$4,$5,$6,$7)
     ON CONFLICT (user_id, train_number, run_date, station_code, kind) DO UPDATE SET value = EXCLUDED.value, reported_at = EXCLUDED.reported_at`,
    [userId, bundle.train.number, input.runDate, input.stationCode, input.kind, value, new Date(nowMs)],
  );
  return { ok: true };
}

export async function runReports(trainNumber: string, runDate: string, nowMs = Date.now()): Promise<StationReports[]> {
  const r = await pool.query(`SELECT station_code, kind, value, reported_at FROM rail_reports WHERE train_number = $1 AND run_date = $2`, [trainNumber, runDate]);
  const rows: ReportRow[] = r.rows.map((x: any) => ({ stationCode: x.station_code, kind: x.kind, value: x.value, at: new Date(x.reported_at).getTime() }));
  return summarizeReports(rows, nowMs);
}

/** The caller's own reports on a run, so the app can show what they already said. */
export async function myReports(userId: string, trainNumber: string, runDate: string): Promise<Array<{ stationCode: string; kind: ReportKind; value: string | null }>> {
  const r = await pool.query(`SELECT station_code, kind, value FROM rail_reports WHERE user_id = $1 AND train_number = $2 AND run_date = $3`, [userId, trainNumber, runDate]);
  return r.rows.map((x: any) => ({ stationCode: x.station_code, kind: x.kind, value: x.value }));
}

/** The platform riders gave at one station, per train run (for the station board). Key: "number|runDate". */
export async function stationPlatforms(stationCode: string, nowMs = Date.now()): Promise<Map<string, { value: string; agree: number; total: number }>> {
  const r = await pool.query(
    `SELECT train_number, run_date, value, reported_at FROM rail_reports
      WHERE station_code = $1 AND kind = 'platform' AND reported_at > now() - interval '2 days'`,
    [stationCode],
  );
  const groups = new Map<string, ReportRow[]>();
  for (const x of r.rows as any[]) {
    const key = `${x.train_number}|${dateOnly(x.run_date)}`;
    const list = groups.get(key) ?? [];
    list.push({ stationCode, kind: "platform", value: x.value, at: new Date(x.reported_at).getTime() });
    groups.set(key, list);
  }
  const out = new Map<string, { value: string; agree: number; total: number }>();
  for (const [key, list] of groups) {
    const s = summarizeReports(list, nowMs)[0];
    if (s?.platform) out.set(key, s.platform);
  }
  return out;
}

export async function purgeReports(): Promise<number> {
  const r = await pool.query(`DELETE FROM rail_reports WHERE reported_at < now() - make_interval(days => $1)`, [config.rail.reportRetentionDays]);
  return r.rowCount ?? 0;
}
