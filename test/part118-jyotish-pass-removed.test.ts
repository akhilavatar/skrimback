// -----------------------------------------------------------------------------
// PART 118 — Jyotish Mitra: the lifetime pass is taken out again.
// Every Jyotish feature is free, and the pass routes are gone.
// -----------------------------------------------------------------------------
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { getTestServer, type TestServerHandle } from "./helpers/testServer.js";
import { signAccessToken } from "./helpers/testAuth.js";
import { pool } from "../src/db/pool.js";

const base = { date: "1990-05-15", time: "10:30", timeAccuracy: "exact" as const, latitude: 17.385, longitude: 78.4867, timeZone: "Asia/Kolkata", nodeType: "mean" as const };

describe("Part 118 — Jyotish Mitra is free again", () => {
  let server: TestServerHandle;
  const who = `part118-asha-${Date.now().toString(36)}`;
  const call = async (method: string, path: string, body?: unknown) => {
    const res = await fetch(`${server.baseUrl}${path}`, {
      method,
      headers: { Authorization: `Bearer ${signAccessToken({ subject: who })}`, "Content-Type": "application/json" },
      body: body ? JSON.stringify(body) : undefined,
    });
    return { status: res.status, j: (await res.json().catch(() => ({}))) as any };
  };
  beforeAll(async () => { server = await getTestServer(); });
  afterAll(async () => { await pool.query(`DELETE FROM jyotish_profiles WHERE owner_user_id LIKE 'part118-%'`).catch(() => {}); });

  it("the report, matching and day score open without any pass", async () => {
    const a = await call("POST", "/jyotish/profiles", { name: "Asha", relation: "self", ...base });
    const b = await call("POST", "/jyotish/profiles", { name: "Ravi", relation: "friend", consentConfirmed: true, ...base, date: "1991-02-03" });
    expect((await call("GET", `/jyotish/profiles/${a.j.profile.id}/report`)).status).toBe(200);
    expect((await call("GET", `/jyotish/profiles/${a.j.profile.id}/day-score?date=2026-01-01&lat=17.4&lon=78.5&tz=Asia/Kolkata`)).status).toBe(200);
    expect((await call("POST", "/jyotish/match", { groomProfileId: b.j.profile.id, brideProfileId: a.j.profile.id })).status).toBe(200);
  });

  it("the pass routes are gone", async () => {
    expect((await call("GET", "/jyotish/pass")).status).toBe(404);
    expect((await call("POST", "/jyotish/pass/coins")).status).toBe(404);
  });
});
