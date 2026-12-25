// -----------------------------------------------------------------------------
// PART 198 — Skrim Rail round 14: phone towers.
//
// Reading OpenCellID lines (Indian towers only); how rough a tower place is;
// a rider's tower ids become a place (unknown towers are dropped, the ids
// aren't stored); a train with only tower places shows "cell_based".
// -----------------------------------------------------------------------------
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { getTestServer, type TestServerHandle } from "./helpers/testServer.js";
import { signAccessToken } from "./helpers/testAuth.js";
import { pool } from "../src/db/pool.js";
import { redis } from "../src/redis/client.js";
import { config } from "../src/config.js";
import { cellAccuracyM, parseOpenCellIdLine } from "../src/data/rail/cells.js";
import { resolveCellPoints, writeCells } from "../src/services/rail/cellService.js";
import { clearTrainCache } from "../src/services/rail/liveService.js";
import { clearRailFixture, fixturePlace, RAIL_FIXTURE, seedRailFixture } from "./helpers/railFixture.js";

describe("Part 198 — tower rules (pure)", () => {
  it("reads Indian towers and skips the rest", () => {
    expect(parseOpenCellIdLine("LTE,405,861,1234,56789012,0,78.4867,17.385,1500,12,1,1459813769,1700000000,0")).toEqual({ radio: "LTE", mcc: 405, mnc: 861, lac: 1234, cid: 56789012, lat: 17.385, lon: 78.4867, rangeM: 1500, samples: 12 });
    expect(parseOpenCellIdLine("GSM,310,260,1,2,0,-122,37,100,1,1,0,0,0")).toBeNull();
    expect(parseOpenCellIdLine("radio,mcc,net,area,cell,unit,lon,lat,range,samples")).toBeNull();
    expect(parseOpenCellIdLine("UMTS,404,10,5,7,0,0,0,100,1,1,0,0,0")).toBeNull(); // place outside India
  });
  it("keeps tower accuracy between 500 m and 10 km", () => {
    expect(cellAccuracyM(100)).toBe(500);
    expect(cellAccuracyM(3000)).toBe(3000);
    expect(cellAccuracyM(50_000)).toBe(10_000);
  });
});

describe("Part 198 — tower places from riders", () => {
  let server: TestServerHandle;
  const stamp = Date.now().toString(36);
  const rider = `part198-a-${stamp}`;
  const known = { radio: "LTE", mcc: 404, mnc: 990, lac: 7001, cid: 900001 };
  const http = async (who: string, method: string, path: string, body?: unknown) => {
    const r = await fetch(`${server.baseUrl}${path}`, { method, headers: { Authorization: `Bearer ${signAccessToken({ subject: who })}`, "Content-Type": "application/json" }, body: body ? JSON.stringify(body) : undefined });
    return { status: r.status, j: (await r.json().catch(() => ({}))) as any };
  };
  beforeAll(async () => {
    server = await getTestServer();
    await seedRailFixture();
    clearTrainCache();
    const [lon, lat] = fixturePlace(100);
    await writeCells(pool, [{ ...known, radio: "LTE", lat, lon: lon + 0.005, rangeM: 1200, samples: 5 }], null);
  });
  afterAll(async () => {
    const j = await pool.query(`SELECT run_date FROM rail_journeys WHERE user_id = $1 LIMIT 1`, [rider]).catch(() => ({ rows: [] as any[] }));
    for (const r of j.rows) {
      const d = r.run_date instanceof Date ? r.run_date.toISOString().slice(0, 10) : String(r.run_date).slice(0, 10);
      await redis.del(`rail:fix:${RAIL_FIXTURE.train}:${d}`, `rail:last:${RAIL_FIXTURE.train}:${d}`);
    }
    await pool.query(`DELETE FROM rail_points WHERE user_id = $1`, [rider]).catch(() => undefined);
    await pool.query(`DELETE FROM rail_journeys WHERE user_id = $1`, [rider]).catch(() => undefined);
    await pool.query(`DELETE FROM rail_cells WHERE mnc = 990 AND lac = 7001`).catch(() => undefined);
    await clearRailFixture();
  });

  it("looks towers up and drops unknown ones", async () => {
    const now = Date.now();
    const r = await resolveCellPoints([
      { kind: "cell", cell: known, at: now },
      { kind: "cell", cell: { ...known, cid: 1 }, at: now },
      { kind: "gps", lat: 17.5, lon: 78, accuracy: 10, at: now },
    ]);
    expect(r.unknownCells).toBe(1);
    expect(r.points).toHaveLength(2);
    expect(r.points[0]).toMatchObject({ kind: "cell", accuracy: 1200, speed: null });
  });

  it("a rider's tower place goes in, and the train shows a rough place from towers", async () => {
    const j = await http(rider, "POST", "/rail/journeys", { trainNumber: RAIL_FIXTURE.train, consentVersion: config.rail.consentVersion, source: "android" });
    expect(j.status).toBe(201);
    const id = j.j.journey.id;
    expect((await http(rider, "POST", `/rail/journeys/${id}/points`, { points: [{ kind: "gps", at: Date.now() }] })).status).toBe(400);
    const sent = await http(rider, "POST", `/rail/journeys/${id}/points`, { points: [{ kind: "cell", cell: known, at: Date.now() }, { kind: "cell", cell: { ...known, cid: 2 }, at: Date.now() }] });
    expect(sent.status).toBe(200);
    expect(sent.j).toMatchObject({ stored: 1, dropped: 1, accepted: 1 });
    const row = await pool.query(`SELECT kind, accuracy_m FROM rail_points WHERE journey_id = $1`, [id]);
    expect(row.rows[0]).toMatchObject({ kind: "cell" });
    const live = await http(rider, "GET", `/rail/trains/${RAIL_FIXTURE.train}/live?date=${j.j.journey.runDate}`);
    expect(live.j.live.label).toBe("cell_based");
  });
});
