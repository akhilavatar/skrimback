// -----------------------------------------------------------------------------
// PART 196 — Skrim Rail round 11: riders' reports at a station.
//
// The summary rules (most-agreed platform with its count, middle of the
// arrived times, only fresh crowd reports); reporting a platform and crowd
// through the API (one of each per account, a new one replaces the old);
// arrived only taken while the train could be there; the summary never says
// who reported; the station board shows the platform.
// -----------------------------------------------------------------------------
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { getTestServer, type TestServerHandle } from "./helpers/testServer.js";
import { signAccessToken } from "./helpers/testAuth.js";
import { pool } from "../src/db/pool.js";
import { summarizeReports, cleanReportValue } from "../src/data/rail/reports.js";
import { addReport, runReports } from "../src/services/rail/reportService.js";
import { clearTrainCache, trainBundle } from "../src/services/rail/liveService.js";
import { stationBoard } from "../src/services/rail/boardService.js";
import { istDate, runTimeMs } from "../src/data/rail/time.js";
import { clearRailFixture, RAIL_FIXTURE, seedRailFixture } from "./helpers/railFixture.js";

describe("Part 196 — report summary rules (pure)", () => {
  const now = 10_000_000;
  it("platform: most agreed, with the count; arrived: the middle time; crowd: fresh only", () => {
    const s = summarizeReports([
      { stationCode: "A", kind: "platform", value: "3", at: now - 5000 },
      { stationCode: "A", kind: "platform", value: "3", at: now - 4000 },
      { stationCode: "A", kind: "platform", value: "4", at: now - 1000 },
      { stationCode: "A", kind: "arrived", value: null, at: now - 60_000 },
      { stationCode: "A", kind: "arrived", value: null, at: now - 30_000 },
      { stationCode: "A", kind: "arrived", value: null, at: now - 999_999 },
      { stationCode: "A", kind: "crowd", value: "high", at: now - 60_000 },
      { stationCode: "A", kind: "crowd", value: "low", at: now - 60 * 60_000 },
    ], now);
    expect(s[0]).toMatchObject({ code: "A", platform: { value: "3", agree: 2, total: 3 }, arrivedMs: now - 60_000, arrivedCount: 3, crowd: { value: "high", count: 1 } });
  });
  it("cleans values", () => {
    expect(cleanReportValue("platform", " 3a")).toBe("3A");
    expect(cleanReportValue("platform", "0")).toBeUndefined();
    expect(cleanReportValue("crowd", "FULL")).toBe("full");
    expect(cleanReportValue("crowd", "packed")).toBeUndefined();
    expect(cleanReportValue("arrived", "anything")).toBeNull();
  });
});

describe("Part 196 — reports through the API", () => {
  let server: TestServerHandle;
  const stamp = Date.now().toString(36);
  const a = `part196-a-${stamp}`;
  const b = `part196-b-${stamp}`;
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
    await pool.query(`DELETE FROM rail_reports WHERE user_id LIKE 'part196-%'`).catch(() => undefined);
    await clearRailFixture();
  });

  it("platform and crowd: one each per account, a new one replaces the old", async () => {
    const base = { trainNumber: RAIL_FIXTURE.train, runDate: today, stationCode: "XTB" };
    expect((await http(a, "POST", "/rail/reports", { ...base, kind: "platform", value: "2" })).status).toBe(201);
    expect((await http(a, "POST", "/rail/reports", { ...base, kind: "platform", value: "3" })).status).toBe(201);
    const r = await http(b, "POST", "/rail/reports", { ...base, kind: "platform", value: "3" });
    expect(r.status).toBe(201);
    const xtb = r.j.reports.find((x: any) => x.code === "XTB");
    expect(xtb.platform).toEqual({ value: "3", agree: 2, total: 2 });
    expect(JSON.stringify(r.j)).not.toContain(a);
    expect((await http(a, "POST", "/rail/reports", { ...base, kind: "crowd", value: "high" })).status).toBe(201);
    expect((await http(a, "POST", "/rail/reports", { ...base, kind: "platform", value: "99" })).status).toBe(400);
    expect((await http(a, "POST", "/rail/reports", { ...base, stationCode: "NOPE", kind: "crowd", value: "low" })).status).toBe(400);

    const got = await http(a, "GET", `/rail/trains/${RAIL_FIXTURE.train}/reports?date=${today}`);
    expect(got.status).toBe(200);
    expect(got.j.mine).toEqual(expect.arrayContaining([{ stationCode: "XTB", kind: "platform", value: "3" }, { stationCode: "XTB", kind: "crowd", value: "high" }]));
    expect(got.j.reports.find((x: any) => x.code === "XTB").crowd).toEqual({ value: "high", count: 1 });
  });

  it("arrived is only taken while the train could be at the station", async () => {
    const bundle = (await trainBundle(RAIL_FIXTURE.train))!;
    const atXtb = runTimeMs(today, 420);
    expect(await addReport(a, bundle, { runDate: today, stationCode: "XTB", kind: "arrived" }, atXtb + 5 * 60_000)).toEqual({ ok: true });
    expect(await addReport(b, bundle, { runDate: today, stationCode: "XTB", kind: "arrived" }, atXtb + 7 * 60_000)).toEqual({ ok: true });
    expect(await addReport(a, bundle, { runDate: today, stationCode: "XTD", kind: "arrived" }, atXtb)).toEqual({ ok: false, reason: "not_now" });
    const s = (await runReports(RAIL_FIXTURE.train, today, atXtb + 8 * 60_000)).find((x) => x.code === "XTB")!;
    expect(s.arrivedCount).toBe(2);
    expect(s.arrivedMs).toBe(atXtb + 6 * 60_000);
  });

  it("the station board shows the reported platform", async () => {
    const board = await stationBoard("XTB", 8, runTimeMs(today, 400));
    const row = board!.rows.find((r) => r.number === RAIL_FIXTURE.train && r.runDate === today);
    expect(row?.platform).toEqual({ value: "3", agree: 2, total: 2 });
  });
});
