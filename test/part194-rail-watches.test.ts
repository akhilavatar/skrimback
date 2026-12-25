// -----------------------------------------------------------------------------
// PART 194 — Skrim Rail round 9: trains you follow, and alerts.
//
// Follow, list, change and stop following (another account can't touch it);
// the per-account limit; the alert rules (late only from riders, again only
// after 10 more minutes; stops away); and one pass of the alert job sending
// a "running late" and a "close to your station" notification once each.
// -----------------------------------------------------------------------------
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { getTestServer, type TestServerHandle } from "./helpers/testServer.js";
import { signAccessToken } from "./helpers/testAuth.js";
import { pool } from "../src/db/pool.js";
import { redis } from "../src/redis/client.js";
import { config } from "../src/config.js";
import { lateAlertDue, runRailAlerts, stopsAway } from "../src/services/rail/watchService.js";
import { clearTrainCache } from "../src/services/rail/liveService.js";
import { istDate, runTimeMs } from "../src/data/rail/time.js";
import { clearRailFixture, RAIL_FIXTURE, seedRailFixture } from "./helpers/railFixture.js";

describe("Part 194 — Skrim Rail alert rules (pure)", () => {
  it("late alerts: over the threshold, then again only 10 minutes later", () => {
    expect(lateAlertDue(14, 15, null)).toBe(false);
    expect(lateAlertDue(15, 15, null)).toBe(true);
    expect(lateAlertDue(20, 15, 15)).toBe(false);
    expect(lateAlertDue(25, 15, 15)).toBe(true);
    expect(lateAlertDue(60, 0, null)).toBe(false);
  });
  it("stops away", () => {
    expect(stopsAway(3, 1, false)).toBe(2);
    expect(stopsAway(2, 2, true)).toBe(0);
    expect(stopsAway(2, 2, false)).toBeNull(); // just left it
    expect(stopsAway(1, 2, true)).toBeNull();
  });
});

describe("Part 194 — Skrim Rail follows and the alert job", () => {
  let server: TestServerHandle;
  const stamp = Date.now().toString(36);
  const me = `part194-a-${stamp}`;
  const other = `part194-b-${stamp}`;
  const today = istDate(Date.now());
  const http = async (who: string, method: string, path: string, body?: unknown) => {
    const r = await fetch(`${server.baseUrl}${path}`, { method, headers: { Authorization: `Bearer ${signAccessToken({ subject: who })}`, "Content-Type": "application/json" }, body: body ? JSON.stringify(body) : undefined });
    return { status: r.status, j: (await r.json().catch(() => ({}))) as any };
  };
  beforeAll(async () => {
    server = await getTestServer();
    await seedRailFixture();
    clearTrainCache();
  });
  afterAll(async () => {
    await redis.del(`rail:fix:${RAIL_FIXTURE.train}:${today}`, `rail:last:${RAIL_FIXTURE.train}:${today}`);
    await pool.query(`DELETE FROM notifications WHERE recipient_user_id LIKE 'part194-%'`).catch(() => undefined);
    await pool.query(`DELETE FROM rail_watches WHERE user_id LIKE 'part194-%'`).catch(() => undefined);
    await clearRailFixture();
  });

  it("follow, change, and only the owner can stop following", async () => {
    const add = await http(me, "POST", "/rail/watches", { trainNumber: RAIL_FIXTURE.train, runDate: today, boardCode: "XTA", destCode: "XTD" });
    expect(add.status).toBe(201);
    const id = add.j.watch.id;
    expect((await http(me, "GET", "/rail/watches")).j.watches.map((w: any) => w.id)).toContain(id);
    expect((await http(other, "GET", "/rail/watches")).j.watches).toEqual([]);
    expect((await http(me, "PATCH", `/rail/watches/${id}`, { lateAlertMin: 20 })).j.watch.lateAlertMin).toBe(20);
    expect((await http(other, "DELETE", `/rail/watches/${id}`)).status).toBe(404);
    expect((await http(me, "POST", "/rail/watches", { trainNumber: RAIL_FIXTURE.train, runDate: today, boardCode: "XTD", destCode: "XTA" })).status).toBe(400);
    expect((await http(me, "DELETE", `/rail/watches/${id}`)).status).toBe(200);
  });

  it("limits how many trains one account follows", async () => {
    const saved = config.rail.maxWatches;
    config.rail.maxWatches = 1;
    try {
      expect((await http(other, "POST", "/rail/watches", { trainNumber: RAIL_FIXTURE.train, runDate: today })).status).toBe(201);
      // the same run again just updates it
      expect((await http(other, "POST", "/rail/watches", { trainNumber: RAIL_FIXTURE.train, runDate: today, lateAlertMin: 30 })).status).toBe(201);
    } finally {
      config.rail.maxWatches = saved;
    }
  });

  it("sends a late alert and a close-to-station alert once each", async () => {
    await http(me, "POST", "/rail/watches", { trainNumber: RAIL_FIXTURE.train, runDate: today, destCode: "XTD", lateAlertMin: 15, nearStops: 2 });
    const now = runTimeMs(today, 450); // 07:30; due at km 70 at about 07:13 -> about 17 late
    await redis.hset(`rail:fix:${RAIL_FIXTURE.train}:${today}`, "test-journey", JSON.stringify({ km: 70, at: now, speed: 0, kind: "gps" }));
    await runRailAlerts(now);
    await runRailAlerts(now); // nothing new the second time
    const n = await pool.query(`SELECT type, metadata FROM notifications WHERE recipient_user_id = $1 ORDER BY created_at`, [me]);
    const types = n.rows.map((r: any) => r.type);
    expect(types.filter((t: string) => t === "rail_late")).toHaveLength(1);
    expect(types.filter((t: string) => t === "rail_near")).toHaveLength(1);
    const lateRow = n.rows.find((r: any) => r.type === "rail_late");
    expect(lateRow.metadata.delayMin).toBeGreaterThanOrEqual(15);
    const nearRow = n.rows.find((r: any) => r.type === "rail_near");
    expect(nearRow.metadata).toMatchObject({ stationCode: "XTD", stopsAway: 2, isDestination: true });
  });
});
