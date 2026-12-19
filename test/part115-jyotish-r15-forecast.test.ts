// -----------------------------------------------------------------------------
// PART 115 — Jyotish Mitra round 15: 100-year forecast and Lal Kitab.
// -----------------------------------------------------------------------------
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { getTestServer, type TestServerHandle } from "./helpers/testServer.js";
import { signAccessToken } from "./helpers/testAuth.js";
import { pool } from "../src/db/pool.js";
import { buildChart } from "../src/services/jyotish/chartService.js";
import { catalogEntry } from "../src/services/jyotish/textCatalog.js";
import { forecast100 } from "../src/services/jyotish/forecast100.js";
import { lalKitab, PAKKA_GHAR } from "../src/services/jyotish/lalKitab.js";

const base = { date: "1990-05-15", time: "10:30", timeAccuracy: "exact" as const, latitude: 17.385, longitude: 78.4867, timeZone: "Asia/Kolkata", nodeType: "mean" as const };

describe("Part 115 — forecast and Lal Kitab (pure)", () => {
  const r = buildChart(base);
  if (!r.ok) throw new Error("chart failed");

  it("100 rows, one per year, each with a Mahadasha and catalog keys", () => {
    const f = forecast100(r.chart);
    expect(f).toHaveLength(100);
    expect(f[0].age).toBe(0);
    for (let i = 1; i < f.length; i++) expect(f[i].from).toBe(f[i - 1].to);
    for (const y of f.slice(0, 10)) for (const k of y.keys) expect(catalogEntry(k), k).toBeTruthy();
    // Jupiter takes about 12 years round the signs, so its house changes most years.
    expect(new Set(f.slice(0, 12).map((y) => y.jupiterHouse)).size).toBeGreaterThanOrEqual(8);
  });

  it("Lal Kitab marks Pakka Ghar and has keys for every planet", () => {
    const lk = lalKitab(r.chart)!;
    expect(lk.planets).toHaveLength(9);
    for (const p of lk.planets) {
      expect(p.pakkaGhar).toBe(PAKKA_GHAR[p.graha].includes(p.house));
      for (const k of p.keys) expect(catalogEntry(k), k).toBeTruthy();
    }
    const unknown = buildChart({ ...base, timeAccuracy: "unknown", time: undefined });
    expect(unknown.ok && lalKitab(unknown.chart)).toBeNull();
  });
});

describe("Part 115 — routes", () => {
  let server: TestServerHandle;
  const stamp = Date.now().toString(36);
  const asha = `part115-asha-${stamp}`;
  const ravi = `part115-ravi-${stamp}`;
  const call = async (method: string, path: string, who: string, body?: unknown) => {
    const res = await fetch(`${server.baseUrl}${path}`, {
      method,
      headers: { Authorization: `Bearer ${signAccessToken({ subject: who })}`, "Content-Type": "application/json" },
      body: body ? JSON.stringify(body) : undefined,
    });
    return { status: res.status, j: (await res.json().catch(() => ({}))) as any };
  };
  beforeAll(async () => { server = await getTestServer(); });
  afterAll(async () => { await pool.query(`DELETE FROM jyotish_profiles WHERE owner_user_id LIKE 'part115-%'`).catch(() => {}); });

  it("forecast and Lal Kitab are owner-only", async () => {
    const id = (await call("POST", "/jyotish/profiles", asha, { name: "Asha", relation: "self", ...base })).j.profile.id;
    expect((await call("GET", `/jyotish/profiles/${id}/forecast100`, asha)).j.years).toHaveLength(100);
    expect((await call("GET", `/jyotish/profiles/${id}/lal-kitab`, asha)).j.lalKitab.planets).toHaveLength(9);
    expect((await call("GET", `/jyotish/profiles/${id}/forecast100`, ravi)).status).toBe(404);
  });
});
