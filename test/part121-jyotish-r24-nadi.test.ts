// -----------------------------------------------------------------------------
// PART 121 — Jyotish Mitra round 24: the Nadi-style reading.
// -----------------------------------------------------------------------------
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { getTestServer, type TestServerHandle } from "./helpers/testServer.js";
import { signAccessToken } from "./helpers/testAuth.js";
import { pool } from "../src/db/pool.js";
import { buildChart } from "../src/services/jyotish/chartService.js";
import { catalogEntry } from "../src/services/jyotish/textCatalog.js";
import { linkBetween, nadiReading } from "../src/services/jyotish/nadi.js";

const base = { date: "1990-05-15", time: "10:30", timeAccuracy: "exact" as const, latitude: 17.385, longitude: 78.4867, timeZone: "Asia/Kolkata", nodeType: "mean" as const };

describe("Part 121 — Nadi-style (pure)", () => {
  it("links by sign", () => {
    expect(linkBetween(1, 1)).toBe("together");
    expect(linkBetween(1, 5)).toBe("trine");
    expect(linkBetween(1, 9)).toBe("trine");
    expect(linkBetween(1, 7)).toBe("opposite");
    expect(linkBetween(1, 2)).toBe("front");
    expect(linkBetween(1, 12)).toBe("behind");
    expect(linkBetween(1, 4)).toBeNull();
  });

  it("each combination has a text key and Rahu-Ketu is left out", () => {
    const r = buildChart(base);
    if (!r.ok) throw new Error("chart failed");
    const n = nadiReading(r.chart, new Date("2026-12-20T00:00:00Z"));
    for (const k of n.keys) expect(catalogEntry(k), k).toBeTruthy();
    expect(n.combinations.find((c) => c.a === "rahu" && c.b === "ketu")).toBeUndefined();
    expect(n.year.jupiterSign).toBeGreaterThanOrEqual(1);
    expect(n.karakas).toHaveLength(9);
  });
});

describe("Part 121 — route", () => {
  let server: TestServerHandle;
  const stamp = Date.now().toString(36);
  const asha = `part121-asha-${stamp}`;
  const ravi = `part121-ravi-${stamp}`;
  const call = async (method: string, path: string, who: string, body?: unknown) => {
    const res = await fetch(`${server.baseUrl}${path}`, {
      method,
      headers: { Authorization: `Bearer ${signAccessToken({ subject: who })}`, "Content-Type": "application/json" },
      body: body ? JSON.stringify(body) : undefined,
    });
    return { status: res.status, j: (await res.json().catch(() => ({}))) as any };
  };
  beforeAll(async () => { server = await getTestServer(); });
  afterAll(async () => { await pool.query(`DELETE FROM jyotish_profiles WHERE owner_user_id LIKE 'part121-%'`).catch(() => {}); });

  it("only the owner", async () => {
    const id = (await call("POST", "/jyotish/profiles", asha, { name: "Asha", relation: "self", ...base })).j.profile.id;
    expect((await call("GET", `/jyotish/profiles/${id}/nadi`, asha)).j.nadi.karakas).toHaveLength(9);
    expect((await call("GET", `/jyotish/profiles/${id}/nadi`, ravi)).status).toBe(404);
  });
});
