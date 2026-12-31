// -----------------------------------------------------------------------------
// PART 221 — Skrim Rail: old-timetable mark, train types, "This time is wrong".
// -----------------------------------------------------------------------------
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { getTestServer, type TestServerHandle } from "./helpers/testServer.js";
import { signAccessToken } from "./helpers/testAuth.js";
import { pool } from "../src/db/pool.js";
import { fillTypes } from "../src/data/rail/dataset.js";
import { oldSince } from "../src/services/rail/railService.js";
import { config } from "../src/config.js";
import { seedRailDemoNetwork } from "../src/services/rail/demoNetwork.js";
import { clearDemoNetwork } from "./helpers/railDemoNetwork.js";

describe("Part 221 — Skrim Rail time notes", () => {
  let server: TestServerHandle;
  const http = async (path: string, who: string, method = "GET", body?: unknown) => {
    const r = await fetch(`${server.baseUrl}${path}`, { method, headers: { Authorization: `Bearer ${signAccessToken({ subject: who })}`, "Content-Type": "application/json" }, body: body ? JSON.stringify(body) : undefined });
    return { status: r.status, j: (await r.json().catch(() => ({}))) as any };
  };
  let admins: string[] = [];
  beforeAll(async () => {
    server = await getTestServer();
    await seedRailDemoNetwork(pool);
    admins = config.rail.adminUserIds;
    config.rail.adminUserIds = ["part221-admin"];
  });
  afterAll(async () => {
    config.rail.adminUserIds = admins;
    await pool.query(`DELETE FROM rail_time_issues`);
    await clearDemoNetwork();
  });

  it("marks only old timetables", () => {
    const now = Date.parse("2026-12-31T00:00:00Z");
    expect(oldSince("2017-11", now)).toBe("2017-11");
    expect(oldSince("2026-10", now)).toBeNull();
    expect(oldSince("latest", now)).toBeNull();
  });

  it("fills train types by number", () => {
    const ds = { stations: [], trains: [{ number: "107", name: "x", type: null, runDays: 127, runDaysChecked: false, stops: [] }] };
    expect(fillTypes(ds, { features: [{ properties: { number: "00107", type: "Pass" } }] })).toBe(1);
    expect(ds.trains[0].type).toBe("Passenger");
  });

  it("keeps one note per rider and stop, and only an admin can read or clear it", async () => {
    const note = { trainNumber: "SKR01", stationCode: "SKBZA", note: "leaves later" };
    expect((await http("/rail/time-issues", "part221-a", "POST", note)).status).toBe(201);
    expect((await http("/rail/time-issues", "part221-a", "POST", note)).status).toBe(201);
    expect((await http("/rail/time-issues", "part221-a", "POST", { ...note, stationCode: "ZZZZ" })).status).toBe(404);
    expect((await http("/rail/me", "part221-a")).j.data?.timeIssues ?? (await http("/rail/me", "part221-a")).j.summary?.timeIssues).toBe(1);
    expect((await http("/rail/admin/time-issues", "part221-b")).status).toBeGreaterThanOrEqual(403);
    const list = await http("/rail/admin/time-issues", "part221-admin");
    expect(list.j.issues).toHaveLength(1);
    expect(JSON.stringify(list.j.issues)).not.toContain("part221-a");
    expect((await http(`/rail/admin/time-issues/${list.j.issues[0].id}`, "part221-b", "DELETE")).status).toBeGreaterThanOrEqual(403);
    expect((await http(`/rail/admin/time-issues/${list.j.issues[0].id}`, "part221-admin", "DELETE")).j.issues).toHaveLength(0);
  });
});
