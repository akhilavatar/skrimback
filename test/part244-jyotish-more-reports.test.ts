// -----------------------------------------------------------------------------
// PART 244 — Jyotish Mitra round 6: more reports (divisional charts, Saturn,
// family, life purpose, next five years, planet returns, yantra/pooja/temple).
// -----------------------------------------------------------------------------
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { getTestServer, type TestServerHandle } from "./helpers/testServer.js";
import { signAccessToken } from "./helpers/testAuth.js";
import { pool } from "../src/db/pool.js";
import { buildChart } from "../src/services/jyotish/chartService.js";
import { catalogEntry } from "../src/services/jyotish/textCatalog.js";
import { moreReports } from "../src/services/jyotish/reportsMore.js";
import { builtInTexts } from "../src/services/jyotish/starterService.js";
// Built-in texts are cached per language and filtered by the catalogue, and test
// files share modules here, so register every Ask catalogue group first.
import "../src/services/jyotish/ask.js";
import "../src/services/jyotish/askRules.js";
import "../src/services/jyotish/askMatch.js";
import "../src/services/jyotish/reportsMore.js";
import "../src/services/jyotish/pairMatch.js";

const base = { date: "1990-05-15", time: "10:30", timeAccuracy: "exact" as const, latitude: 17.385, longitude: 78.4867, timeZone: "Asia/Kolkata", nodeType: "mean" as const };

describe("Part 244 — more reports (pure)", () => {
  const r = buildChart(base);
  if (!r.ok) throw new Error("chart failed");
  const m = moreReports(r.chart, new Date("2027-01-01"));

  it("covers the divisional charts, Saturn, family and purpose", () => {
    expect(m.vargas.length).toBeGreaterThanOrEqual(10);
    for (const v of m.vargas) expect(catalogEntry(v.key), v.key).toBeTruthy();
    expect(m.shani.house).toBeGreaterThanOrEqual(1);
    expect(m.shani.house).toBeLessThanOrEqual(12);
    expect(m.family.rules.map((x) => x.id)).toEqual(["parents", "siblings", "family_disputes", "ancestral_property"]);
    expect(m.purpose.rules.map((x) => x.id)).toEqual(["life_purpose", "strengths", "talents"]);
    expect(m.fiveYears).toHaveLength(5);
  });

  it("planet returns start at sensible ages", () => {
    expect(m.returns.length).toBeGreaterThan(0);
    for (const x of m.returns) expect(x.ageFrom, `${x.planet} ${x.ageFrom}`).toBeGreaterThanOrEqual(x.planet === "jupiter" ? 9 : 22);
    const firstSaturn = m.returns.find((x) => x.planet === "saturn")!;
    expect(firstSaturn.ageFrom).toBeGreaterThanOrEqual(27);
    expect(firstSaturn.ageFrom).toBeLessThanOrEqual(31);
  });

  it("remedies name planets and every key has a text in English", async () => {
    expect(m.remedies.length).toBeGreaterThanOrEqual(1);
    expect(m.remedies.length).toBeLessThanOrEqual(3);
    const en = await builtInTexts("en");
    for (const x of m.remedies) for (const k of [`more.yantra.${x.planet}`, `more.pooja.${x.planet}`, `more.temple.${x.planet}`]) expect(en.get(k), k).toBeTruthy();
    for (const k of m.keys) expect(catalogEntry(k), k).toBeTruthy();
    for (const lang of ["hi", "te", "ta", "kn"]) expect((await builtInTexts(lang)).get("more.shani")?.title, lang).toBeTruthy();
  });
});

describe("Part 244 — route", () => {
  let server: TestServerHandle;
  const stamp = Date.now().toString(36);
  const asha = `part244-asha-${stamp}`;
  const ravi = `part244-ravi-${stamp}`;
  const call = async (method: string, path: string, who: string, body?: unknown) => {
    const res = await fetch(`${server.baseUrl}${path}`, {
      method,
      headers: { Authorization: `Bearer ${signAccessToken({ subject: who })}`, "Content-Type": "application/json" },
      body: body ? JSON.stringify(body) : undefined,
    });
    return { status: res.status, j: (await res.json().catch(() => ({}))) as any };
  };
  beforeAll(async () => { server = await getTestServer(); });
  afterAll(async () => { await pool.query(`DELETE FROM jyotish_profiles WHERE owner_user_id LIKE 'part244-%'`).catch(() => {}); });

  it("owner only", async () => {
    const created = await call("POST", "/jyotish/profiles", asha, { name: "Asha", relation: "self", ...base });
    const id = created.j.profile.id;
    const a = await call("GET", `/jyotish/profiles/${id}/more-reports`, asha);
    expect(a.status).toBe(200);
    expect(a.j.reports.vargas.length).toBeGreaterThanOrEqual(10);
    expect((await call("GET", `/jyotish/profiles/${id}/more-reports`, ravi)).status).toBe(404);
    expect((await call("GET", `/jyotish/profiles/not-a-uuid/more-reports`, asha)).status).toBe(400);
  });
});
