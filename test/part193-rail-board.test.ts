// -----------------------------------------------------------------------------
// PART 193 — Skrim Rail round 8: a station's board.
//
// Trains due in the window by the timetable; with a rider's place the delay
// moves the expected time and the row says it's live; a train that has
// already passed drops off; the route answers with the shapes the app reads.
// -----------------------------------------------------------------------------
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { getTestServer, type TestServerHandle } from "./helpers/testServer.js";
import { signAccessToken } from "./helpers/testAuth.js";
import { redis } from "../src/redis/client.js";
import { stationBoard } from "../src/services/rail/boardService.js";
import { clearTrainCache } from "../src/services/rail/liveService.js";
import { istDate, runTimeMs } from "../src/data/rail/time.js";
import { clearRailFixture, RAIL_FIXTURE, seedRailFixture } from "./helpers/railFixture.js";

describe("Part 193 — Skrim Rail station board", () => {
  let server: TestServerHandle;
  const date = istDate(Date.now());
  const fixKey = `rail:fix:${RAIL_FIXTURE.train}:${date}`;
  beforeAll(async () => {
    server = await getTestServer();
    await seedRailFixture();
    clearTrainCache();
  });
  afterAll(async () => {
    await redis.del(fixKey, `rail:last:${RAIL_FIXTURE.train}:${date}`);
    await clearRailFixture();
  });

  it("lists the train due at XTB by the timetable", async () => {
    const now = runTimeMs(date, 400); // 06:40, XTB due 07:00
    const b = (await stationBoard("XTB", 2, now))!;
    const row = b.rows.find((r) => r.number === RAIL_FIXTURE.train && r.runDate === date)!;
    expect(row).toMatchObject({ source: "timetable", delayMin: null, seq: 2 });
    expect(row.expArrMs).toBe(runTimeMs(date, 420));
  });

  it("a rider's place moves the expected time and marks it live", async () => {
    const now = runTimeMs(date, 400);
    await redis.hset(fixKey, "test-journey", JSON.stringify({ km: 30, at: now, speed: 0, kind: "gps" })); // due at km 30 at 06:30 -> 10 late
    const b = (await stationBoard("XTB", 2, now))!;
    const row = b.rows.find((r) => r.number === RAIL_FIXTURE.train && r.runDate === date)!;
    expect(row).toMatchObject({ source: "live_riders", delayMin: 10 });
    expect(row.expArrMs).toBe(runTimeMs(date, 430));
  });

  it("drops a train that has already passed", async () => {
    const now = runTimeMs(date, 470);
    await redis.hset(fixKey, "test-journey", JSON.stringify({ km: 110, at: now, speed: 0, kind: "gps" }));
    const b = (await stationBoard("XTB", 2, now))!;
    expect(b.rows.find((r) => r.number === RAIL_FIXTURE.train && r.runDate === date)).toBeUndefined();
  });

  it("answers over HTTP and checks the hours", async () => {
    const h = { Authorization: `Bearer ${signAccessToken({ subject: `part193-${Date.now()}` })}` };
    const ok = await fetch(`${server.baseUrl}/rail/stations/XTB/board?hours=3`, { headers: h });
    expect(ok.status).toBe(200);
    const j: any = await ok.json();
    expect(j.station.code).toBe("XTB");
    expect(Array.isArray(j.rows)).toBe(true);
    expect((await fetch(`${server.baseUrl}/rail/stations/XTB/board?hours=99`, { headers: h })).status).toBe(400);
    expect((await fetch(`${server.baseUrl}/rail/stations/QQQQ/board`, { headers: h })).status).toBe(404);
  });
});
