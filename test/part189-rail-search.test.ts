// -----------------------------------------------------------------------------
// PART 189 — Skrim Rail round 3: search, a train's timetable, a station.
//
// Sign-in required, the RAIL_ENABLED switch (404 when off), bad input
// rejected, and the shapes the app reads, against a made-up train.
// -----------------------------------------------------------------------------
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { getTestServer, type TestServerHandle } from "./helpers/testServer.js";
import { signAccessToken } from "./helpers/testAuth.js";
import { config } from "../src/config.js";
import { clearRailFixture, RAIL_FIXTURE, seedRailFixture } from "./helpers/railFixture.js";

describe("Part 189 — Skrim Rail search and timetable", () => {
  let server: TestServerHandle;
  const me = `part189-${Date.now().toString(36)}`;
  const http = async (path: string, auth = true) => {
    const r = await fetch(`${server.baseUrl}${path}`, { headers: auth ? { Authorization: `Bearer ${signAccessToken({ subject: me })}` } : {} });
    return { status: r.status, j: (await r.json().catch(() => ({}))) as any };
  };
  beforeAll(async () => {
    server = await getTestServer();
    await seedRailFixture();
  });
  afterAll(async () => {
    await clearRailFixture();
  });

  it("needs sign-in", async () => {
    expect((await http("/rail/search?q=test", false)).status).toBe(401);
  });

  it("is 404 when switched off", async () => {
    config.rail.enabled = false;
    try {
      expect((await http("/rail/status")).status).toBe(404);
    } finally {
      config.rail.enabled = true;
    }
  });

  it("status lists the data sources", async () => {
    const r = await http("/rail/status");
    expect(r.status).toBe(200);
    expect(r.j.sources.some((s: any) => s.id === "test-fixture")).toBe(true);
    expect(r.j.counts.trains).toBeGreaterThanOrEqual(1);
  });

  it("finds the train by number and by name, and stations by code and name", async () => {
    const byNo = await http("/rail/search?q=T990");
    expect(byNo.j.trains[0]).toMatchObject({ number: RAIL_FIXTURE.train, fromCode: "XTA", toCode: "XTD", fromName: "Test Alpha" });
    const byName = await http("/rail/search?q=test%20exp");
    expect(byName.j.trains.some((t: any) => t.number === RAIL_FIXTURE.train)).toBe(true);
    const st = await http("/rail/search?q=gamma");
    expect(st.j.stations.some((s: any) => s.code === "XTC")).toBe(true);
    expect((await http("/rail/search?q=XTB")).j.stations[0].code).toBe("XTB");
  });

  it("rejects an empty search and a bad train number", async () => {
    expect((await http("/rail/search?q=")).status).toBe(400);
    expect((await http("/rail/trains/no%20such")).status).toBe(400);
    expect((await http("/rail/trains/ZZ999")).status).toBe(404);
  });

  it("gives a train's stops in order with places", async () => {
    const r = await http(`/rail/trains/${RAIL_FIXTURE.train.toLowerCase()}`);
    expect(r.status).toBe(200);
    expect(r.j.train).toMatchObject({ number: RAIL_FIXTURE.train, runDays: 127 });
    expect(r.j.stops.map((s: any) => [s.code, s.arr, s.dep])).toEqual([["XTA", null, 360], ["XTB", 420, 425], ["XTC", 510, 515], ["XTD", 600, null]]);
    expect(r.j.stops[2].lat).toBeGreaterThan(18);
  });

  it("gives a station with the trains that call there", async () => {
    const r = await http("/rail/stations/xtb");
    expect(r.j.station).toMatchObject({ code: "XTB", name: "Test Beta" });
    expect(r.j.trains.find((t: any) => t.number === RAIL_FIXTURE.train)).toMatchObject({ arr: 420, dep: 425, seq: 2 });
  });

  it("round 4: gives the route line and the map settings", async () => {
    const r = await http(`/rail/trains/${RAIL_FIXTURE.train}/route`);
    expect(r.status).toBe(200);
    expect(r.j.route.kind).toBe("tracks");
    expect(r.j.route.points).toHaveLength(4);
    expect(r.j.route.stopKm[3]).toBeCloseTo(r.j.route.lengthKm, 3);
    expect((await http("/rail/trains/ZZ999/route")).j.route).toBeNull();
    expect((await http("/rail/status")).j.map).toEqual({ pmtilesUrl: null, glyphsUrl: null, terrain: null });
  });
});
