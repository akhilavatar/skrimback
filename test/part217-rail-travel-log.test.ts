// -----------------------------------------------------------------------------
// PART 217 — Skrim Rail live-map round 6: the travel log, with two accounts.
// -----------------------------------------------------------------------------
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { getTestServer, type TestServerHandle } from "./helpers/testServer.js";
import { signAccessToken } from "./helpers/testAuth.js";
import { pool } from "../src/db/pool.js";
import { addDays, istDate } from "../src/data/rail/time.js";
import { seedRailDemoNetwork } from "../src/services/rail/demoNetwork.js";
import { clearDemoNetwork } from "./helpers/railDemoNetwork.js";

describe("Part 217 — Skrim Rail travel log", () => {
  let server: TestServerHandle;
  const a = `part217-a-${Date.now().toString(36)}`;
  const b = `part217-b-${Date.now().toString(36)}`;
  const http = async (user: string, method: string, path: string, body?: unknown) => {
    const r = await fetch(`${server.baseUrl}${path}`, { method, headers: { Authorization: `Bearer ${signAccessToken({ subject: user })}`, ...(body ? { "Content-Type": "application/json" } : {}) }, body: body ? JSON.stringify(body) : undefined });
    return { status: r.status, j: (await r.json().catch(() => ({}))) as any };
  };
  const today = istDate(Date.now());
  const trip = { trainNumber: "SKR01", fromCode: "SKNLR", toCode: "SKHYB", boardedOn: today };
  let id = "";
  beforeAll(async () => { server = await getTestServer(); await seedRailDemoNetwork(pool); });
  afterAll(async () => { await pool.query(`DELETE FROM rail_trips WHERE user_id = ANY($1)`, [[a, b]]); await clearDemoNetwork(); });

  it("adds a trip with its distance and time, once", async () => {
    const r = await http(a, "POST", "/rail/trips", trip);
    expect(r.status).toBe(201);
    expect(r.j.trip).toMatchObject({ trainNumber: "SKR01", fromName: "Nellore", toName: "Hyderabad", boardedOn: today, demo: true });
    expect(r.j.trip.km).toBeGreaterThan(520);
    expect(r.j.trip.minutes).toBeGreaterThan(300);
    expect(r.j.trip.from).toEqual([79.99, 14.45]);
    id = r.j.trip.id;
    const again = await http(a, "POST", "/rail/trips", trip);
    expect(again.status).toBe(200);
    expect(again.j.already).toBe(true);
    expect((await http(a, "GET", "/rail/trips")).j.trips).toHaveLength(1);
  });

  it("refuses a future day, stations the wrong way round, and unknown trains", async () => {
    expect((await http(a, "POST", "/rail/trips", { ...trip, boardedOn: addDays(today, 1) })).status).toBe(400);
    expect((await http(a, "POST", "/rail/trips", { ...trip, boardedOn: "2026-02-31" })).status).toBe(400);
    expect((await http(a, "POST", "/rail/trips", { ...trip, fromCode: "SKHYB", toCode: "SKNLR" })).status).toBe(400);
    expect((await http(a, "POST", "/rail/trips", { ...trip, trainNumber: "ZZZ99" })).status).toBe(404);
  });

  it("another account can't see or delete it", async () => {
    expect((await http(b, "GET", "/rail/trips")).j.trips).toEqual([]);
    expect((await http(b, "DELETE", `/rail/trips/${id}`)).status).toBe(404);
    expect((await http(a, "GET", "/rail/trips")).j.trips).toHaveLength(1);
  });

  it("the owner can delete one, and 'delete my data' removes the rest", async () => {
    await http(a, "POST", "/rail/trips", { ...trip, trainNumber: "SKR02", fromCode: "SKHYB", toCode: "SKBZA", boardedOn: addDays(today, -400) });
    expect((await http(a, "GET", "/rail/me")).j.data.trips).toBe(2);
    expect((await http(a, "DELETE", `/rail/trips/${id}`)).status).toBe(200);
    expect((await http(a, "DELETE", "/rail/me", { confirm: "DELETE" })).j.deleted.trips).toBe(1);
    expect((await http(a, "GET", "/rail/trips")).j.trips).toEqual([]);
  });
});
