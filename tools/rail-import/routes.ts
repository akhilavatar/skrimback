// -----------------------------------------------------------------------------
// tools/rail-import/routes.ts — Skrim Rail round 2: build route lines.
//
// 1. Get OpenStreetMap's India file (india-latest.osm.pbf from Geofabrik) and
//    keep only railway lines, then turn them into GeoJSON (needs osmium-tool
//    and GDAL on your computer):
//      osmium tags-filter india-latest.osm.pbf w/railway=rail -o india-rail.osm.pbf
//      ogr2ogr -f GeoJSON india-rail.geojson india-rail.osm.pbf lines
// 2. Run with the SAME timetable flags you imported, plus the lines file:
//      node --max-old-space-size=8192 node_modules/.bin/tsx tools/rail-import/routes.ts \
//        --format gov-csv --file ./rail-data/timetable.csv --places ./rail-data/stations.json \
//        --lines ./rail-data/india-rail.geojson --version 2026-12-25 \
//        [--trains 12723,12724] [--sql-out ./rail-data/routes.sql]
//
// The routes are made from OpenStreetMap data (ODbL): the app credits
// "© OpenStreetMap contributors". Writing a route doesn't publish the
// changed map data, so ODbL's share-alike doesn't apply to SkrimChat's code.
// -----------------------------------------------------------------------------
import { readFileSync } from "node:fs";
import { arg, need, readTimetable, withDatabase } from "./common.js";
import { TrackGraph, buildRoute, type BuiltRoute } from "../../src/services/rail/routeBuild.js";
import { writeRoutes } from "../../src/services/rail/importService.js";

const t = readTimetable();
if (t.fatal) process.exit(1);
console.log("Reading railway lines…");
const graph = TrackGraph.fromGeoJson(JSON.parse(readFileSync(need("lines"), "utf8")));
console.log(`${graph.size} track points.`);

const only = arg("trains") ? new Set(arg("trains")!.split(",").map((s) => s.trim().toUpperCase())) : null;
const places = new Map(t.dataset.stations.map((s) => [s.code, s.lat !== null && s.lon !== null ? ([s.lon, s.lat] as [number, number]) : null]));
const built: Array<{ trainNumber: string; route: BuiltRoute }> = [];
const counts = { tracks: 0, mixed: 0, straight: 0, none: 0 };
for (const train of t.dataset.trains) {
  if (only && !only.has(train.number)) continue;
  const route = buildRoute(graph, train.stops.map((s) => ({ code: s.code, place: places.get(s.code) ?? null, km: s.km })));
  if (!route) { counts.none++; continue; }
  counts[route.kind]++;
  built.push({ trainNumber: train.number, route });
  if (built.length % 500 === 0) console.log(`${built.length} routes…`);
}
console.log(`Built ${built.length} routes: ${counts.tracks} on tracks all the way, ${counts.mixed} partly straight, ${counts.straight} straight only; ${counts.none} trains had fewer than 2 stations with a place.`);

const n = await withDatabase((db) =>
  writeRoutes(db, built, {
    id: "osm-rail",
    name: "OpenStreetMap railway lines",
    licence: "Open Database License (ODbL) 1.0",
    attribution: "© OpenStreetMap contributors",
    url: "https://www.openstreetmap.org/copyright",
    version: need("version"),
    notes: "Route lines built by tools/rail-import/routes.ts",
  }),
);
console.log(`Written: ${n} routes.`);
