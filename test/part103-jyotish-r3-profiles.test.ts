// -----------------------------------------------------------------------------
// PART 103 — Jyotish Mitra round 3: birth profiles and their Kundli.
// Two real accounts: each sees only their own profiles; the other gets 404.
// -----------------------------------------------------------------------------
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { getTestServer, type TestServerHandle } from "./helpers/testServer.js";
import { signAccessToken } from "./helpers/testAuth.js";
import { pool } from "../src/db/pool.js";

describe("Part 103 — Jyotish Mitra round 3 profiles", () => {
  let server: TestServerHandle;
  const stamp = Date.now().toString(36);
  const asha = `part103-asha-${stamp}`;
  const ravi = `part103-ravi-${stamp}`;
  const call = async (method: string, path: string, who: string, body?: unknown) => {
    const r = await fetch(`${server.baseUrl}${path}`, {
      method,
      headers: { Authorization: `Bearer ${signAccessToken({ subject: who })}`, "Content-Type": "application/json" },
      body: body ? JSON.stringify(body) : undefined,
    });
    return { status: r.status, j: (await r.json().catch(() => ({}))) as any };
  };
  const me = { name: "Asha", relation: "self", date: "1990-05-15", time: "10:30", timeAccuracy: "exact", latitude: 17.385, longitude: 78.4867, placeLabel: "Hyderabad", timeZone: "Asia/Kolkata" };

  beforeAll(async () => {
    server = await getTestServer();
  });
  afterAll(async () => {
    await pool.query(`DELETE FROM jyotish_profiles WHERE owner_user_id LIKE 'part103-%'`).catch(() => {});
  });

  it("adds my own profile and its Kundli; only one 'me' profile", async () => {
    const r = await call("POST", "/jyotish/profiles", asha, me);
    expect(r.status).toBe(201);
    const chart = await call("GET", `/jyotish/profiles/${r.j.profile.id}/chart`, asha);
    expect(chart.status).toBe(200);
    expect(chart.j.chart.birth.utc).toBe("1990-05-15T05:00:00.000Z");
    expect(chart.j.profile.placeLabel).toBe("Hyderabad");
    expect((await call("POST", "/jyotish/profiles", asha, { ...me, name: "Asha again" })).status).toBe(409);
  });

  it("someone else's details need permission; unknown time is allowed without a time", async () => {
    const mom = { ...me, name: "Amma", relation: "family", time: null, timeAccuracy: "unknown" };
    expect((await call("POST", "/jyotish/profiles", asha, mom)).status).toBe(400);
    const ok = await call("POST", "/jyotish/profiles", asha, { ...mom, consentConfirmed: true });
    expect(ok.status).toBe(201);
    expect(ok.j.profile.time).toBeNull();
    const chart = await call("GET", `/jyotish/profiles/${ok.j.profile.id}/chart`, asha);
    expect(chart.j.chart.lagna).toBeNull();
    expect(chart.j.chart.settings.housesFrom).toBe("moon");
  });

  it("another account can't read, change or delete my profiles", async () => {
    const list = await call("GET", "/jyotish/profiles", asha);
    const id = list.j.profiles[0].id;
    expect(list.j.profiles[0].relation).toBe("self");
    expect((await call("GET", "/jyotish/profiles", ravi)).j.profiles).toEqual([]);
    expect((await call("GET", `/jyotish/profiles/${id}/chart`, ravi)).status).toBe(404);
    expect((await call("PATCH", `/jyotish/profiles/${id}`, ravi, { ...me, name: "Hacked" })).status).toBe(404);
    expect((await call("DELETE", `/jyotish/profiles/${id}`, ravi)).status).toBe(404);
    expect((await call("GET", `/jyotish/profiles/not-a-uuid/chart`, ravi)).status).toBe(404);
  });

  it("edits and deletes for good", async () => {
    const list = await call("GET", "/jyotish/profiles", asha);
    const mom = list.j.profiles.find((p: any) => p.name === "Amma");
    const upd = await call("PATCH", `/jyotish/profiles/${mom.id}`, asha, {
      name: "Amma", relation: "family", date: "1965-02-01", time: "06:15", timeAccuracy: "approximate", timeWindowMinutes: 30,
      latitude: 16.5, longitude: 80.6, placeLabel: "Vijayawada", timeZone: "Asia/Kolkata", consentConfirmed: true,
    });
    expect(upd.status).toBe(200);
    expect(upd.j.profile).toMatchObject({ date: "1965-02-01", time: "06:15", timeAccuracy: "approximate", timeWindowMinutes: 30 });
    expect((await call("DELETE", `/jyotish/profiles/${mom.id}`, asha)).status).toBe(200);
    expect((await call("GET", `/jyotish/profiles/${mom.id}/chart`, asha)).status).toBe(404);
  });

  it("rejects bad details", async () => {
    expect((await call("POST", "/jyotish/profiles", ravi, { ...me, date: "2999-01-01" })).status).toBe(400);
    expect((await call("POST", "/jyotish/profiles", ravi, { ...me, time: null })).status).toBe(400);
    expect((await call("POST", "/jyotish/profiles", ravi, { ...me, timeZone: null })).status).toBe(400);
    expect((await call("POST", "/jyotish/profiles", ravi, { ...me, name: "" })).status).toBe(400);
  });
});
