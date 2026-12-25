// -----------------------------------------------------------------------------
// src/services/rail/journeyService.ts — Skrim Rail round 6: "I'm on this train".
//
// A rider starts a journey (after the consent sheet), the app uploads their
// phone's places in small batches while it's open, and the rider ends it (or
// it ends by itself). Every query is limited to the caller's own rows; a
// journey that isn't theirs, or has ended, is "not found".
// PRIVACY: places are never written to logs.
// -----------------------------------------------------------------------------
import { pool } from "../../db/pool.js";
import { config } from "../../config.js";

export interface Journey {
  id: string;
  trainNumber: string;
  runDate: string;
  fromCode: string | null;
  toCode: string | null;
  source: "web" | "android" | "ios";
  startedAt: string;
  lastPointAt: string | null;
  endedAt: string | null;
  endReason: string | null;
}

export interface PointIn {
  lat: number;
  lon: number;
  accuracy?: number | null;
  speed?: number | null;
  heading?: number | null;
  /** When the phone took the fix, epoch ms. */
  at: number;
  kind?: "gps" | "cell";
}

export interface StoredPoint extends PointIn {
  id: string;
  journeyId: string;
  userId: string;
  trainNumber: string;
  runDate: string;
}

const iso = (v: unknown) => (v ? new Date(v as string).toISOString() : null);
const dateOnly = (v: unknown) => (v instanceof Date ? v.toISOString().slice(0, 10) : String(v).slice(0, 10));

function mapJourney(r: any): Journey {
  return {
    id: r.id,
    trainNumber: r.train_number,
    runDate: dateOnly(r.run_date),
    fromCode: r.from_code ?? null,
    toCode: r.to_code ?? null,
    source: r.source,
    startedAt: iso(r.started_at)!,
    lastPointAt: iso(r.last_point_at),
    endedAt: iso(r.ended_at),
    endReason: r.end_reason ?? null,
  };
}

/** Starts a journey, ending any other the rider still has open (one at a time). */
export async function startJourney(
  userId: string,
  input: { trainNumber: string; runDate: string; fromCode: string | null; toCode: string | null; source: "web" | "android" | "ios"; consentVersion: number },
): Promise<Journey> {
  const client = await pool.connect();
  try {
    await client.query("BEGIN");
    await client.query(`UPDATE rail_journeys SET ended_at = now(), end_reason = 'replaced' WHERE user_id = $1 AND ended_at IS NULL`, [userId]);
    const r = await client.query(
      `INSERT INTO rail_journeys (user_id, train_number, run_date, from_code, to_code, source, consent_version, consent_at)
       VALUES ($1,$2,$3,$4,$5,$6,$7, now()) RETURNING *`,
      [userId, input.trainNumber, input.runDate, input.fromCode, input.toCode, input.source, input.consentVersion],
    );
    await client.query("COMMIT");
    return mapJourney(r.rows[0]);
  } catch (err) {
    await client.query("ROLLBACK").catch(() => undefined);
    throw err;
  } finally {
    client.release();
  }
}

export async function activeJourney(userId: string): Promise<Journey | null> {
  const r = await pool.query(`SELECT * FROM rail_journeys WHERE user_id = $1 AND ended_at IS NULL`, [userId]);
  return r.rowCount ? mapJourney(r.rows[0]) : null;
}

export async function endJourney(userId: string, journeyId: string, reason: "user" | "arrived"): Promise<Journey | null> {
  const r = await pool.query(
    `UPDATE rail_journeys SET ended_at = now(), end_reason = $3 WHERE id = $1 AND user_id = $2 AND ended_at IS NULL RETURNING *`,
    [journeyId, userId, reason],
  );
  return r.rowCount ? mapJourney(r.rows[0]) : null;
}

/**
 * Stores a batch of places for the rider's own open journey. Places too old,
 * from the future, or with impossible numbers are dropped here; round 7
 * checks each one against the train's route.
 */
export async function addPoints(
  userId: string,
  journeyId: string,
  points: PointIn[],
  nowMs = Date.now(),
): Promise<{ journey: Journey; stored: StoredPoint[]; dropped: number } | null> {
  const j = await pool.query(`SELECT * FROM rail_journeys WHERE id = $1 AND user_id = $2 AND ended_at IS NULL`, [journeyId, userId]);
  if (j.rowCount === 0) return null;
  const journey = mapJourney(j.rows[0]);
  const oldest = nowMs - config.rail.maxPointAgeMin * 60_000;
  const ok = points.filter((p) => p.at >= oldest && p.at <= nowMs + 2 * 60_000 && Number.isFinite(p.lat) && Number.isFinite(p.lon));
  const dropped = points.length - ok.length;
  if (ok.length === 0) return { journey, stored: [], dropped };
  const r = await pool.query(
    `INSERT INTO rail_points (journey_id, user_id, train_number, run_date, kind, lat, lon, accuracy_m, speed_mps, heading, recorded_at)
     SELECT $1, $2, $3, $4, k, la, lo, ac, sp, hd, to_timestamp(t / 1000.0)
       FROM unnest($5::text[], $6::double precision[], $7::double precision[], $8::real[], $9::real[], $10::real[], $11::double precision[])
         AS u(k, la, lo, ac, sp, hd, t)
     RETURNING id`,
    [
      journeyId,
      userId,
      journey.trainNumber,
      journey.runDate,
      ok.map((p) => p.kind ?? "gps"),
      ok.map((p) => p.lat),
      ok.map((p) => p.lon),
      ok.map((p) => p.accuracy ?? null),
      ok.map((p) => p.speed ?? null),
      ok.map((p) => p.heading ?? null),
      ok.map((p) => p.at),
    ],
  );
  await pool.query(
    `UPDATE rail_journeys SET last_point_at = greatest(coalesce(last_point_at, to_timestamp(0)), to_timestamp($2 / 1000.0)) WHERE id = $1`,
    [journeyId, Math.max(...ok.map((p) => p.at))],
  );
  const stored: StoredPoint[] = ok.map((p, i) => ({ ...p, id: String(r.rows[i].id), journeyId, userId, trainNumber: journey.trainNumber, runDate: journey.runDate }));
  return { journey, stored, dropped };
}

/** Clean-up (railRetentionJob): delete old raw places and end journeys that went quiet or ran too long. */
export async function railRetention(): Promise<{ pointsDeleted: number; journeysEnded: number }> {
  const del = await pool.query(`DELETE FROM rail_points WHERE received_at < now() - make_interval(hours => $1)`, [config.rail.pointRetentionHours]);
  const end = await pool.query(
    `UPDATE rail_journeys SET ended_at = now(), end_reason = 'stale'
      WHERE ended_at IS NULL
        AND (coalesce(last_point_at, started_at) < now() - make_interval(mins => $1)
             OR started_at < now() - make_interval(hours => $2))`,
    [config.rail.journeyIdleMin, config.rail.journeyMaxHours],
  );
  return { pointsDeleted: del.rowCount ?? 0, journeysEnded: end.rowCount ?? 0 };
}
