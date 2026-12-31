// -----------------------------------------------------------------------------
// PART 197 — Skrim Rail round 12: your data, and admin tools.
//
// /rail/me counts what is kept; DELETE /rail/me (with confirm) removes the
// caller's journeys, places, reports, share links and follows, and nobody
// else's. Admin routes refuse non-admins; a stop-time correction shows in the
// timetable and the station list, must keep stops in order, and goes away
// when removed.
// -----------------------------------------------------------------------------
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { getTestServer, type TestServerHandle } from "./helpers/testServer.js";
import { signAccessToken } from "./helpers/testAuth.js";
import { pool } from "../src/db/pool.js";
import { config } from "../src/config.js";
import { clearTrainCache } from "../src/services/rail/liveService.js";
import { istDate } from "../src/data/rail/time.js";
import { clearRailFixture, RAIL_FIXTURE, seedRailFixture } from "./helpers/railFixture.js";

describe("Part 197 — Skrim Rail privacy and admin", () => {
  let server: TestServerHandle;
  const stamp = Date.now().toString(36);
  const me = `part197-a-${stamp}`;
  const other = `part197-b-${stamp}`;
  const admin = `part197-admin-${stamp}`;
  const today = istDate(Date.now());
  const savedAdmins = config.rail.adminUserIds;
  const http = async (who: string, method: string, path: string, body?: unknown) => {
    const r = await fetch(`${server.baseUrl}${path}`, { method, headers: { Authorization: `Bearer ${signAccessToken({ subject: who })}`, "Content-Type": "application/json" }, body: body ? JSON.stringify(body) : undefined });
    return { status: r.status, j: (await r.json().catch(() => ({}))) as any };
  };
  beforeAll(async () => {
    server = await getTestServer();
    await seedRailFixture();
    clearTrainCache();
    (config.rail as { adminUserIds: string[] }).adminUserIds = [admin];
  });
  afterAll(async () => {
    (config.rail as { adminUserIds: string[] }).adminUserIds = savedAdmins;
    for (const t of ["rail_points", "rail_journeys", "rail_reports", "rail_shares", "rail_watches"]) {
      await pool.query(`DELETE FROM ${t} WHERE user_id LIKE 'part197-%'`).catch(() => undefined);
    }
    await pool.query(`DELETE FROM rail_stop_overrides WHERE train_number = $1`, [RAIL_FIXTURE.train]).catch(() => undefined);
    clearTrainCache();
    await clearRailFixture();
  });

  const seedFor = async (who: string) => {
    const j = await http(who, "POST", "/rail/journeys", { trainNumber: RAIL_FIXTURE.train, consentVersion: config.rail.consentVersion });
    expect(j.status).toBe(201);
    await pool.query(
      `INSERT INTO rail_points (journey_id, user_id, train_number, run_date, lat, lon, recorded_at) VALUES ($1,$2,$3,$4,17.5,78,now()), ($1,$2,$3,$4,17.6,78,now())`,
      [j.j.journey.id, who, RAIL_FIXTURE.train, j.j.journey.runDate],
    );
    expect((await http(who, "POST", "/rail/reports", { trainNumber: RAIL_FIXTURE.train, runDate: j.j.journey.runDate, stationCode: "XTB", kind: "crowd", value: "low" })).status).toBe(201);
    expect((await http(who, "POST", "/rail/shares", { trainNumber: RAIL_FIXTURE.train, runDate: today })).status).toBeLessThan(300);
    expect((await http(who, "POST", "/rail/watches", { trainNumber: RAIL_FIXTURE.train, runDate: today })).status).toBe(201);
  };

  it("shows what is kept and deletes only the caller's data", async () => {
    await seedFor(me);
    await seedFor(other);
    const before = await http(me, "GET", "/rail/me");
    expect(before.j.data).toMatchObject({ journeys: 1, places: 2, reports: 1, shares: 1, follows: 1, consentVersion: config.rail.consentVersion });
    expect(before.j.data.openJourney.trainNumber).toBe(RAIL_FIXTURE.train);

    expect((await http(me, "DELETE", "/rail/me", {})).status).toBe(400);
    const del = await http(me, "DELETE", "/rail/me", { confirm: "DELETE" });
    expect(del.status).toBe(200);
    expect(del.j.deleted).toEqual({ journeys: 1, places: 2, reports: 1, shares: 1, follows: 1, trips: 0, games: 0, timeIssues: 0 });
    const after = await http(me, "GET", "/rail/me");
    expect(after.j.data).toMatchObject({ journeys: 0, places: 0, reports: 0, shares: 0, follows: 0, openJourney: null });
    expect((await http(other, "GET", "/rail/me")).j.data).toMatchObject({ journeys: 1, places: 2, reports: 1, shares: 1, follows: 1 });
  });

  it("admin routes are for admins only", async () => {
    expect((await http(me, "GET", "/rail/admin/quality")).status).toBe(403);
    expect((await http(me, "PUT", `/rail/admin/trains/${RAIL_FIXTURE.train}/stops/2`, { arr: 430, dep: 435 })).status).toBe(403);
    const q = await http(admin, "GET", "/rail/admin/quality");
    expect(q.status).toBe(200);
    expect(q.j.quality.trains).toBeGreaterThanOrEqual(1);
    expect(JSON.stringify(q.j)).not.toContain("part197-");
    expect((await http(admin, "GET", "/rail/status")).j.isAdmin).toBe(true);
    expect((await http(me, "GET", "/rail/status")).j.isAdmin).toBe(false);
  });

  it("a correction shows in the timetable, keeps order, and can be removed", async () => {
    expect((await http(admin, "PUT", `/rail/admin/trains/${RAIL_FIXTURE.train}/stops/2`, { arr: 500, dep: 600 })).status).toBe(400); // past the next stop
    expect((await http(admin, "PUT", `/rail/admin/trains/${RAIL_FIXTURE.train}/stops/9`, { arr: 430, dep: 435 })).status).toBe(404);
    const put = await http(admin, "PUT", `/rail/admin/trains/${RAIL_FIXTURE.train}/stops/2`, { arr: 430, dep: 436, note: "station board says 07:10" });
    expect(put.status).toBe(200);
    expect(put.j.corrections[0]).toMatchObject({ seq: 2, stationCode: "XTB", arr: 430, dep: 436, importedArr: 420, importedDep: 425 });
    const t = await http(me, "GET", `/rail/trains/${RAIL_FIXTURE.train}`);
    expect(t.j.stops[1]).toMatchObject({ code: "XTB", arr: 430, dep: 436 });
    const st = await http(me, "GET", "/rail/stations/XTB");
    expect(st.j.trains.find((x: any) => x.number === RAIL_FIXTURE.train)).toMatchObject({ arr: 430, dep: 436 });
    expect((await http(admin, "DELETE", `/rail/admin/trains/${RAIL_FIXTURE.train}/stops/2`)).status).toBe(200);
    clearTrainCache();
    expect((await http(me, "GET", `/rail/trains/${RAIL_FIXTURE.train}`)).j.stops[1]).toMatchObject({ arr: 420, dep: 425 });
  });
});
