// -----------------------------------------------------------------------------
// PART 192 — Skrim Rail round 7: the crowd engine.
//
// Pure checks: snapping and the four checks (too rough, off the tracks,
// backwards, too fast), combining riders (fresh only, moved on by speed,
// outliers dropped), delay against the timetable, stops around a km.
// HTTP with two real accounts: their places become "live_riders" with 2
// riders; an off-track place is rejected; ending a journey takes the rider out.
// -----------------------------------------------------------------------------
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { getTestServer, type TestServerHandle } from "./helpers/testServer.js";
import { signAccessToken } from "./helpers/testAuth.js";
import { pool } from "../src/db/pool.js";
import { redis } from "../src/redis/client.js";
import { config } from "../src/config.js";
import { checkFix, combine, delayAt, stopsAroundKm, type GoodFix } from "../src/data/rail/crowd.js";
import { cumulativeKm, type LonLat } from "../src/data/rail/geo.js";
import { runTimeMs } from "../src/data/rail/time.js";
import { clearRailFixture, fixturePlace, RAIL_FIXTURE, seedRailFixture } from "./helpers/railFixture.js";

const line: LonLat[] = [0, 60, 160, 260].map(fixturePlace);
const cum = cumulativeKm(line);
const fix = (km: number, at: number, extra: Record<string, unknown> = {}) => ({ lat: fixturePlace(km)[1], lon: fixturePlace(km)[0], accuracy: 15, at, ...extra });

describe("Part 192 — Skrim Rail crowd rules (pure)", () => {
  it("snaps a good place and gives its km", () => {
    const r = checkFix(line, cum, null, fix(42, 1000));
    expect(r.ok).toBe(true);
    if (r.ok) expect(r.km).toBeCloseTo(42, 0);
  });

  it("rejects rough, off-track, backwards and too-fast places", () => {
    expect(checkFix(line, cum, null, fix(42, 1000, { accuracy: 900 }))).toMatchObject({ ok: false, reason: "too_rough" });
    expect(checkFix(line, cum, null, { lat: 17.4, lon: 78.2, accuracy: 20, at: 1000 })).toMatchObject({ ok: false, reason: "off_track" });
    const prev: GoodFix = { km: 50, at: 0, speed: 20, kind: "gps" };
    expect(checkFix(line, cum, prev, fix(45, 60_000))).toMatchObject({ ok: false, reason: "backwards" });
    expect(checkFix(line, cum, prev, fix(60, 60_000))).toMatchObject({ ok: false, reason: "too_fast" }); // 10 km in a minute
    expect(checkFix(line, cum, prev, fix(51, 60_000)).ok).toBe(true); // 60 km/h
    expect(checkFix(null, null, null, fix(10, 0))).toMatchObject({ ok: false, reason: "no_route" });
  });

  it("works out speed from the last place when the phone gives none", () => {
    const r = checkFix(line, cum, { km: 50, at: 0, speed: null, kind: "gps" }, fix(51, 60_000));
    expect(r.ok && r.speed).toBeCloseTo(1000 / 60, 0);
  });

  it("combines fresh riders, moves them on by speed and drops an outlier", () => {
    const now = 1_000_000;
    const m = new Map<string, GoodFix>([
      ["a", { km: 100, at: now, speed: 0, kind: "gps" }],
      ["b", { km: 100.5, at: now - 60_000, speed: 10, kind: "gps" }], // moved on 0.6 km
      ["c", { km: 140, at: now, speed: 0, kind: "gps" }], // outlier
      ["old", { km: 10, at: now - 10 * 60_000, speed: 0, kind: "gps" }], // stale
    ]);
    const c = combine(m, now)!;
    expect(c.riders).toBe(2);
    expect(c.km).toBeCloseTo(100.55, 1);
    expect(c.cellOnly).toBe(false);
    expect(combine(new Map([["x", { km: 1, at: 0, speed: 0, kind: "gps" }]]), now)).toBeNull();
  });

  it("delay against the timetable, and stops around a km", () => {
    const stops = [{ code: "XTA", arr: null, dep: 360 }, { code: "XTB", arr: 420, dep: 425 }, { code: "XTC", arr: 510, dep: 515 }, { code: "XTD", arr: 600, dep: null }];
    const km = [0, 60, 160, 260];
    const date = "2027-01-04";
    expect(delayAt(stops, km, date, 30, runTimeMs(date, 400))).toBe(10); // due at 06:30, there at 06:40
    expect(delayAt(stops, km, date, 60, runTimeMs(date, 423))).toBe(0); // standing at XTB on time
    expect(delayAt(stops, km, date, 60, runTimeMs(date, 440))).toBe(15); // still at XTB, 15 after departure
    expect(stopsAroundKm(km, 100)).toEqual({ lastIdx: 1, nextIdx: 2, atStation: false });
    expect(stopsAroundKm(km, 160.1)).toEqual({ lastIdx: 2, nextIdx: 3, atStation: true });
  });
});

describe("Part 192 — Skrim Rail crowd engine (HTTP, two accounts)", () => {
  let server: TestServerHandle;
  const stamp = Date.now().toString(36);
  const a = `part192-a-${stamp}`;
  const b = `part192-b-${stamp}`;
  const http = async (who: string, method: string, path: string, body?: unknown) => {
    const r = await fetch(`${server.baseUrl}${path}`, { method, headers: { Authorization: `Bearer ${signAccessToken({ subject: who })}`, "Content-Type": "application/json" }, body: body ? JSON.stringify(body) : undefined });
    return { status: r.status, j: (await r.json().catch(() => ({}))) as any };
  };
  beforeAll(async () => {
    server = await getTestServer();
    await seedRailFixture();
  });
  afterAll(async () => {
    const keys = await redis.keys(`rail:*:${RAIL_FIXTURE.train}:*`).catch(() => [] as string[]);
    if (keys.length) await redis.del(...keys);
    await redis.del(`rail:rej:${a}`, `rail:rej:${b}`).catch(() => 0);
    await pool.query(`DELETE FROM rail_journeys WHERE user_id LIKE 'part192-%'`).catch(() => undefined);
    await clearRailFixture();
  });

  it("two riders make a live place; an off-track place is rejected; ending takes a rider out", async () => {
    const ja = (await http(a, "POST", "/rail/journeys", { trainNumber: RAIL_FIXTURE.train, consentVersion: config.rail.consentVersion })).j.journey;
    const jb = (await http(b, "POST", "/rail/journeys", { trainNumber: RAIL_FIXTURE.train, consentVersion: config.rail.consentVersion })).j.journey;
    const now = Date.now();
    const upA = await http(a, "POST", `/rail/journeys/${ja.id}/points`, { points: [fix(99, now - 60_000), fix(100, now - 1000)] });
    expect(upA.j).toMatchObject({ stored: 2, accepted: 2, rejected: 0 });
    const upB = await http(b, "POST", `/rail/journeys/${jb.id}/points`, { points: [fix(100.2, now - 1000), { lat: 17.4, lon: 78.3, accuracy: 10, at: now }] });
    expect(upB.j).toMatchObject({ stored: 2, accepted: 1, rejected: 1 });
    const bad = await pool.query(`SELECT reject_reason FROM rail_points WHERE journey_id = $1 AND accepted = false`, [jb.id]);
    expect(bad.rows[0].reject_reason).toBe("off_track");

    const live = (await http(a, "GET", `/rail/trains/${RAIL_FIXTURE.train}/live?date=${ja.runDate}`)).j.live;
    expect(live).toMatchObject({ label: "live_riders", riders: 2, lastCode: "XTB", nextCode: "XTC", atStation: false });
    expect(live.km).toBeGreaterThan(99);
    expect(live.km).toBeLessThan(102);

    await http(b, "POST", `/rail/journeys/${jb.id}/end`, {});
    const after = (await http(a, "GET", `/rail/trains/${RAIL_FIXTURE.train}/live?date=${ja.runDate}`)).j.live;
    expect(after.riders).toBe(1);
  });
});
