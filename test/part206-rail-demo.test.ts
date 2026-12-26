// -----------------------------------------------------------------------------
// PART 206 — Skrim Rail demo train (local testing only).
//
// The made-up train DEMO1 passes the import checks, runs nearly all day so it
// is always on its way, and once loaded can be found by search.
// -----------------------------------------------------------------------------
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { getTestServer, type TestServerHandle } from "./helpers/testServer.js";
import { signAccessToken } from "./helpers/testAuth.js";
import { pool } from "../src/db/pool.js";
import { checkDataset } from "../src/data/rail/dataset.js";
import { RAIL_DEMO_TRAIN, railDemoData, seedRailDemo } from "../src/services/rail/demoData.js";

describe("Part 206 — Skrim Rail demo train", () => {
  let server: TestServerHandle;
  const me = `part206-${Date.now().toString(36)}`;
  const http = async (path: string) => {
    const r = await fetch(`${server.baseUrl}${path}`, { headers: { Authorization: `Bearer ${signAccessToken({ subject: me })}` } });
    return { status: r.status, j: (await r.json().catch(() => ({}))) as any };
  };
  beforeAll(async () => {
    server = await getTestServer();
  });
  afterAll(async () => {
    await pool.query(`DELETE FROM rail_trains WHERE number = $1`, [RAIL_DEMO_TRAIN]).catch(() => undefined);
  });

  it("passes the import checks with nothing dropped", () => {
    const { dataset } = railDemoData();
    const c = checkDataset(dataset);
    expect(c.dropped).toEqual({ trains: 0, stations: 0 });
    expect(c.issues.filter((i) => i.level === "error")).toEqual([]);
  });

  it("runs from 00:10 to 23:50 and its stops sit on the route line", () => {
    const { dataset, stopKm, lengthKm, points } = railDemoData();
    const stops = dataset.trains[0].stops;
    expect(stops[0].dep).toBe(10);
    expect(stops[stops.length - 1].arr).toBe(23 * 60 + 50);
    for (let i = 1; i < stops.length; i++) expect(stops[i].arr!).toBeGreaterThan(stops[i - 1].dep!);
    expect(stops.map((s) => s.km)).toEqual(stopKm);
    expect(lengthKm).toBe(stopKm[stopKm.length - 1]);
    expect(points.length).toBeGreaterThan(100);
  });

  it("is found by search once loaded, and loading twice is safe", async () => {
    await seedRailDemo(pool);
    await seedRailDemo(pool);
    const byNo = await http("/rail/search?q=DEMO1");
    expect(byNo.status).toBe(200);
    expect(byNo.j.trains[0]).toMatchObject({ number: RAIL_DEMO_TRAIN, fromCode: "DEMOA", toCode: "DEMOF" });
    const t = await http(`/rail/trains/${RAIL_DEMO_TRAIN}`);
    expect(t.status).toBe(200);
  });
});
