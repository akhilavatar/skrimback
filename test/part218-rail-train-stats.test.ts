// -----------------------------------------------------------------------------
// PART 218 — Skrim Rail live-map round 7: speeds between stops, delay history.
// -----------------------------------------------------------------------------
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { getTestServer, type TestServerHandle } from "./helpers/testServer.js";
import { signAccessToken } from "./helpers/testAuth.js";
import { pool } from "../src/db/pool.js";
import { redis } from "../src/redis/client.js";
import { runTimeMs } from "../src/data/rail/time.js";
import { clearTrainCache, trainBundle } from "../src/services/rail/liveService.js";
import { purgeDelayLog, recordDelay, trainStats } from "../src/services/rail/statsService.js";
import { demoDelay, seedRailDemoNetwork } from "../src/services/rail/demoNetwork.js";
import { clearRailFixture, RAIL_FIXTURE, seedRailFixture } from "./helpers/railFixture.js";
import { clearDemoNetwork } from "./helpers/railDemoNetwork.js";

describe("Part 218 — Skrim Rail train stats", () => {
  let server: TestServerHandle;
  const http = async (path: string) => {
    const r = await fetch(`${server.baseUrl}${path}`, { headers: { Authorization: `Bearer ${signAccessToken({ subject: "part218" })}` } });
    return { status: r.status, j: (await r.json().catch(() => ({}))) as any };
  };
  // where riders put the train, the way crowdService keeps it
  const ride = (date: string, km: number, at: number) => redis.hset(`rail:fix:${RAIL_FIXTURE.train}:${date}`, "j1", JSON.stringify({ km, at, speed: 0, kind: "gps" }));
  beforeAll(async () => { server = await getTestServer(); clearTrainCache(); await seedRailFixture(); await seedRailDemoNetwork(pool); });
  afterAll(async () => {
    const keys = await redis.keys(`rail:*:${RAIL_FIXTURE.train}:*`);
    if (keys.length) await redis.del(...keys);
    await clearRailFixture();
    await clearDemoNetwork();
  });

  it("works out distance, time and speed between stops", async () => {
    const s = await trainStats((await trainBundle(RAIL_FIXTURE.train))!);
    expect(s.sections.map((x) => x.kmph)).toEqual([60, 71, 71]);
    expect(s.totalMin).toBe(240);
    expect(s.haltMin).toBe(10);
    expect(s.overallKmph).toBe(65);
    expect(s.delays).toMatchObject({ runs: 0, onTimePct: null, stations: [], demo: false });
  });

  it("notes a delay when riders put the train at a station, and not between stations or when it can't be true", async () => {
    const b = (await trainBundle(RAIL_FIXTURE.train))!;
    const today = (await pool.query(`SELECT to_char(current_date, 'YYYY-MM-DD') AS d`)).rows[0].d as string;
    const at = runTimeMs(today, 440); // XTB is due out at 425: 15 minutes late
    await ride(today, 60, at);
    await recordDelay(b, today, at);
    await ride(today, 100, at + 60_000);
    await recordDelay(b, today, at + 60_000);
    const far = runTimeMs(today, 510 - 200); // 200 minutes early at XTC: not believed
    await ride(today, 160, far);
    await recordDelay(b, today, far);
    const s = await trainStats(b);
    expect(s.delays.runs).toBe(1);
    expect(s.delays.onTimePct).toBe(0);
    expect(s.delays.stations).toEqual([{ code: "XTB", name: "Test Beta", runs: 1, avgMin: 15, worstMin: 15 }]);
  });

  it("drops old rows", async () => {
    await pool.query(`INSERT INTO rail_delay_log (train_number, run_date, station_code, delay_min, source) VALUES ($1, current_date - 400, 'XTB', 5, 'riders')`, [RAIL_FIXTURE.train]);
    expect(await purgeDelayLog()).toBe(1);
  });

  it("the demo network has two weeks of made-up delays, marked as demo", async () => {
    expect(demoDelay("SKR01", "2026-12-20", 5)).toBe(demoDelay("SKR01", "2026-12-20", 5));
    const r = await http("/rail/trains/SKR01/stats");
    expect(r.status).toBe(200);
    expect(r.j.stats.sections).toHaveLength(11);
    expect(r.j.stats.delays).toMatchObject({ runs: 14, demo: true });
    expect(r.j.stats.delays.stations).toHaveLength(11);
    expect((await http("/rail/trains/NOPE99/stats")).status).toBe(404);
  });
});
