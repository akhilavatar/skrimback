// -----------------------------------------------------------------------------
// src/services/rail/privacyService.ts — Skrim Rail round 12: your own data.
//
// mySummary: what Skrim Rail keeps about the caller (counts and dates only).
// deleteMine: deletes all of it at the caller's own request: open journey
// ended and dropped from the live place, raw places, journeys, reports,
// share links (they stop working at once), follows, the travel log, Station Khoj games and
// "This time is wrong" notes. Timetable data and the
// train's combined live place (which carries no account) are not theirs.
// -----------------------------------------------------------------------------
import { pool } from "../../db/pool.js";
import { redis } from "../../redis/client.js";
import { config } from "../../config.js";
import { dropRider } from "./crowdService.js";

const dateOnly = (v: unknown) => (v instanceof Date ? v.toISOString().slice(0, 10) : String(v).slice(0, 10));

export interface RailDataSummary {
  journeys: number;
  openJourney: { trainNumber: string; runDate: string } | null;
  places: number;
  oldestPlaceAt: string | null;
  reports: number;
  shares: number;
  follows: number;
  /** Live-map round 6: trips in the travel log. */
  trips: number;
  /** Live-map round 8: days of Station Khoj played. */
  games: number;
  /** "This time is wrong" notes. */
  timeIssues: number;
  consentVersion: number | null;
  consentAt: string | null;
  pointRetentionHours: number;
  reportRetentionDays: number;
}

export async function mySummary(userId: string): Promise<RailDataSummary> {
  const r = await pool.query(
    `SELECT
       (SELECT count(*) FROM rail_journeys WHERE user_id = $1)::int AS journeys,
       (SELECT count(*) FROM rail_points WHERE user_id = $1)::int AS places,
       (SELECT min(received_at) FROM rail_points WHERE user_id = $1) AS oldest,
       (SELECT count(*) FROM rail_reports WHERE user_id = $1)::int AS reports,
       (SELECT count(*) FROM rail_shares WHERE user_id = $1 AND revoked_at IS NULL AND expires_at > now())::int AS shares,
       (SELECT count(*) FROM rail_watches WHERE user_id = $1 AND expires_at > now())::int AS follows,
       (SELECT count(*) FROM rail_trips WHERE user_id = $1)::int AS trips,
       (SELECT count(*) FROM rail_station_plays WHERE user_id = $1)::int AS games,
       (SELECT count(*) FROM rail_time_issues WHERE user_id = $1)::int AS time_issues`,
    [userId],
  );
  const open = await pool.query(`SELECT train_number, run_date FROM rail_journeys WHERE user_id = $1 AND ended_at IS NULL LIMIT 1`, [userId]);
  const consent = await pool.query(`SELECT consent_version, consent_at FROM rail_journeys WHERE user_id = $1 ORDER BY consent_at DESC LIMIT 1`, [userId]);
  const x = r.rows[0];
  return {
    journeys: x.journeys,
    openJourney: open.rows[0] ? { trainNumber: open.rows[0].train_number, runDate: dateOnly(open.rows[0].run_date) } : null,
    places: x.places,
    oldestPlaceAt: x.oldest ? new Date(x.oldest).toISOString() : null,
    reports: x.reports,
    shares: x.shares,
    follows: x.follows,
    trips: x.trips,
    games: x.games,
    timeIssues: x.time_issues,
    consentVersion: consent.rows[0]?.consent_version ?? null,
    consentAt: consent.rows[0] ? new Date(consent.rows[0].consent_at).toISOString() : null,
    pointRetentionHours: config.rail.pointRetentionHours,
    reportRetentionDays: config.rail.reportRetentionDays,
  };
}

export interface RailDeleteResult { journeys: number; places: number; reports: number; shares: number; follows: number; trips: number; games: number; timeIssues: number }

export async function deleteMine(userId: string): Promise<RailDeleteResult> {
  const open = await pool.query(`SELECT id, train_number, run_date FROM rail_journeys WHERE user_id = $1 AND ended_at IS NULL`, [userId]);
  for (const j of open.rows as any[]) await dropRider(j.train_number, dateOnly(j.run_date), j.id);
  await redis.del(`rail:rej:${userId}`);
  const client = await pool.connect();
  try {
    await client.query("BEGIN");
    const places = await client.query(`DELETE FROM rail_points WHERE user_id = $1`, [userId]);
    const journeys = await client.query(`DELETE FROM rail_journeys WHERE user_id = $1`, [userId]);
    const reports = await client.query(`DELETE FROM rail_reports WHERE user_id = $1`, [userId]);
    const shares = await client.query(`DELETE FROM rail_shares WHERE user_id = $1`, [userId]);
    const follows = await client.query(`DELETE FROM rail_watches WHERE user_id = $1`, [userId]);
    const trips = await client.query(`DELETE FROM rail_trips WHERE user_id = $1`, [userId]);
    const games = await client.query(`DELETE FROM rail_station_plays WHERE user_id = $1`, [userId]);
    const timeIssues = await client.query(`DELETE FROM rail_time_issues WHERE user_id = $1`, [userId]);
    await client.query("COMMIT");
    return { journeys: journeys.rowCount ?? 0, places: places.rowCount ?? 0, reports: reports.rowCount ?? 0, shares: shares.rowCount ?? 0, follows: follows.rowCount ?? 0, trips: trips.rowCount ?? 0, games: games.rowCount ?? 0, timeIssues: timeIssues.rowCount ?? 0 };
  } catch (err) {
    await client.query("ROLLBACK").catch(() => undefined);
    throw err;
  } finally {
    client.release();
  }
}
