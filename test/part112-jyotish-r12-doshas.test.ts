// -----------------------------------------------------------------------------
// PART 112 — Jyotish Mitra round 12: doshas and remedies.
// -----------------------------------------------------------------------------
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { getTestServer, type TestServerHandle } from "./helpers/testServer.js";
import { signAccessToken } from "./helpers/testAuth.js";
import { pool } from "../src/db/pool.js";
import { buildChart, type BirthChart } from "../src/services/jyotish/chartService.js";
import { catalogEntry } from "../src/services/jyotish/textCatalog.js";
import { DOSHAS, doshaReport, kaalSarp } from "../src/services/jyotish/doshas.js";

const base = { date: "1990-05-15", time: "10:30", timeAccuracy: "exact" as const, latitude: 17.385, longitude: 78.4867, timeZone: "Asia/Kolkata", nodeType: "mean" as const };

/** A copy of a chart with planets moved to given longitudes (signs and houses follow). */
function withLongitudes(c: BirthChart, lons: Partial<Record<string, number>>): BirthChart {
  const lagna = c.lagna?.rashi ?? c.summary.moonRashi;
  return {
    ...c,
    grahas: c.grahas.map((g) => {
      const lon = lons[g.id];
      if (lon === undefined) return g;
      const rashi = Math.floor(lon / 30) + 1;
      return { ...g, longitude: lon, rashi, house: ((rashi - lagna + 12) % 12) + 1 };
    }),
  };
}

describe("Part 112 — doshas (pure)", () => {
  const r = buildChart(base);
  if (!r.ok) throw new Error("chart failed");

  it("Kaal Sarp: all seven planets between Rahu and Ketu", () => {
    const c = withLongitudes(r.chart, { rahu: 10, ketu: 190, sun: 20, moon: 40, mars: 60, mercury: 80, jupiter: 100, venus: 120, saturn: 140 });
    expect(kaalSarp(c).present).toBe(true);
    const half = withLongitudes(c, { saturn: 250 });
    expect(kaalSarp(half)).toMatchObject({ present: false, partial: true });
  });

  it("Guru Chandal and Shrapit follow the planets' signs", () => {
    const c = withLongitudes(r.chart, { rahu: 5, ketu: 185, jupiter: 15, saturn: 25 });
    const rep = doshaReport(c);
    expect(rep.doshas.find((d) => d.id === "guru_chandal")!.present).toBe(true);
    expect(rep.doshas.find((d) => d.id === "shrapit")!.present).toBe(true);
  });

  it("lists every dosha once, present ones first, with remedy keys in the catalog", () => {
    const rep = doshaReport(r.chart, new Date("2025-01-01T00:00:00Z"));
    expect(rep.doshas.map((d) => d.id).sort()).toEqual(DOSHAS.map((d) => d.id).sort());
    const firstAbsent = rep.doshas.findIndex((d) => !d.present);
    if (firstAbsent >= 0) expect(rep.doshas.slice(firstAbsent).every((d) => !d.present)).toBe(true);
    for (const d of rep.doshas) for (const k of d.keys) expect(catalogEntry(k), k).toBeTruthy();
    for (const w of rep.weakPlanets) for (const k of w.keys) expect(catalogEntry(k), k).toBeTruthy();
    expect(rep.notes.some((n) => n.includes("not cures"))).toBe(true);
  });
});

describe("Part 112 — route", () => {
  let server: TestServerHandle;
  const stamp = Date.now().toString(36);
  const asha = `part112-asha-${stamp}`;
  const ravi = `part112-ravi-${stamp}`;
  const call = async (method: string, path: string, who: string, body?: unknown) => {
    const res = await fetch(`${server.baseUrl}${path}`, {
      method,
      headers: { Authorization: `Bearer ${signAccessToken({ subject: who })}`, "Content-Type": "application/json" },
      body: body ? JSON.stringify(body) : undefined,
    });
    return { status: res.status, j: (await res.json().catch(() => ({}))) as any };
  };
  beforeAll(async () => { server = await getTestServer(); });
  afterAll(async () => { await pool.query(`DELETE FROM jyotish_profiles WHERE owner_user_id LIKE 'part112-%'`).catch(() => {}); });

  it("doshas are owner-only", async () => {
    const id = (await call("POST", "/jyotish/profiles", asha, { name: "Asha", relation: "self", ...base })).j.profile.id;
    const d = await call("GET", `/jyotish/profiles/${id}/doshas`, asha);
    expect(d.status).toBe(200);
    expect(d.j.report.doshas).toHaveLength(DOSHAS.length);
    expect((await call("GET", `/jyotish/profiles/${id}/doshas`, ravi)).status).toBe(404);
  });
});
