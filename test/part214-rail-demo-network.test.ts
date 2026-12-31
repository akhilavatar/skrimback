// -----------------------------------------------------------------------------
// PART 214 — Skrim Rail live-map round 1: the made-up demo network.
// -----------------------------------------------------------------------------
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { getTestServer, type TestServerHandle } from "./helpers/testServer.js";
import { signAccessToken } from "./helpers/testAuth.js";
import { pool } from "../src/db/pool.js";
import { checkDataset } from "../src/data/rail/dataset.js";
import { DAY_MIN } from "../src/data/rail/time.js";
import { cumulativeKm } from "../src/data/rail/geo.js";
import { railDemoNetwork, seedRailDemoNetwork } from "../src/services/rail/demoNetwork.js";
import { clearDemoNetwork } from "./helpers/railDemoNetwork.js";

describe("Part 214 — Skrim Rail demo network", () => {
  let server: TestServerHandle;
  const http = async (path: string) => {
    const r = await fetch(`${server.baseUrl}${path}`, { headers: { Authorization: `Bearer ${signAccessToken({ subject: "part214" })}` } });
    return { status: r.status, j: (await r.json().catch(() => ({}))) as any };
  };
  beforeAll(async () => { server = await getTestServer(); await seedRailDemoNetwork(pool); });
  afterAll(clearDemoNetwork);

  it("passes the import checks with no errors and no speed warnings", () => {
    const c = checkDataset(railDemoNetwork().dataset);
    expect(c.dropped).toEqual({ trains: 0, stations: 0 });
    expect(c.issues).toEqual([]);
  });

  it("runs Nellore to Hyderabad over 12 stations, about 600 km, both ways", () => {
    const { dataset, routes } = railDemoNetwork();
    const up = dataset.trains.find((t) => t.number === "SKR01")!;
    const down = dataset.trains.find((t) => t.number === "SKR02")!;
    expect(up.stops).toHaveLength(12);
    expect(up.stops[0].code).toBe("SKNLR");
    expect(up.stops[11].code).toBe("SKHYB");
    expect(down.stops.map((s) => s.code)).toEqual(up.stops.map((s) => s.code).reverse());
    const len = routes.find((r) => r.trainNumber === "SKR01")!.lengthKm;
    expect(len).toBeGreaterThan(520);
    expect(len).toBeLessThan(680);
    expect(Math.abs(routes.find((r) => r.trainNumber === "SKR02")!.lengthKm - len)).toBeLessThan(2);
  });

  it("always has a corridor train on the way in each direction", () => {
    const trains = railDemoNetwork().dataset.trains.filter((t) => t.number.startsWith("SKR"));
    const running = (t: (typeof trains)[number], m: number) => { const a = t.stops[0].dep!; const b = t.stops[t.stops.length - 1].arr!; return [0, 1, 2].some((d) => m + d * DAY_MIN >= a && m + d * DAY_MIN <= b); };
    for (let m = 0; m < DAY_MIN; m += 10) {
      expect(trains.some((t) => Number(t.number.slice(3)) % 2 === 1 && running(t, m))).toBe(true);
      expect(trains.some((t) => Number(t.number.slice(3)) % 2 === 0 && running(t, m))).toBe(true);
    }
  });

  it("draws smooth lines: no loops or sharp turns, and stops sit on the line", () => {
    for (const r of railDemoNetwork().routes) {
      const cum = cumulativeKm(r.points);
      expect(cum[cum.length - 1]).toBeCloseTo(r.lengthKm, 0);
      for (let i = 1; i + 1 < r.points.length; i++) {
        const [a, b, c] = [r.points[i - 1], r.points[i], r.points[i + 1]];
        const u = [b[0] - a[0], b[1] - a[1]];
        const v = [c[0] - b[0], c[1] - b[1]];
        const cos = (u[0] * v[0] + u[1] * v[1]) / (Math.hypot(u[0], u[1]) * Math.hypot(v[0], v[1]));
        expect(cos, `${r.trainNumber} bends too sharply at point ${i}`).toBeGreaterThan(0.6);
      }
      for (let i = 1; i < r.stopKm.length; i++) expect(r.stopKm[i]).toBeGreaterThan(r.stopKm[i - 1]);
    }
  });

  it("the API marks demo trains and stations, and gives names in Telugu and Hindi", async () => {
    const s = await http("/rail/status");
    expect(s.j.demo).toEqual({ train: "SKR01", station: "SKNLR" });
    const t = await http("/rail/trains/SKR01");
    expect(t.status).toBe(200);
    expect(t.j.train.demo).toBe(true);
    expect(t.j.stops[0].altNames).toEqual(["నెల్లూరు", "नेल्लोर"]);
    const st = await http("/rail/stations/SKBZA");
    expect(st.j.station).toMatchObject({ name: "Vijayawada", demo: true });
    expect(st.j.trains.length).toBeGreaterThan(12);
    const route = await http("/rail/trains/SKR01/route");
    expect(route.j.route.kind).toBe("mixed");
  });
});
