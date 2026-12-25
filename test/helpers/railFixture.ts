// -----------------------------------------------------------------------------
// Skrim Rail test data: four made-up stations on a line running north from
// (78.0, 17.0), and one made-up daily train T9901 calling at all four.
//   XTA dep 06:00 (km 0) · XTB 07:00–07:05 (km 60) · XTC 08:30–08:35 (km 160) · XTD arr 10:00 (km 260)
// Written with the real import code (writeDataset / writeRoutes).
// -----------------------------------------------------------------------------
import { pool } from "../../src/db/pool.js";
import { cumulativeKm, type LonLat } from "../../src/data/rail/geo.js";
import { writeDataset, writeRoutes } from "../../src/services/rail/importService.js";

const KM_PER_DEG_LAT = 111.2;
export const RAIL_FIXTURE = {
  train: "T9901",
  stations: [
    { code: "XTA", name: "Test Alpha", km: 0 },
    { code: "XTB", name: "Test Beta", km: 60 },
    { code: "XTC", name: "Test Gamma", km: 160 },
    { code: "XTD", name: "Test Delta", km: 260 },
  ],
} as const;

export const fixturePlace = (km: number): LonLat => [78, 17 + km / KM_PER_DEG_LAT];

export async function seedRailFixture(): Promise<void> {
  const { train, stations } = RAIL_FIXTURE;
  await writeDataset(
    pool,
    {
      stations: stations.map((s) => ({ code: s.code, name: s.name, lat: fixturePlace(s.km)[1], lon: 78 })),
      trains: [
        {
          number: train,
          name: "Test Express",
          type: "Exp",
          runDays: 127,
          runDaysChecked: true,
          stops: [
            { seq: 1, code: "XTA", arr: null, dep: 360, km: 0 },
            { seq: 2, code: "XTB", arr: 420, dep: 425, km: 60 },
            { seq: 3, code: "XTC", arr: 510, dep: 515, km: 160 },
            { seq: 4, code: "XTD", arr: 600, dep: null, km: 260 },
          ],
        },
      ],
    },
    { id: "test-fixture", name: "Test fixture", licence: "test", attribution: "test", version: "1" },
  );
  const points = [0, 60, 160, 260].map(fixturePlace);
  const cum = cumulativeKm(points);
  await writeRoutes(pool, [{ trainNumber: train, route: { points, stopKm: cum, lengthKm: cum[cum.length - 1], kind: "tracks" } }], {
    id: "test-fixture",
    name: "Test fixture",
    licence: "test",
    attribution: "test",
    version: "1",
  });
}

export async function clearRailFixture(): Promise<void> {
  await pool.query(`DELETE FROM rail_trains WHERE number = $1`, [RAIL_FIXTURE.train]).catch(() => undefined);
}
