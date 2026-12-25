// -----------------------------------------------------------------------------
// PART 190 — Skrim Rail round 5: the timetable estimate.
//
// Pure checks: which run matters now (running, next to start, just arrived,
// overnight trains, trains that don't run daily), where the timetable puts the
// train (between stops, standing at a stop, before the start, after the end),
// a delay shifting it, and the reverse (when is the train due at a km).
// HTTP: GET /rail/trains/:number/live with the made-up train.
// -----------------------------------------------------------------------------
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { getTestServer, type TestServerHandle } from "./helpers/testServer.js";
import { signAccessToken } from "./helpers/testAuth.js";
import { estimateAt, fillKm, pickRunDate, scheduledAtKm, type EstStop } from "../src/data/rail/estimate.js";
import { runTimeMs } from "../src/data/rail/time.js";
import { clearRailFixture, RAIL_FIXTURE, seedRailFixture } from "./helpers/railFixture.js";

const stops: EstStop[] = [
  { code: "XTA", arr: null, dep: 360 },
  { code: "XTB", arr: 420, dep: 425 },
  { code: "XTC", arr: 510, dep: 515 },
  { code: "XTD", arr: 600, dep: null },
];
const km = [0, 60, 160, 260];
const MON = "2027-01-04";
const at = (date: string, min: number) => runTimeMs(date, min);

describe("Part 190 — Skrim Rail timetable estimate (pure)", () => {
  it("between two stops, at a stop, before the start, after the end", () => {
    const mid = estimateAt(stops, km, MON, at(MON, 390));
    expect(mid).toMatchObject({ state: "running", atStation: false, lastIdx: 0, nextIdx: 1 });
    expect(mid.km).toBeCloseTo(30, 6);
    const halt = estimateAt(stops, km, MON, at(MON, 422));
    expect(halt).toMatchObject({ state: "running", atStation: true, lastIdx: 1, km: 60 });
    expect(estimateAt(stops, km, MON, at(MON, 300))).toMatchObject({ state: "not_started", lastIdx: -1, nextIdx: 0, km: 0 });
    expect(estimateAt(stops, km, MON, at(MON, 700))).toMatchObject({ state: "arrived", nextIdx: null, km: 260 });
  });

  it("a delay shifts the place and every later time", () => {
    const e = estimateAt(stops, km, MON, at(MON, 390), 10);
    expect(e.km).toBeCloseTo(20, 6);
    expect(e.etas[3].arrMs).toBe(at(MON, 610));
  });

  it("fills a missing km by time", () => {
    expect(fillKm(stops, [0, null, 160, 260])[1]).toBeCloseTo((60 / 150) * 160, 6);
  });

  it("when the timetable puts the train at a km", () => {
    expect(scheduledAtKm(stops, km, 30)).toEqual({ from: 390, to: 390 });
    expect(scheduledAtKm(stops, km, 60.2)).toEqual({ from: 420, to: 425 });
    expect(scheduledAtKm(stops, km, 300)).toBeNull();
  });

  it("picks the run that matters now", () => {
    // 05:00 on Monday: nothing running, yesterday's finished long ago -> today's
    expect(pickRunDate(stops, 127, at(MON, 300))).toBe(MON);
    // 07:00 Monday -> the run on the move
    expect(pickRunDate(stops, 127, at(MON, 420))).toBe(MON);
    // 11:00 Monday, an hour after arriving -> still today's (shown as arrived)
    expect(pickRunDate(stops, 127, at(MON, 660))).toBe(MON);
    // 15:00 Monday -> tomorrow's
    expect(pickRunDate(stops, 127, at(MON, 900))).toBe("2027-01-05");
    // a Tuesday-only train, looked at on Monday -> Tuesday
    expect(pickRunDate(stops, 2, at(MON, 300))).toBe("2027-01-05");
  });

  it("an overnight train that left yesterday is today's running train", () => {
    const night: EstStop[] = [{ code: "A", arr: null, dep: 1320 }, { code: "B", arr: 1740, dep: null }]; // 22:00 to 05:00 next day
    expect(pickRunDate(night, 127, at(MON, 120))).toBe("2027-01-03");
  });
});

describe("Part 190 — Skrim Rail live estimate (HTTP)", () => {
  let server: TestServerHandle;
  const me = `part190-${Date.now().toString(36)}`;
  const http = async (path: string) => {
    const r = await fetch(`${server.baseUrl}${path}`, { headers: { Authorization: `Bearer ${signAccessToken({ subject: me })}` } });
    return { status: r.status, j: (await r.json().catch(() => ({}))) as any };
  };
  beforeAll(async () => {
    server = await getTestServer();
    await seedRailFixture();
  });
  afterAll(async () => {
    await clearRailFixture();
  });

  it("gives the timetable estimate with a place and every stop's time", async () => {
    const r = await http(`/rail/trains/${RAIL_FIXTURE.train}/live`);
    expect(r.status).toBe(200);
    expect(r.j.live).toMatchObject({ trainNumber: RAIL_FIXTURE.train, label: "timetable_estimate", riders: 0, delayMin: 0 });
    expect(r.j.live.etas).toHaveLength(4);
    expect(typeof r.j.live.lat).toBe("number");
  });

  it("checks the run date", async () => {
    expect((await http(`/rail/trains/${RAIL_FIXTURE.train}/live?date=2001-01-01`)).status).toBe(400);
    expect((await http(`/rail/trains/${RAIL_FIXTURE.train}/live?date=bad`)).status).toBe(400);
    expect((await http(`/rail/trains/ZZ999/live`)).status).toBe(404);
  });
});
