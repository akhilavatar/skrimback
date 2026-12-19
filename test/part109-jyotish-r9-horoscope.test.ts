// -----------------------------------------------------------------------------
// PART 109 — Jyotish Mitra round 9: Rashifal, day score, daily push.
// -----------------------------------------------------------------------------
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { getTestServer, type TestServerHandle } from "./helpers/testServer.js";
import { signAccessToken } from "./helpers/testAuth.js";
import { pool } from "../src/db/pool.js";
import { buildChart } from "../src/services/jyotish/chartService.js";
import { dayScore, luckyFor, periodWindow, rashifal, spans } from "../src/services/jyotish/horoscope.js";
import { runJyotishDailyPush } from "../src/jobs/jyotishDailyPushJob.js";
import { config } from "../src/config.js";

const base = { date: "1990-05-15", time: "10:30", timeAccuracy: "exact" as const, latitude: 17.385, longitude: 78.4867, timeZone: "Asia/Kolkata", nodeType: "mean" as const };
const delhi = { latitude: 28.61, longitude: 77.21, timeZone: "Asia/Kolkata" };

describe("Part 109 — horoscope (pure)", () => {
  it("periods: the week runs Monday to Sunday", () => {
    expect(periodWindow("week", "2025-01-01", "Asia/Kolkata")).toMatchObject({ from: "2024-12-30", to: "2025-01-05" });
    expect(periodWindow("month", "2025-02-10", "Asia/Kolkata")).toMatchObject({ from: "2025-02-01", to: "2025-02-28" });
    expect(periodWindow("year", "2025-06-10", "Asia/Kolkata")).toMatchObject({ from: "2025-01-01", to: "2025-12-31" });
  });

  it("the Moon changes sign two or three times a week and the spans join up", () => {
    const w = periodWindow("week", "2025-01-01", "Asia/Kolkata")!;
    const moon = spans("moon", w.start, w.end, "mean");
    expect(moon.length).toBeGreaterThanOrEqual(3);
    expect(moon.length).toBeLessThanOrEqual(5);
    for (let i = 1; i < moon.length; i++) expect(moon[i].start).toBe(moon[i - 1].end);
  });

  it("daily Rashifal counts houses from each sign", () => {
    const r = rashifal("day", "2025-01-01", "Asia/Kolkata", "mean")!;
    expect(r.signs).toHaveLength(12);
    const moon = r.transits.find((t) => t.graha === "moon")!;
    const own = r.signs[moon.rashi - 1].items.find((i) => i.graha === "moon" && i.start === moon.start)!;
    expect(own.house).toBe(1);
    expect(own.key).toBe("gochar.moon.1");
    const next = r.signs[moon.rashi % 12].items.find((i) => i.graha === "moon" && i.start === moon.start)!;
    expect(next.house).toBe(12);
  });

  it("lucky items prefer a supportive Jupiter, else fall back", () => {
    expect(luckyFor([{ graha: "jupiter", house: 5 }, { graha: "venus", house: 1 }], "sun").planet).toBe("jupiter");
    expect(luckyFor([{ graha: "jupiter", house: 1 }], "saturn")).toMatchObject({ planet: "saturn", number: 8 });
  });

  it("day score adds up its parts and stays within 0 to 100", () => {
    const r = buildChart(base);
    if (!r.ok) throw new Error("chart failed");
    const s = dayScore(r.chart, "2025-01-01", delhi, "mean")!;
    expect(s.score).toBe(s.parts.reduce((a, p) => a + p.points, 0));
    expect(s.score).toBeGreaterThanOrEqual(0);
    expect(s.score).toBeLessThanOrEqual(100);
    expect(s.parts.reduce((a, p) => a + p.max, 0)).toBe(100);
    expect(["good", "mixed", "gentle"]).toContain(s.label);
  });
});

describe("Part 109 — routes and daily push", () => {
  let server: TestServerHandle;
  const stamp = Date.now().toString(36);
  const asha = `part109-asha-${stamp}`;
  const ravi = `part109-ravi-${stamp}`;
  const call = async (method: string, path: string, who: string, body?: unknown) => {
    const res = await fetch(`${server.baseUrl}${path}`, {
      method,
      headers: { Authorization: `Bearer ${signAccessToken({ subject: who })}`, "Content-Type": "application/json" },
      body: body ? JSON.stringify(body) : undefined,
    });
    return { status: res.status, j: (await res.json().catch(() => ({}))) as any };
  };
  // Round 19 puts this feature behind the lifetime pass; these tests check the feature itself (part117 checks the pass).
  let savedPassFeatures: string[] = [];
  beforeAll(async () => { server = await getTestServer(); savedPassFeatures = config.jyotish.passFeatures.splice(0); });
  afterAll(async () => { config.jyotish.passFeatures.push(...savedPassFeatures);
    await pool.query(`DELETE FROM jyotish_settings WHERE user_id LIKE 'part109-%'`).catch(() => {});
    await pool.query(`DELETE FROM notifications WHERE recipient_user_id LIKE 'part109-%'`).catch(() => {});
    await pool.query(`DELETE FROM jyotish_profiles WHERE owner_user_id LIKE 'part109-%'`).catch(() => {});
  });

  it("horoscope, day score, month scores, settings and one push a day", async () => {
    const h = await call("GET", "/jyotish/horoscope?period=week&date=2025-01-01", asha);
    expect(h.status).toBe(200);
    expect(h.j.rashifal.signs).toHaveLength(12);
    expect((await call("GET", "/jyotish/horoscope?period=decade&date=2025-01-01", asha)).status).toBe(400);

    const created = await call("POST", "/jyotish/profiles", asha, { name: "Asha", relation: "self", ...base });
    const id = created.j.profile.id;
    const place = "lat=28.61&lon=77.21&tz=Asia/Kolkata";
    const ds = await call("GET", `/jyotish/profiles/${id}/day-score?date=2025-01-01&${place}`, asha);
    expect(ds.status).toBe(200);
    expect(typeof ds.j.dayScore.score).toBe("number");
    expect((await call("GET", `/jyotish/profiles/${id}/day-score?date=2025-01-01&${place}`, ravi)).status).toBe(404);
    const ms = await call("GET", `/jyotish/profiles/${id}/month-scores?year=2025&month=2&${place}`, asha);
    expect(ms.j.days).toHaveLength(28);

    expect((await call("GET", "/jyotish/settings", asha)).j.settings).toMatchObject({ dailyPush: false, pushHour: 7 });
    expect((await call("PUT", "/jyotish/settings", asha, { dailyPush: true, profileId: null, pushHour: 7, timeZone: "Asia/Kolkata" })).status).toBe(400);
    expect((await call("PUT", "/jyotish/settings", ravi, { dailyPush: true, profileId: id, pushHour: 7, timeZone: "Asia/Kolkata" })).status).toBe(404);
    const saved = await call("PUT", "/jyotish/settings", asha, { dailyPush: true, profileId: id, pushHour: 7, timeZone: "Asia/Kolkata" });
    expect(saved.j.settings).toMatchObject({ dailyPush: true, profileId: id });

    // 03:00 UTC is 08:30 in India, past the 7 o'clock push hour.
    const morning = new Date("2025-01-01T03:00:00Z");
    await runJyotishDailyPush(morning);
    await runJyotishDailyPush(morning);
    const n = await pool.query(`SELECT metadata FROM notifications WHERE recipient_user_id = $1 AND type = 'jyotish_daily'`, [asha]);
    expect(n.rowCount).toBe(1);
    expect(typeof n.rows[0].metadata.score).toBe("number");
  });
});
