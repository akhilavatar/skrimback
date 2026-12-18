// -----------------------------------------------------------------------------
// PART 100 — Improvement round 11: classic-game best scores saved on the
// server (GAM-I09), a locked "System health" route for admins (ADM-I05),
// Retry-After readable by the app (ADM-I03) and English state names for the
// state search (ADM-I08).
// -----------------------------------------------------------------------------
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { getTestServer, type TestServerHandle } from "./helpers/testServer.js";
import { signAccessToken } from "./helpers/testAuth.js";
import { pool } from "../src/db/pool.js";
import { isAdminUser, readSystemHealth } from "../src/adminSystemRegistry.js";
import { statesWithDistricts } from "../src/services/geoService.js";

describe("Part 100 — round 11 games and admin", () => {
  let server: TestServerHandle;
  const stamp = Date.now().toString(36);
  const asha = `part100-asha-${stamp}`;
  const ravi = `part100-ravi-${stamp}`;
  const http = async (method: string, path: string, user: string, body?: unknown) => {
    const r = await fetch(`${server.baseUrl}${path}`, {
      method,
      headers: { Authorization: `Bearer ${signAccessToken({ subject: user })}`, "Content-Type": "application/json" },
      body: body ? JSON.stringify(body) : undefined,
    });
    return { status: r.status, headers: r.headers, j: (await r.json().catch(() => ({}))) as any };
  };

  beforeAll(async () => { server = await getTestServer(); });
  afterAll(async () => {
    await pool.query("DELETE FROM game_classic_bests WHERE user_id LIKE 'part100-%'").catch(() => {});
  });

  it("classic best scores keep the higher score and ignore unknown games", async () => {
    expect((await http("GET", "/games/classic-bests", asha)).j.bests).toEqual({});
    let r = await http("PUT", "/games/classic-bests", asha, { bests: { quiz: 40, tictactoe: 3, chess: 99 } });
    expect(r.status).toBe(200);
    expect(r.j.bests).toEqual({ quiz: 40, tictactoe: 3 });
    r = await http("PUT", "/games/classic-bests", asha, { bests: { quiz: 10, tictactoe: 7 } });
    expect(r.j.bests).toEqual({ quiz: 40, tictactoe: 7 });
    // Each person only sees their own.
    expect((await http("GET", "/games/classic-bests", ravi)).j.bests).toEqual({});
    // Bad input is turned away.
    expect((await http("PUT", "/games/classic-bests", asha, { bests: { quiz: -5 } })).status).toBe(400);
  });

  it("system health is hidden from everyone not on the admin list", async () => {
    expect(isAdminUser(asha, [])).toBe(false);
    expect(isAdminUser(asha, [asha])).toBe(true);
    expect(isAdminUser(undefined, [asha])).toBe(false);
    const r = await http("GET", "/admin/system", asha);
    expect(r.status).toBe(404);
  });

  it("system health reports only health facts", async () => {
    const h = await readSystemHealth(() => 3);
    expect(h.postgres.ok).toBe(true);
    expect(h.redis.ok).toBe(true);
    expect(h.status).toBe("ok");
    expect(h.openSockets).toBe(3);
    expect(Object.keys(h).sort()).toEqual(["checkedAt", "memoryMb", "openSockets", "postgres", "redis", "status", "uptimeSeconds"]);
  });

  it("the app can read Retry-After", async () => {
    const r = await fetch(`${server.baseUrl}/games/classic-bests`, {
      method: "OPTIONS",
      headers: { Origin: "http://localhost:5173", "Access-Control-Request-Method": "GET" },
    });
    const plain = await fetch(`${server.baseUrl}/health`, { headers: { Origin: "http://localhost:5173" } });
    const exposed = plain.headers.get("access-control-expose-headers") || r.headers.get("access-control-expose-headers") || "";
    expect(exposed.toLowerCase()).toContain("retry-after");
  });

  it("states carry their English name", () => {
    const states = statesWithDistricts();
    expect(states.length).toBeGreaterThan(20);
    expect(states.every((s: any) => typeof s.nameEn === "string" && s.nameEn === s.name)).toBe(true);
  });
});
