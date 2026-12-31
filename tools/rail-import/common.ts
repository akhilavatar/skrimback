// -----------------------------------------------------------------------------
// tools/rail-import/common.ts — shared parts of the Skrim Rail data tools:
// flags, reading a timetable in any of the three shapes, and the two ways of
// writing (straight to a database, or an SQL file for the local Docker one).
// -----------------------------------------------------------------------------
import { readFileSync, writeFileSync } from "node:fs";
import { dirname } from "node:path";
import pg from "pg";
import { checkDataset, fillTypes, readDatameet, readGovCsv, readOwnJson, type DatasetIssue, type RailDataset } from "../../src/data/rail/dataset.js";
import type { ConnectsLikeAPool, DataSourceInput } from "../../src/services/rail/importService.js";

export function arg(name: string): string | undefined {
  const i = process.argv.indexOf(`--${name}`);
  return i >= 0 ? process.argv[i + 1] : undefined;
}
export function need(name: string): string {
  const v = arg(name);
  if (!v) {
    console.error(`Missing --${name}`);
    process.exit(2);
  }
  return v;
}
export const flag = (name: string) => process.argv.includes(`--${name}`);

/** Reads --format gov-csv|datameet|own (with --file or --stations/--trains/--schedules) and checks it. */
export function readTimetable(): { dataset: RailDataset; issues: DatasetIssue[]; dropped: { trains: number; stations: number }; dir: string; fatal: boolean } {
  const format = need("format");
  let read: { dataset: RailDataset; issues: DatasetIssue[] };
  let dir: string;
  if (format === "gov-csv") {
    const file = need("file");
    read = readGovCsv(readFileSync(file, "utf8"));
    dir = dirname(file);
  } else if (format === "datameet") {
    const st = need("stations");
    read = readDatameet(JSON.parse(readFileSync(st, "utf8")), JSON.parse(readFileSync(need("trains"), "utf8")), JSON.parse(readFileSync(need("schedules"), "utf8")));
    dir = dirname(st);
  } else if (format === "own") {
    const file = need("file");
    read = readOwnJson(JSON.parse(readFileSync(file, "utf8")));
    dir = dirname(file);
  } else {
    console.error("--format must be gov-csv, datameet or own");
    process.exit(2);
  }
  // --places: a datameet stations.json (or our own JSON) whose places fill stations that have none
  const placesFile = arg("places");
  if (placesFile) {
    const raw = JSON.parse(readFileSync(placesFile, "utf8"));
    const extra = Array.isArray(raw?.features) ? readDatameet(raw, { features: [] }, []).dataset.stations : readOwnJson(raw).dataset.stations;
    const byCode = new Map(extra.map((s) => [s.code, s]));
    for (const s of read.dataset.stations) {
      const e = byCode.get(s.code);
      if (e && (s.lat === null || s.lon === null)) { s.lat = e.lat; s.lon = e.lon; }
    }
  }
  // --types: a datameet trains.json whose train types fill trains that have none
  const typesFile = arg("types");
  if (typesFile) fillTypes(read.dataset, JSON.parse(readFileSync(typesFile, "utf8")));
  const checked = checkDataset(read.dataset);
  const fatal = read.issues.some((i) => i.code === "missing_column" || i.code === "empty");
  return { dataset: checked.dataset, issues: [...read.issues, ...checked.issues], dropped: checked.dropped, dir, fatal };
}

export function sourceFromFlags(): DataSourceInput {
  return {
    id: need("source-id"),
    name: need("source-name"),
    licence: need("licence"),
    attribution: need("attribution"),
    url: arg("url") ?? null,
    version: need("version"),
    notes: arg("notes") ?? null,
  };
}

/** A SQL literal for one query parameter (every array parameter in importService.ts has a cast after it). */
function literal(v: unknown): string {
  if (v === null || v === undefined) return "NULL";
  if (Array.isArray(v)) return `ARRAY[${v.map(literal).join(",")}]`;
  if (typeof v === "number") return Number.isFinite(v) ? String(v) : "NULL";
  if (typeof v === "boolean") return v ? "true" : "false";
  return `'${String(v).replace(/'/g, "''")}'`;
}

/**
 * Runs `write` against a database: an SQL file when --sql-out is given,
 * otherwise DATABASE_URL (PGSSLMODE=no-verify for production).
 */
export async function withDatabase<T>(write: (db: ConnectsLikeAPool) => Promise<T>): Promise<T> {
  const sqlOut = arg("sql-out");
  if (sqlOut) {
    const lines: string[] = [];
    const recorder: ConnectsLikeAPool = {
      connect: async () =>
        ({
          query: async (text: string, params: unknown[] = []) => {
            lines.push(`${text.replace(/\$(\d+)/g, (_m, n: string) => literal(params[Number(n) - 1]))};`);
            return { rows: [], rowCount: 0 };
          },
          release: () => undefined,
        }) as unknown as pg.PoolClient,
    };
    const out = await write(recorder);
    writeFileSync(sqlOut, lines.join("\n") + "\n");
    console.log(`SQL written to ${sqlOut}. Load it with:\n  docker compose -f docker-compose.local.yml exec -T postgres psql -U skrimchat -d skrimchat_signaling < ${sqlOut}`);
    return out;
  }
  const url = process.env.DATABASE_URL;
  if (!url) {
    console.error("Set DATABASE_URL, or pass --sql-out FILE.");
    process.exit(2);
  }
  const db = new pg.Pool({ connectionString: url, ssl: process.env.PGSSLMODE === "no-verify" ? { rejectUnauthorized: false } : undefined });
  try {
    return await write(db);
  } finally {
    await db.end();
  }
}
