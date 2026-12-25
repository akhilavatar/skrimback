// -----------------------------------------------------------------------------
// tools/rail-import/import.ts — Skrim Rail round 1: load a timetable file.
//
// Run from the skrimback folder on your computer (not inside the app image):
//
//   npx tsx tools/rail-import/import.ts --format gov-csv --file ./rail-data/timetable.csv \
//     --source-id govin-timetable --source-name "Indian Railways Train Time Table (data.gov.in)" \
//     --licence "Government Open Data License - India" --attribution "Timetable: Open Government Data Platform India" \
//     --version 2026-01 [--places ./rail-data/stations.json] [--dry-run] [--sql-out ./rail-data/timetable.sql]
//
// Formats: gov-csv (one CSV), datameet (--stations, --trains, --schedules),
// own (one JSON in our own shape, see src/data/rail/dataset.ts).
// --places fills stations that have no map place from a datameet stations.json.
// Every problem found is written to rail-import-report.json next to the file.
// --dry-run checks the file and writes the report without touching the database.
// --sql-out FILE writes the changes as SQL for the local Docker database (see README.md);
// without it, DATABASE_URL is used.
// -----------------------------------------------------------------------------
import { writeFileSync } from "node:fs";
import { join } from "node:path";
import { flag, readTimetable, sourceFromFlags, withDatabase } from "./common.js";
import { writeDataset } from "../../src/services/rail/importService.js";

const t = readTimetable();
const errors = t.issues.filter((i) => i.level === "error");
const reportPath = join(t.dir, "rail-import-report.json");
writeFileSync(reportPath, JSON.stringify({ stations: t.dataset.stations.length, trains: t.dataset.trains.length, dropped: t.dropped, issues: t.issues }, null, 2));
console.log(`Read ${t.dataset.stations.length} stations and ${t.dataset.trains.length} trains. Dropped ${t.dropped.trains} trains and ${t.dropped.stations} stations. ${errors.length} errors, ${t.issues.length - errors.length} warnings. Report: ${reportPath}`);
if (t.fatal) process.exit(1);
if (flag("dry-run")) process.exit(0);

const source = sourceFromFlags();
const counts = await withDatabase((db) => writeDataset(db, t.dataset, source));
console.log(`Written: ${counts.stations} stations, ${counts.trains} trains, ${counts.stops} stops.`);
