// -----------------------------------------------------------------------------
// PART 122 — Jyotish Mitra round 25: the report sections.
// -----------------------------------------------------------------------------
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { getTestServer, type TestServerHandle } from "./helpers/testServer.js";
import { signAccessToken } from "./helpers/testAuth.js";
import { pool } from "../src/db/pool.js";
import { buildChart } from "../src/services/jyotish/chartService.js";
import { analyseChart } from "../src/services/jyotish/analysis.js";
import { catalogEntry } from "../src/services/jyotish/textCatalog.js";
import { arudhas, avasthas, ghataChakra, jaiminiKarakas, reportSections, subPeriods, upagrahas } from "../src/services/jyotish/reportSections.js";

const base = { date: "1990-05-15", time: "10:30", timeAccuracy: "exact" as const, latitude: 17.385, longitude: 78.4867, timeZone: "Asia/Kolkata", nodeType: "mean" as const };
const chartOf = () => {
  const r = buildChart(base);
  if (!r.ok) throw new Error("chart failed");
  return r.chart;
};

describe("Part 122 — report sections (pure)", () => {
  it("Ghata Chakra for Kanya", () => {
    expect(ghataChakra(6)).toMatchObject({ month: "Bhadrapada", tithis: [5, 10, 15], weekday: "Saturday", nakshatra: 22, sign: 3 });
  });

  it("Chara Karakas run from the most degrees to the least", () => {
    const c = chartOf();
    const k = jaiminiKarakas(c).chara;
    expect(k).toHaveLength(7);
    for (let i = 1; i < 7; i++) expect(k[i - 1].degreeInRashi).toBeGreaterThanOrEqual(k[i].degreeInRashi);
  });

  it("Arudhas never fall in the house itself or its 7th", () => {
    const c = chartOf();
    for (const a of arudhas(c)!) expect([1, 7]).not.toContain(((a.houseFromLagna - a.house + 12) % 12) + 1);
  });

  it("Dhuma is the Sun plus 133°20', Upaketu the Sun less 30°", () => {
    const c = chartOf();
    const sun = c.grahas.find((g) => g.id === "sun")!.longitude;
    const u = upagrahas(c);
    const at = (id: string) => u.find((x) => x.id === id)!.longitude;
    expect(at("dhuma")).toBeCloseTo((sun + 133 + 20 / 60) % 360, 3);
    expect(at("upaketu")).toBeCloseTo((sun + 330) % 360, 3);
    expect(u.find((x) => x.id === "gulika")).toBeTruthy();
    expect(u.find((x) => x.id === "mandi")).toBeTruthy();
  });

  it("Baladi: odd signs count up, even signs count down", () => {
    const c = chartOf();
    for (const a of avasthas(c)) {
      const g = c.grahas.find((x) => x.id === a.planet)!;
      const part = Math.min(4, Math.floor(g.degreeInRashi / 6));
      const names = ["Bala", "Kumara", "Yuva", "Vriddha", "Mrita"];
      expect(a.baladi.startsWith(names[g.rashi % 2 === 1 ? part : 4 - part])).toBe(true);
    }
  });

  it("sub-periods fill their parent exactly", () => {
    const s = subPeriods("venus", 0, 120 * 1000);
    expect(s[0].lord).toBe("venus");
    expect(Date.parse(s[8].end)).toBeCloseTo(120 * 1000, -1);
  });

  it("everything together, with text keys", () => {
    const c = chartOf();
    const r = reportSections(c, analyseChart(c).shadbala, new Date("2026-12-20T00:00:00Z"));
    expect(r.bhavaSpashta!.houses[0].madhya).toBeCloseTo(c.lagna!.longitude, 3);
    expect(r.shodasha.table).toHaveLength(16);
    for (const v of r.shodasha.vimshopaka) expect(v.points).toBeLessThanOrEqual(20);
    expect(r.ishtaKashta!.length).toBe(7);
    expect(r.bhavaBala!.length).toBe(12);
    expect(r.sookshmaPrana!.sookshmas).toHaveLength(9);
    for (const k of [r.ghata.key, r.avakahada.key, r.karakas.key, r.dashaSupport.key]) expect(catalogEntry(k), k).toBeTruthy();
  });
});

describe("Part 122 — route", () => {
  let server: TestServerHandle;
  const stamp = Date.now().toString(36);
  const asha = `part122-asha-${stamp}`;
  const ravi = `part122-ravi-${stamp}`;
  const call = async (method: string, path: string, who: string, body?: unknown) => {
    const res = await fetch(`${server.baseUrl}${path}`, {
      method,
      headers: { Authorization: `Bearer ${signAccessToken({ subject: who })}`, "Content-Type": "application/json" },
      body: body ? JSON.stringify(body) : undefined,
    });
    return { status: res.status, j: (await res.json().catch(() => ({}))) as any };
  };
  beforeAll(async () => { server = await getTestServer(); });
  afterAll(async () => { await pool.query(`DELETE FROM jyotish_profiles WHERE owner_user_id LIKE 'part122-%'`).catch(() => {}); });

  it("only the owner", async () => {
    const id = (await call("POST", "/jyotish/profiles", asha, { name: "Asha", relation: "self", ...base })).j.profile.id;
    const r = await call("GET", `/jyotish/profiles/${id}/sections`, asha);
    expect(r.status).toBe(200);
    expect(r.j.sections.shodasha.table).toHaveLength(16);
    expect((await call("GET", `/jyotish/profiles/${id}/sections`, ravi)).status).toBe(404);
  });
});
