// -----------------------------------------------------------------------------
// src/services/rail/timeIssueService.ts — Skrim Rail: "This time is wrong".
// Riders point out a wrong stop time; admins see the list (never who wrote it),
// correct the time with the existing corrections tool, and clear the note.
// -----------------------------------------------------------------------------
import { config } from "../../config.js";
import { pool } from "../../db/pool.js";

export async function addTimeIssue(userId: string, trainNumber: string, stationCode: string, note: string | null): Promise<"ok" | "no_stop"> {
  const stop = await pool.query(`SELECT 1 FROM rail_train_stops WHERE train_number = $1 AND station_code = $2 LIMIT 1`, [trainNumber, stationCode]);
  if (!stop.rowCount) return "no_stop";
  await pool.query(
    `INSERT INTO rail_time_issues (user_id, train_number, station_code, note) VALUES ($1, $2, $3, $4)
     ON CONFLICT (user_id, train_number, station_code) DO UPDATE SET note = EXCLUDED.note, created_at = now()`,
    [userId, trainNumber, stationCode, note],
  );
  return "ok";
}

export interface TimeIssue { id: string; trainNumber: string; stationCode: string; note: string | null; at: string }

export async function listTimeIssues(limit = 100): Promise<TimeIssue[]> {
  const r = await pool.query(`SELECT id, train_number, station_code, note, created_at FROM rail_time_issues ORDER BY created_at DESC LIMIT $1`, [limit]);
  return r.rows.map((x: any) => ({ id: x.id, trainNumber: x.train_number, stationCode: x.station_code, note: x.note, at: new Date(x.created_at).toISOString() }));
}

export async function clearTimeIssue(id: string): Promise<boolean> {
  return ((await pool.query(`DELETE FROM rail_time_issues WHERE id = $1`, [id])).rowCount ?? 0) > 0;
}

export async function purgeTimeIssues(): Promise<number> {
  return (await pool.query(`DELETE FROM rail_time_issues WHERE created_at < now() - make_interval(days => $1)`, [config.rail.timeIssueDays])).rowCount ?? 0;
}
