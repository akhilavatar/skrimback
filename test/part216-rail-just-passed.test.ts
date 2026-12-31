// -----------------------------------------------------------------------------
// PART 216 — Skrim Rail live-map round 5: which train just passed?
// -----------------------------------------------------------------------------
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { getTestServer, type TestServerHandle } from "./helpers/testServer.js";
import { signAccessToken } from "./helpers/testAuth.js";
import { pool } from "../src/db/pool.js";
import { runTimeMs } from "../src/data/rail/time.js";
import { railDemoNetwork, seedRailDemoNetwork } from "../src/services/rail/demoNetwork.js";
import { AHEAD_MIN, PAST_MIN, clearPassingCache, trainsPassing } from "../src/services/rail/passingService.js";
import { clearDemoNetwork } from "./helpers/railDemoNetwork.js";

describe("Part 216 — Skrim Rail: which train just passed", () => {
  let server: TestServerHandle;
  const post = async (body: unknown, auth = true) => {
    const r = await fetch(`${server.baseUrl}/rail/passing`, { method: "POST", headers: { "Content-Type": "application/json", ...(auth ? { Authorization: `Bearer ${signAccessToken({ subject: "part216" })}` } : {}) }, body: JSON.stringify(body) });
    return { status: r.status, j: (await r.json().catch(() => ({}))) as any };
  };
  const { dataset, routes } = railDemoNetwork();
  const train = dataset.trains.find((t) => t.number === "SKR01")!;
  const ongole = train.stops.find((s) => s.code === "SKOGL")!;
  const atOngole = { lat: 15.5, lon: 80.05 };
  beforeAll(async () => { server = await getTestServer(); await seedRailDemoNetwork(pool); clearPassingCache(); });
  afterAll(clearDemoNetwork);

  it("lists a train as just passed a few minutes after it left, and as coming a few minutes before", async () => {
    const after = await trainsPassing(atOngole.lat, atOngole.lon, 5, runTimeMs("2030-01-07", ongole.dep! + 10));
    const hit = after.passed.find((t) => t.number === "SKR01")!;
    expect(hit).toMatchObject({ demo: true, source: "timetable", stopsHere: "Ongole", offKm: 0, runDate: "2030-01-07" });
    expect(hit.inMin).toBeGreaterThanOrEqual(-12);
    expect(hit.inMin).toBeLessThanOrEqual(-10);
    expect(["N", "NE"]).toContain(hit.heading);
    expect(after.nearest).toMatchObject({ code: "SKOGL", km: 0 });
    const before = await trainsPassing(atOngole.lat, atOngole.lon, 5, runTimeMs("2030-01-07", ongole.arr! - 20));
    expect(before.coming.find((t) => t.number === "SKR01")!.inMin).toBeGreaterThanOrEqual(20);
    expect(before.passed.find((t) => t.number === "SKR01")).toBeUndefined();
  });

  it("works between stations, keeps to its time window, and sorts by time", async () => {
    const pts = routes.find((r) => r.trainNumber === "SKR01")!.points;
    const p = pts[Math.round(pts.length / 3)];
    const r = await trainsPassing(p[1], p[0], 5, runTimeMs("2030-01-07", 13 * 60));
    for (const t of r.passed) expect(t.inMin).toBeGreaterThanOrEqual(-PAST_MIN);
    for (const t of r.coming) expect(t.inMin).toBeLessThanOrEqual(AHEAD_MIN);
    expect(r.passed.map((t) => t.passMs)).toEqual([...r.passed.map((t) => t.passMs)].sort((a, b) => b - a));
    expect(r.coming.map((t) => t.passMs)).toEqual([...r.coming.map((t) => t.passMs)].sort((a, b) => a - b));
  });

  it("finds nothing far from any line", async () => {
    const r = await trainsPassing(34.2, 77.6, 5, runTimeMs("2030-01-07", 600));
    expect(r.passed).toEqual([]);
    expect(r.coming).toEqual([]);
  });

  it("answers over HTTP, only when signed in, and refuses places outside India", async () => {
    expect((await post(atOngole, false)).status).toBe(401);
    expect((await post({ lat: 51.5, lon: 0 })).status).toBe(400);
    const ok = await post(atOngole);
    expect(ok.status).toBe(200);
    expect(Array.isArray(ok.j.passed)).toBe(true);
    expect(ok.j.nearest.name).toBe("Ongole");
  });
});
