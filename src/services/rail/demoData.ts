// -----------------------------------------------------------------------------
// src/services/rail/demoData.ts — Skrim Rail demo train, for local testing only.
//
// One pretend daily train, DEMO1 "Skrim Demo Express", over six made-up
// stations (DEMOA … DEMOF) across central India, with a route line so the
// map, the 3D map and "where is the train now" all have something to show.
// It runs from 00:10 to 23:50 every day, so it is always on its way.
//
// Loaded at server start only when RAIL_DEMO_DATA=true and NODE_ENV isn't
// production (config.rail.demoData). docker-compose.local.yml turns it on.
// Writing it again on every start is safe: an import replaces only its own
// trains, stations and route.
// -----------------------------------------------------------------------------
import { checkDataset, type RailDataset } from "../../data/rail/dataset.js";
import { cumulativeKm, type LonLat } from "../../data/rail/geo.js";
import { writeDataset, writeRoutes, type ConnectsLikeAPool, type DataSourceInput } from "./importService.js";

export const RAIL_DEMO_TRAIN = "DEMO1";

export const RAIL_DEMO_SOURCE: DataSourceInput = {
  id: "skrim-demo",
  name: "Skrim Rail demo data (made up, local testing only)",
  licence: "Made up for testing",
  attribution: "Demo train: made up for testing",
  version: "1",
  notes: "Loaded only when RAIL_DEMO_DATA=true outside production.",
};

const STATIONS = [
  { code: "DEMOA", name: "Demo Aranya" },
  { code: "DEMOB", name: "Demo Bhavanpur" },
  { code: "DEMOC", name: "Demo Chandragiri" },
  { code: "DEMOD", name: "Demo Devgarh" },
  { code: "DEMOE", name: "Demo Ektapur" },
  { code: "DEMOF", name: "Demo Phoolnagar" },
] as const;

/**
 * The route: a gentle arc from about 73.5°E 20.0°N to 85.0°E 22.0°N, with
 * points every few km so the train glides smoothly. Station i sits on point
 * i * STEP.
 */
const STEP = 40;
function demoLine(): LonLat[] {
  const n = (STATIONS.length - 1) * STEP;
  const out: LonLat[] = [];
  for (let i = 0; i <= n; i++) {
    const f = i / n;
    const lon = 73.5 + 11.5 * f;
    const lat = 20.0 + 2.0 * f + 1.2 * Math.sin(Math.PI * f);
    out.push([Math.round(lon * 1e5) / 1e5, Math.round(lat * 1e5) / 1e5]);
  }
  return out;
}

/** The demo timetable, its route line and the km of each stop along it. */
export function railDemoData(): { dataset: RailDataset; points: LonLat[]; stopKm: number[]; lengthKm: number } {
  const points = demoLine();
  const cum = cumulativeKm(points);
  const stopKm = STATIONS.map((_, i) => Math.round(cum[i * STEP] * 10) / 10);
  const lengthKm = stopKm[stopKm.length - 1];
  const first = 10; // 00:10
  const last = 23 * 60 + 50; // 23:50
  const halt = 5;
  const moving = last - first - halt * (STATIONS.length - 2);
  let clock = first;
  const stops = STATIONS.map((s, i) => {
    if (i === 0) return { seq: 1, code: s.code, arr: null, dep: first, km: stopKm[0] };
    clock += Math.round((moving * (stopKm[i] - stopKm[i - 1])) / lengthKm);
    const isLast = i === STATIONS.length - 1;
    const arr = isLast ? last : clock;
    const stop = { seq: i + 1, code: s.code, arr, dep: isLast ? null : arr + halt, km: stopKm[i] };
    clock = arr + halt;
    return stop;
  });
  const dataset: RailDataset = {
    stations: STATIONS.map((s, i) => ({ code: s.code, name: s.name, lat: points[i * STEP][1], lon: points[i * STEP][0], state: null, zone: null, altNames: [] })),
    trains: [{ number: RAIL_DEMO_TRAIN, name: "Skrim Demo Express", type: "Exp", runDays: 127, runDaysChecked: true, stops }],
  };
  return { dataset, points, stopKm, lengthKm };
}

/** Writes the demo train, its stations and its route line. */
export async function seedRailDemo(db: ConnectsLikeAPool): Promise<{ trains: number; stops: number }> {
  const { dataset, points, stopKm, lengthKm } = railDemoData();
  const checked = checkDataset(dataset);
  if (checked.dropped.trains || checked.dropped.stations) throw new Error("Skrim Rail demo data failed its own checks");
  const counts = await writeDataset(db, checked.dataset, RAIL_DEMO_SOURCE);
  await writeRoutes(db, [{ trainNumber: RAIL_DEMO_TRAIN, route: { points, stopKm, lengthKm, kind: "tracks" } }], RAIL_DEMO_SOURCE);
  return { trains: counts.trains, stops: counts.stops };
}
