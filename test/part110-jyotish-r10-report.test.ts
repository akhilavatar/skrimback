// -----------------------------------------------------------------------------
// PART 110 — Jyotish Mitra round 10: life areas and the full report.
// -----------------------------------------------------------------------------
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { getTestServer, type TestServerHandle } from "./helpers/testServer.js";
import { signAccessToken } from "./helpers/testAuth.js";
import { pool } from "../src/db/pool.js";
import { buildChart } from "../src/services/jyotish/chartService.js";
import { catalogEntry } from "../src/services/jyotish/textCatalog.js";
import { fullReport, limbsAt, LIFE_AREAS } from "../src/services/jyotish/lifeAreas.js";
import { config } from "../src/config.js";

const base = { date: "1990-05-15", time: "10:30", timeAccuracy: "exact" as const, latitude: 17.385, longitude: 78.4867, timeZone: "Asia/Kolkata", nodeType: "mean" as const };

describe("Part 110 — report (pure)", () => {
  const r = buildChart(base);
  if (!r.ok) throw new Error("chart failed");
  const report = fullReport(r.chart, base.date, new Date("2025-01-01T00:00:00Z"));

  it("has every life area with a tone and reasons", () => {
    expect(report.areas.map((a) => a.id)).toEqual(LIFE_AREAS.map((a) => a.id));
    for (const a of report.areas) {
      expect(["supportive", "mixed", "challenging"]).toContain(a.tone);
      expect(a.houses[0].house).toBe(LIFE_AREAS.find((x) => x.id === a.id)!.houses[0]);
      expect(a.keys[0]).toBe(`area.${a.id}`);
    }
  });

  it("every text key it asks for is in the astrologer's catalog", () => {
    for (const k of report.keys) expect(catalogEntry(k), k).toBeTruthy();
  });

  it("birth Panchang: 15 May 1990 was a Tuesday", () => {
    expect(report.birthPanchang.vara.english).toBe("Tuesday");
    expect(report.birthPanchang.tithi.number).toBeGreaterThanOrEqual(1);
    expect(limbsAt(new Date(r.chart.birth.utc), 2).karana.name.length).toBeGreaterThan(2);
  });

  it("carries Dashas and Sade Sati", () => {
    expect(report.vimshottari.mahadashas).toHaveLength(9);
    expect(report.current).not.toBeNull();
    expect(report.saturn.length).toBeGreaterThan(0);
  });
});

describe("Part 110 — route", () => {
  let server: TestServerHandle;
  const stamp = Date.now().toString(36);
  const asha = `part110-asha-${stamp}`;
  const ravi = `part110-ravi-${stamp}`;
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
  afterAll(async () => { config.jyotish.passFeatures.push(...savedPassFeatures); await pool.query(`DELETE FROM jyotish_profiles WHERE owner_user_id LIKE 'part110-%'`).catch(() => {}); });

  it("report is owner-only", async () => {
    const created = await call("POST", "/jyotish/profiles", asha, { name: "Asha", relation: "self", ...base });
    const id = created.j.profile.id;
    const rep = await call("GET", `/jyotish/profiles/${id}/report`, asha);
    expect(rep.status).toBe(200);
    expect(rep.j.profile.name).toBe("Asha");
    expect(rep.j.report.areas).toHaveLength(9);
    expect((await call("GET", `/jyotish/profiles/${id}/report`, ravi)).status).toBe(404);
  });
});
