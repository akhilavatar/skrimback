// -----------------------------------------------------------------------------
// src/services/rail/importService.ts — Skrim Rail round 1.
//
// Writes a checked timetable dataset (src/data/rail/dataset.ts) to the rail_*
// tables in one transaction. Stations are upserted (a later file with no map
// place never wipes a place an earlier file had). Each train in the dataset
// replaces that train's old stops; trains not in the dataset are left alone,
// so files can be imported one after another (seed first, corrections later).
// It takes the pool as an argument and never imports the app's config, so the
// import tool can run with only DATABASE_URL set.
// -----------------------------------------------------------------------------
import type { PoolClient } from "pg";
import type { RailDataset } from "../../data/rail/dataset.js";
import type { BuiltRoute } from "./routeBuild.js";

/** Anything that hands out a client: the app's pool, or the import tool's own (which doesn't load the app's config). */
export interface ConnectsLikeAPool {
  connect(): Promise<PoolClient>;
}

export interface DataSourceInput {
  id: string;
  name: string;
  licence: string;
  attribution: string;
  url?: string | null;
  version: string;
  notes?: string | null;
}

export interface ImportCounts {
  stations: number;
  trains: number;
  stops: number;
}

const CHUNK = 2000;

export async function upsertSource(client: PoolClient, s: DataSourceInput): Promise<void> {
  await client.query(
    `INSERT INTO rail_data_sources (id, name, licence, attribution, url, version, notes, imported_at)
     VALUES ($1,$2,$3,$4,$5,$6,$7, now())
     ON CONFLICT (id) DO UPDATE SET name = EXCLUDED.name, licence = EXCLUDED.licence, attribution = EXCLUDED.attribution,
       url = EXCLUDED.url, version = EXCLUDED.version, notes = EXCLUDED.notes, imported_at = now()`,
    [s.id, s.name, s.licence, s.attribution, s.url ?? null, s.version, s.notes ?? null],
  );
}

export async function writeDataset(db: ConnectsLikeAPool, ds: RailDataset, source: DataSourceInput): Promise<ImportCounts> {
  const client = await db.connect();
  let stops = 0;
  try {
    await client.query("BEGIN");
    await upsertSource(client, source);

    for (let i = 0; i < ds.stations.length; i += CHUNK) {
      const part = ds.stations.slice(i, i + CHUNK);
      await client.query(
        `INSERT INTO rail_stations (code, name, alt_names, state, zone, lat, lon, source_id, updated_at)
         SELECT code, name, ARRAY(SELECT json_array_elements_text(alt_json::json)), state, zone, lat, lon, $8, now()
           FROM unnest($1::text[], $2::text[], $3::text[], $4::text[], $5::double precision[], $6::double precision[], $7::text[])
             AS u(code, name, state, zone, lat, lon, alt_json)
         ON CONFLICT (code) DO UPDATE SET
           name = EXCLUDED.name,
           alt_names = CASE WHEN cardinality(EXCLUDED.alt_names) > 0 THEN EXCLUDED.alt_names ELSE rail_stations.alt_names END,
           state = coalesce(EXCLUDED.state, rail_stations.state),
           zone = coalesce(EXCLUDED.zone, rail_stations.zone),
           lat = coalesce(EXCLUDED.lat, rail_stations.lat),
           lon = coalesce(EXCLUDED.lon, rail_stations.lon),
           source_id = EXCLUDED.source_id,
           updated_at = now()`,
        [
          part.map((s) => s.code),
          part.map((s) => s.name),
          part.map((s) => s.state ?? null),
          part.map((s) => s.zone ?? null),
          part.map((s) => s.lat),
          part.map((s) => s.lon),
          part.map((s) => JSON.stringify(s.altNames ?? [])),
          source.id,
        ],
      );
    }

    for (const t of ds.trains) {
      const first = t.stops[0];
      const last = t.stops[t.stops.length - 1];
      await client.query(
        `INSERT INTO rail_trains (number, name, train_type, run_days, run_days_checked, from_code, to_code, active, source_id, updated_at)
         VALUES ($1,$2,$3,$4,$5,$6,$7,true,$8, now())
         ON CONFLICT (number) DO UPDATE SET name = EXCLUDED.name, train_type = coalesce(EXCLUDED.train_type, rail_trains.train_type),
           run_days = EXCLUDED.run_days, run_days_checked = EXCLUDED.run_days_checked, from_code = EXCLUDED.from_code,
           to_code = EXCLUDED.to_code, active = true, source_id = EXCLUDED.source_id, updated_at = now()`,
        [t.number, t.name, t.type, t.runDays, t.runDaysChecked, first.code, last.code, source.id],
      );
      await client.query(`DELETE FROM rail_train_stops WHERE train_number = $1`, [t.number]);
      await client.query(
        `INSERT INTO rail_train_stops (train_number, seq, station_code, arr_min, dep_min, km)
         SELECT $1, * FROM unnest($2::int[], $3::text[], $4::int[], $5::int[], $6::double precision[])`,
        [t.number, t.stops.map((s) => s.seq), t.stops.map((s) => s.code), t.stops.map((s) => s.arr), t.stops.map((s) => s.dep), t.stops.map((s) => s.km)],
      );
      stops += t.stops.length;
    }
    await client.query("COMMIT");
  } catch (err) {
    await client.query("ROLLBACK").catch(() => undefined);
    throw err;
  } finally {
    client.release();
  }
  return { stations: ds.stations.length, trains: ds.trains.length, stops };
}

/** Round 2: writes route lines (one per train) and their data source, in one transaction. */
export async function writeRoutes(db: ConnectsLikeAPool, routes: Array<{ trainNumber: string; route: BuiltRoute }>, source: DataSourceInput): Promise<number> {
  const client = await db.connect();
  try {
    await client.query("BEGIN");
    await upsertSource(client, source);
    for (const { trainNumber, route } of routes) {
      await client.query(
        `INSERT INTO rail_routes (train_number, points, stop_km, length_km, kind, source_id, built_at)
         SELECT $1, $2::jsonb, $3::jsonb, $4, $5, $6, now() WHERE EXISTS (SELECT 1 FROM rail_trains WHERE number = $1)
         ON CONFLICT (train_number) DO UPDATE SET points = EXCLUDED.points, stop_km = EXCLUDED.stop_km, length_km = EXCLUDED.length_km,
           kind = EXCLUDED.kind, source_id = EXCLUDED.source_id, built_at = now()`,
        [trainNumber, JSON.stringify(route.points), JSON.stringify(route.stopKm), route.lengthKm, route.kind, source.id],
      );
    }
    await client.query("COMMIT");
  } catch (err) {
    await client.query("ROLLBACK").catch(() => undefined);
    throw err;
  } finally {
    client.release();
  }
  return routes.length;
}
