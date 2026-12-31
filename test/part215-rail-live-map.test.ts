// -----------------------------------------------------------------------------
// PART 215 — Skrim Rail live-map round 2: every running train on one map.
// -----------------------------------------------------------------------------
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { getTestServer, type TestServerHandle } from "./helpers/testServer.js";
import { signAccessToken } from "./helpers/testAuth.js";
import { pool } from "../src/db/pool.js";
import { haversineKm } from "../src/data/rail/geo.js";
import { istMidnightMs, runTimeMs } from "../src/data/rail/time.js";
import { RAIL_DEMO_NETWORK_SOURCE, seedRailDemoNetwork } from "../src/services/rail/demoNetwork.js";
import { writeDataset } from "../src/services/rail/importService.js";
import { clearLiveMapCache, liveMap, networkLines } from "../src/services/rail/liveMapService.js";
import { clearDemoNetwork } from "./helpers/railDemoNetwork.js";

describe("Part 215 — Skrim Rail live map", () => {
  let server: TestServerHandle;
  const http = async (path: string, auth = true) => {
    const r = await fetch(`${server.baseUrl}${path}`, { headers: auth ? { Authorization: `Bearer ${signAccessToken({ subject: "part215" })}` } : {} });
    return { status: r.status, j: (await r.json().catch(() => ({}))) as any };
  };
  beforeAll(async () => { server = await getTestServer(); await seedRailDemoNetwork(pool); clearLiveMapCache(); });
  afterAll(clearDemoNetwork);

  it("shows the trains running at 13:00, each a sensible minute's drive from its next place", async () => {
    clearLiveMapCache();
    const at = istMidnightMs("2030-01-07") + 13 * 3_600_000;
    const m = await liveMap(at);
    const demo = m.trains.filter((t) => t.demo);
    expect(demo.length).toBeGreaterThan(8);
    expect(m.total).toBe(m.trains.length);
    expect(demo.filter((t) => t.number.startsWith("SKR")).length).toBeGreaterThanOrEqual(4);
    for (const t of demo) {
      const d = haversineKm([t.lon, t.lat], [t.lon2, t.lat2]);
      expect(d).toBeLessThan(2.5);
      if (!t.atStation) expect(t.nextName).toBeTruthy();
      expect(t.bearing).toBeGreaterThanOrEqual(0);
      expect(t.bearing).toBeLessThanOrEqual(360);
      expect(t.label).toBe("timetable_estimate");
    }
  });

  it("shows the same train twice when two days' runs overlap", async () => {
    // a made-up 30-hour train over two demo towns
    await writeDataset(pool, { stations: [], trains: [{ number: "T9902", name: "Test Long Haul", type: "Express", runDays: 127, runDaysChecked: true, stops: [
      { seq: 1, code: "SKNLR", arr: null, dep: 60, km: 0 },
      { seq: 2, code: "SKDEL", arr: 1860, dep: null, km: 1600 },
    ] }] }, RAIL_DEMO_NETWORK_SOURCE);
    clearLiveMapCache();
    const m = await liveMap(runTimeMs("2030-01-08", 120));
    expect(m.trains.filter((t) => t.number === "T9902").map((t) => t.runDate).sort()).toEqual(["2030-01-07", "2030-01-08"]);
  });

  it("sends each piece of line once, and names the end stations", async () => {
    const n = await networkLines();
    expect(n.lines.length).toBeGreaterThan(5);
    expect(n.lines.flat().length).toBeLessThan(6000);
    const names = n.hubs.map((h) => h.name);
    expect(names).toContain("Nellore");
    expect(names).toContain("Hyderabad");
  });

  it("answers over HTTP, only when signed in", async () => {
    clearLiveMapCache();
    expect((await http("/rail/live-map", false)).status).toBe(401);
    const m = await http("/rail/live-map");
    expect(m.status).toBe(200);
    expect(m.j.moveSec).toBe(60);
    expect(m.j.trains.length).toBeGreaterThan(4);
    const n = await http("/rail/network");
    expect(n.status).toBe(200);
    expect(n.j.lines.length).toBeGreaterThan(5);
  });
});
