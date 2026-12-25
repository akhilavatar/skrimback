// -----------------------------------------------------------------------------
// src/services/rail/watchService.ts — Skrim Rail round 9: trains you follow.
//
// Following a train run lets the alert job (src/jobs/railAlertJob.ts) tell you
// when it's running late and when it's close to your station. Every query is
// limited to the caller's own rows.
// -----------------------------------------------------------------------------
import { pool } from "../../db/pool.js";
import { config } from "../../config.js";
import { runTimeMs } from "../../data/rail/time.js";
import { createNotification } from "../notificationsService.js";
import { liveView, trainBundle } from "./liveService.js";

export interface Watch {
  id: string;
  trainNumber: string;
  runDate: string;
  boardCode: string | null;
  destCode: string | null;
  lateAlertMin: number;
  nearStops: number;
  createdAt: string;
  expiresAt: string;
}

const dateOnly = (v: unknown) => (v instanceof Date ? v.toISOString().slice(0, 10) : String(v).slice(0, 10));
function mapWatch(r: any): Watch {
  return {
    id: r.id,
    trainNumber: r.train_number,
    runDate: dateOnly(r.run_date),
    boardCode: r.board_code ?? null,
    destCode: r.dest_code ?? null,
    lateAlertMin: r.late_alert_min,
    nearStops: r.near_stops,
    createdAt: new Date(r.created_at).toISOString(),
    expiresAt: new Date(r.expires_at).toISOString(),
  };
}

export async function listWatches(userId: string): Promise<Watch[]> {
  const r = await pool.query(`SELECT * FROM rail_watches WHERE user_id = $1 AND expires_at > now() ORDER BY run_date, created_at`, [userId]);
  return r.rows.map(mapWatch);
}

export type AddWatchResult = { ok: true; watch: Watch } | { ok: false; reason: "too_many" };

/** Follow a run (or update an existing follow of the same run). It ends 6 hours after the run's last arrival. */
export async function addWatch(
  userId: string,
  input: { trainNumber: string; runDate: string; boardCode: string | null; destCode: string | null; lateAlertMin: number; nearStops: number; lastArrivalMin: number },
): Promise<AddWatchResult> {
  const count = await pool.query(`SELECT count(*)::int AS n FROM rail_watches WHERE user_id = $1 AND expires_at > now() AND NOT (train_number = $2 AND run_date = $3)`, [userId, input.trainNumber, input.runDate]);
  if (count.rows[0].n >= config.rail.maxWatches) return { ok: false, reason: "too_many" };
  const expires = new Date(runTimeMs(input.runDate, input.lastArrivalMin) + 6 * 3_600_000);
  const r = await pool.query(
    `INSERT INTO rail_watches (user_id, train_number, run_date, board_code, dest_code, late_alert_min, near_stops, expires_at)
     VALUES ($1,$2,$3,$4,$5,$6,$7,$8)
     ON CONFLICT (user_id, train_number, run_date) DO UPDATE SET board_code = EXCLUDED.board_code, dest_code = EXCLUDED.dest_code,
       late_alert_min = EXCLUDED.late_alert_min, near_stops = EXCLUDED.near_stops, near_sent = false, expires_at = EXCLUDED.expires_at
     RETURNING *`,
    [userId, input.trainNumber, input.runDate, input.boardCode, input.destCode, input.lateAlertMin, input.nearStops, expires],
  );
  return { ok: true, watch: mapWatch(r.rows[0]) };
}

export async function updateWatch(userId: string, id: string, patch: { lateAlertMin?: number; nearStops?: number }): Promise<Watch | null> {
  const r = await pool.query(
    `UPDATE rail_watches SET late_alert_min = coalesce($3, late_alert_min), near_stops = coalesce($4, near_stops)
      WHERE id = $1 AND user_id = $2 RETURNING *`,
    [id, userId, patch.lateAlertMin ?? null, patch.nearStops ?? null],
  );
  return r.rowCount ? mapWatch(r.rows[0]) : null;
}

export async function deleteWatch(userId: string, id: string): Promise<boolean> {
  const r = await pool.query(`DELETE FROM rail_watches WHERE id = $1 AND user_id = $2`, [id, userId]);
  return (r.rowCount ?? 0) > 0;
}

/** Pure: should a "running late" alert go, given the last one sent? Again only after 10 more minutes. */
export function lateAlertDue(delayMin: number, threshold: number, lastSent: number | null): boolean {
  if (threshold <= 0 || delayMin < threshold) return false;
  return lastSent === null || delayMin >= lastSent + 10;
}

/**
 * Pure: stops from the train to the target station; null if it has passed or
 * can't tell. Standing at the target is 0; between stop i and i+1, stop i+1 is 1 away.
 */
export function stopsAway(targetIdx: number, lastIdx: number, atStation: boolean): number | null {
  if (targetIdx < 0 || lastIdx < 0) return null;
  const away = targetIdx - lastIdx;
  if (away < 0 || (away === 0 && !atStation)) return null;
  return away;
}

/** The alert job's one pass. Each alert is claimed with a conditional UPDATE so only one server sends it. */
export async function runRailAlerts(nowMs = Date.now()): Promise<{ checked: number; late: number; near: number; removed: number }> {
  const removed = await pool.query(`DELETE FROM rail_watches WHERE expires_at < now()`);
  const rows = await pool.query(`SELECT * FROM rail_watches WHERE (late_alert_min > 0 OR (near_stops > 0 AND near_sent = false)) ORDER BY train_number, run_date`);
  const views = new Map<string, Awaited<ReturnType<typeof liveView>>>();
  let late = 0;
  let near = 0;
  for (const r of rows.rows as any[]) {
    const runDate = dateOnly(r.run_date);
    const key = `${r.train_number}|${runDate}`;
    if (!views.has(key)) views.set(key, await liveView(r.train_number, nowMs, runDate).catch(() => null));
    const v = views.get(key);
    if (!v || v === "no_run" || v.state !== "running") continue;

    if (v.label !== "timetable_estimate" && lateAlertDue(v.delayMin, r.late_alert_min, r.last_late_sent)) {
      const claim = await pool.query(
        `UPDATE rail_watches SET last_late_sent = $2 WHERE id = $1 AND (last_late_sent IS NULL OR last_late_sent + 10 <= $2) RETURNING id`,
        [r.id, v.delayMin],
      );
      if (claim.rowCount) {
        await createNotification({ recipientUserId: r.user_id, actorUserId: null, type: "rail_late", contentType: "rail_train", contentId: null, metadata: { trainNumber: r.train_number, runDate, delayMin: v.delayMin, label: v.label } });
        late++;
      }
    }

    const target = r.dest_code ?? r.board_code;
    if (target && r.near_stops > 0 && !r.near_sent) {
      const b = await trainBundle(r.train_number, nowMs);
      if (!b) continue;
      const targetIdx = b.stops.findIndex((s) => s.code === target);
      const lastIdx = b.stops.findIndex((s) => s.code === v.lastCode);
      const away = stopsAway(targetIdx, lastIdx, v.atStation);
      if (away !== null && away <= r.near_stops) {
        const claim = await pool.query(`UPDATE rail_watches SET near_sent = true WHERE id = $1 AND near_sent = false RETURNING id`, [r.id]);
        if (claim.rowCount) {
          const eta = v.etas[targetIdx];
          await createNotification({
            recipientUserId: r.user_id,
            actorUserId: null,
            type: "rail_near",
            contentType: "rail_train",
            contentId: null,
            metadata: { trainNumber: r.train_number, runDate, stationCode: target, stationName: b.stops[targetIdx].name, stopsAway: away, etaMs: eta?.arrMs ?? eta?.depMs ?? null, label: v.label, isDestination: target === r.dest_code },
          });
          near++;
        }
      }
    }
  }
  return { checked: rows.rowCount ?? 0, late, near, removed: removed.rowCount ?? 0 };
}
