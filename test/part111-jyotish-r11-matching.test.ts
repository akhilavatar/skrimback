// -----------------------------------------------------------------------------
// PART 111 — Jyotish Mitra round 11: Kundli matching.
// -----------------------------------------------------------------------------
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { getTestServer, type TestServerHandle } from "./helpers/testServer.js";
import { signAccessToken } from "./helpers/testAuth.js";
import { pool } from "../src/db/pool.js";
import { buildChart } from "../src/services/jyotish/chartService.js";
import { gunaMilan, manglik, matchCharts, nadiOf, poruthams, rajjuOf, vashyaOf } from "../src/services/jyotish/matching.js";
import { config } from "../src/config.js";

const base = { date: "1990-05-15", time: "10:30", timeAccuracy: "exact" as const, latitude: 17.385, longitude: 78.4867, timeZone: "Asia/Kolkata", nodeType: "mean" as const };
const other = { ...base, date: "1993-11-02", time: "18:45", latitude: 28.61, longitude: 77.21 };

describe("Part 111 — matching (pure)", () => {
  it("Nadi and Rajju follow the classical zig-zag", () => {
    expect([1, 2, 3, 4, 5, 6, 7].map(nadiOf)).toEqual(["adi", "madhya", "antya", "antya", "madhya", "adi", "adi"]);
    expect(nadiOf(27)).toBe("antya");
    expect(rajjuOf(1)).toBe("pada");
    expect(rajjuOf(5)).toBe("shiro");
    expect(rajjuOf(19)).toBe("pada");
    expect(vashyaOf(9, 10)).toBe("manava");
    expect(vashyaOf(9, 20)).toBe("chatushpada");
  });

  it("the same Moon twice scores 28 with Nadi dosha", () => {
    const p = { nakshatra: 1, rashi: 1, moonDegree: 5 };
    const g = gunaMilan(p, p);
    expect(g.total).toBe(28);
    expect(g.kootas.find((k) => k.id === "nadi")!.points).toBe(0);
    expect(g.nadiDosha).toBe(true);
  });

  it("Ashwini and Bharani in Mesha: different Nadi, no Bhakoot dosha", () => {
    const g = gunaMilan({ nakshatra: 1, rashi: 1, moonDegree: 5 }, { nakshatra: 2, rashi: 1, moonDegree: 20 });
    expect(g.kootas.find((k) => k.id === "nadi")!.points).toBe(8);
    expect(g.kootas.find((k) => k.id === "bhakoot")!.points).toBe(7);
    expect(g.kootas.find((k) => k.id === "yoni")).toMatchObject({ groom: "Horse", bride: "Elephant" });
  });

  it("Nadi dosha cancels for the same sign with different stars", () => {
    // Ashwini (adi) and Ardra (adi) can't share a sign; Krittika 4th pada and Rohini are both antya in Vrishabha.
    const g = gunaMilan({ nakshatra: 3, rashi: 2, moonDegree: 5 }, { nakshatra: 4, rashi: 2, moonDegree: 15 });
    expect(g.kootas.find((k) => k.id === "nadi")!.points).toBe(0);
    expect(g.nadiDosha).toBe(false);
    expect(g.cancellations.length).toBeGreaterThan(0);
  });

  it("real charts: totals within 36, ten Poruthams, Manglik counted from Moon", () => {
    const a = buildChart(base);
    const b = buildChart(other);
    if (!a.ok || !b.ok) throw new Error("chart failed");
    const m = matchCharts(a.chart, b.chart);
    expect(m.guna.total).toBeGreaterThanOrEqual(0);
    expect(m.guna.total).toBeLessThanOrEqual(36);
    expect(m.poruthams).toHaveLength(10);
    expect(m.synastry).toHaveLength(8);
    const mars = a.chart.grahas.find((g) => g.id === "mars")!.rashi;
    const h = ((mars - a.chart.summary.moonRashi + 12) % 12) + 1;
    expect(manglik(a.chart).fromMoon).toBe([1, 2, 4, 7, 8, 12].includes(h));
    expect(poruthams({ nakshatra: 1, rashi: 1, moonDegree: 1 }, { nakshatra: 18, rashi: 8, moonDegree: 20 }).find((p) => p.id === "vedha")!.ok).toBe(false);
  });
});

describe("Part 111 — route", () => {
  let server: TestServerHandle;
  const stamp = Date.now().toString(36);
  const asha = `part111-asha-${stamp}`;
  const ravi = `part111-ravi-${stamp}`;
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
  afterAll(async () => { config.jyotish.passFeatures.push(...savedPassFeatures); await pool.query(`DELETE FROM jyotish_profiles WHERE owner_user_id LIKE 'part111-%'`).catch(() => {}); });

  it("matches two of my own profiles only", async () => {
    const me = (await call("POST", "/jyotish/profiles", asha, { name: "Asha", relation: "self", ...base })).j.profile.id;
    const friend = (await call("POST", "/jyotish/profiles", asha, { name: "Kiran", relation: "friend", consentConfirmed: true, ...other })).j.profile.id;
    const ok = await call("POST", "/jyotish/match", asha, { groomProfileId: friend, brideProfileId: me });
    expect(ok.status).toBe(200);
    expect(ok.j.match.guna.kootas).toHaveLength(8);
    expect((await call("POST", "/jyotish/match", asha, { groomProfileId: me, brideProfileId: me })).status).toBe(400);
    expect((await call("POST", "/jyotish/match", ravi, { groomProfileId: friend, brideProfileId: me })).status).toBe(404);
  });
});
