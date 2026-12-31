// -----------------------------------------------------------------------------
// PART 220 — Skrim Rail: trains between two stations.
// -----------------------------------------------------------------------------
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { getTestServer, type TestServerHandle } from "./helpers/testServer.js";
import { signAccessToken } from "./helpers/testAuth.js";
import { pool } from "../src/db/pool.js";
import { seedRailDemoNetwork } from "../src/services/rail/demoNetwork.js";
import { clearDemoNetwork } from "./helpers/railDemoNetwork.js";

describe("Part 220 — Skrim Rail trains between two stations", () => {
  let server: TestServerHandle;
  const http = async (path: string, signedIn = true) => {
    const r = await fetch(`${server.baseUrl}${path}`, { headers: signedIn ? { Authorization: `Bearer ${signAccessToken({ subject: "part220" })}` } : {} });
    return { status: r.status, j: (await r.json().catch(() => ({}))) as any };
  };
  beforeAll(async () => { server = await getTestServer(); await seedRailDemoNetwork(pool); });
  afterAll(clearDemoNetwork);

  it("lists only trains going that way, sorted by leaving time", async () => {
    const r = await http("/rail/between?from=sknlr&to=skhyb&date=2026-12-31");
    expect(r.status).toBe(200);
    expect(r.j.trains.length).toBeGreaterThan(0);
    expect(r.j.trains.every((t: any) => Number(t.number.slice(3)) % 2 === 1 && t.arr > t.dep)).toBe(true);
    const times = r.j.trains.map((t: any) => t.dep % 1440);
    expect(times).toEqual([...times].sort((a: number, b: number) => a - b));
    expect(r.j.from.name).toBeTruthy();
  });

  it("asks for a sign-in, two different stations and a real date; unknown stations are 404", async () => {
    expect((await http("/rail/between?from=SKNLR&to=SKHYB", false)).status).toBe(401);
    expect((await http("/rail/between?from=SKNLR&to=SKNLR")).status).toBe(400);
    expect((await http("/rail/between?from=SKNLR&to=SKHYB&date=2026-02-30")).status).toBe(400);
    expect((await http("/rail/between?from=SKNLR&to=ZZZZ")).status).toBe(404);
  });
});
