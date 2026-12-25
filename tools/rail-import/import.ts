// -----------------------------------------------------------------------------
// tools/rail-import/import.ts — Skrim Rail round 1: load a timetable file.
//
// Run from the skrimback folder on your computer (not inside the app image):
//
//   DATABASE_URL=postgres://skrimchat:skrimchat@localhost:5432/skrimchat_signaling \
//   npx tsx tools/rail-import/import.ts --format gov-csv --file ./data/timetable.csv \
//     --source-id govin-timetable --source-name "Indian Railways Train Time Table (data.gov.in)" \
//     --licence "Government Open Data License - India" --attribution "Timetable: Open Government Data Platform India" \
//     --version 2026-01 [--dry-run]
//
// Formats: gov-csv (one CSV), datameet (--stations, --trains, --schedules),
// own (one JSON in our own shape, see src/data/rail/dataset.ts).
// Every problem found is written to rail-import-report.json next to the file.
// --dry-run checks the file and writes the report without touching the database.
// --sql-out FILE writes the same changes as one SQL file instead of connecting,
// for when the database isn't reachable from your computer (the local Docker
// database isn't): then run
//   docker compose -f docker-compose.local.yml exec -T postgres psql -U skrimchat -d skrimchat_signaling < FILE
// -----------------------------------------------------------------------------
import { readFileSync, writeFileSync } from "node:fs";
import { dirname, join } from "node:path";
import pg from "pg";
import { checkDataset, readDatameet, readGovCsv, readOwnJson, type DatasetIssue, type RailDataset } from "../../src/data/rail/dataset.js";
import { writeDataset } from "../../src/services/rail/importService.js";

function arg(name: string): string | undefined {
  const i = process.argv.indexOf(`--${name}`);
  return i >= 0 ? process.argv[i + 1] : undefined;
}
function need(name: string): string {
  const v = arg(name);
  if (!v) {
    console.error(`Missing --${name}`);
    process.exit(2);
  }
  return v;
}

const format = need("format");
const dryRun = process.argv.includes("--dry-run");
let read: { dataset: RailDataset; issues: DatasetIssue[] };
let reportDir: string;
if (format === "gov-csv") {
  const file = need("file");
  read = readGovCsv(readFileSync(file, "utf8"));
  reportDir = dirname(file);
} else if (format === "datameet") {
  const st = need("stations");
  read = readDatameet(JSON.parse(readFileSync(st, "utf8")), JSON.parse(readFileSync(need("trains"), "utf8")), JSON.parse(readFileSync(need("schedules"), "utf8")));
  reportDir = dirname(st);
} else if (format === "own") {
  const file = need("file");
  read = readOwnJson(JSON.parse(readFileSync(file, "utf8")));
  reportDir = dirname(file);
} else {
  console.error("--format must be gov-csv, datameet or own");
  process.exit(2);
}

const checked = checkDataset(read.dataset);
const issues = [...read.issues, ...checked.issues];
const errors = issues.filter((i) => i.level === "error");
const reportPath = join(reportDir, "rail-import-report.json");
writeFileSync(reportPath, JSON.stringify({ format, stations: checked.dataset.stations.length, trains: checked.dataset.trains.length, dropped: checked.dropped, issues }, null, 2));
console.log(`Read ${checked.dataset.stations.length} stations and ${checked.dataset.trains.length} trains. Dropped ${checked.dropped.trains} trains and ${checked.dropped.stations} stations. ${errors.length} errors, ${issues.length - errors.length} warnings. Report: ${reportPath}`);

if (read.issues.some((i) => i.code === "missing_column" || i.code === "empty")) process.exit(1);
if (dryRun) process.exit(0);

const source = {
  id: need("source-id"),
  name: need("source-name"),
  licence: need("licence"),
  attribution: need("attribution"),
  url: arg("url") ?? null,
  version: need("version"),
  notes: arg("notes") ?? null,
};

/** A SQL literal for one query parameter (every array parameter in importService.ts has a cast after it). */
function literal(v: unknown): string {
  if (v === null || v === undefined) return "NULL";
  if (Array.isArray(v)) return `ARRAY[${v.map(literal).join(",")}]`;
  if (typeof v === "number") return Number.isFinite(v) ? String(v) : "NULL";
  if (typeof v === "boolean") return v ? "true" : "false";
  return `'${String(v).replace(/'/g, "''")}'`;
}

const sqlOut = arg("sql-out");
if (sqlOut) {
  const lines: string[] = [];
  const recorder = {
    connect: async () =>
      ({
        query: async (text: string, params: unknown[] = []) => {
          lines.push(`${text.replace(/\$(\d+)/g, (_m, n: string) => literal(params[Number(n) - 1]))};`);
          return { rows: [], rowCount: 0 };
        },
        release: () => undefined,
      }) as unknown as pg.PoolClient,
  };
  const counts = await writeDataset(recorder, checked.dataset, source);
  writeFileSync(sqlOut, lines.join("\n") + "\n");
  console.log(`SQL written to ${sqlOut}: ${counts.stations} stations, ${counts.trains} trains, ${counts.stops} stops.`);
  process.exit(0);
}

const url = process.env.DATABASE_URL;
if (!url) {
  console.error("Set DATABASE_URL to the database to write to.");
  process.exit(2);
}
const db = new pg.Pool({ connectionString: url, ssl: process.env.PGSSLMODE === "no-verify" ? { rejectUnauthorized: false } : undefined });
try {
  const counts = await writeDataset(db, checked.dataset, source);
  console.log(`Written: ${counts.stations} stations, ${counts.trains} trains, ${counts.stops} stops.`);
} finally {
  await db.end();
}
