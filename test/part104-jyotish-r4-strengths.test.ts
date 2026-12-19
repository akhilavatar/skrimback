// -----------------------------------------------------------------------------
// PART 104 — Jyotish Mitra round 4: divisional charts, dignities, houses,
// Ashtakavarga and Shadbala.
// -----------------------------------------------------------------------------
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { getTestServer, type TestServerHandle } from "./helpers/testServer.js";
import { signAccessToken } from "./helpers/testAuth.js";
import { pool } from "../src/db/pool.js";
import { vargaSign } from "../src/services/jyotish/vargas.js";
import { ashtakavarga, BINDU_TABLE } from "../src/services/jyotish/ashtakavarga.js";
import { dignityOf } from "../src/services/jyotish/dignity.js";
import { buildChart } from "../src/services/jyotish/chartService.js";
import { analyseChart } from "../src/services/jyotish/analysis.js";
import { sunDay } from "../src/services/jyotish/astro.js";

const base = { date: "1990-05-15", time: "10:30", timeAccuracy: "exact" as const, latitude: 17.385, longitude: 78.4867, timeZone: "Asia/Kolkata", nodeType: "mean" as const };

describe("Part 104 — Jyotish Mitra round 4 (pure)", () => {
  it("divisional chart rules", () => {
    // Navamsa: 0° Mesha → Mesha; first navamsa of Vrishabha (fixed) → Makara; of Mithuna (dual) → Tula.
    expect(vargaSign("D9", 0)).toBe(1);
    expect(vargaSign("D9", 30.5)).toBe(10);
    expect(vargaSign("D9", 60.5)).toBe(7);
    // Hora: odd sign first half → Simha, even sign first half → Karka.
    expect(vargaSign("D2", 5)).toBe(5);
    expect(vargaSign("D2", 35)).toBe(4);
    // Drekkana: 25° Mesha → 9th from Mesha = Dhanu.
    expect(vargaSign("D3", 25)).toBe(9);
    // Dasamsa: 1° Vrishabha (even) starts from the 9th = Makara.
    expect(vargaSign("D10", 31)).toBe(10);
    // Trimsamsa: 3° Mesha → Mesha (Mars); 3° Vrishabha → Vrishabha (Venus).
    expect(vargaSign("D30", 3)).toBe(1);
    expect(vargaSign("D30", 33)).toBe(2);
    // D60: 29.9° Mesha → 60th part → 12th sign from Mesha... counting from Mesha itself = Meena.
    expect(vargaSign("D60", 29.9)).toBe(12);
    // D1 is the sign itself.
    expect(vargaSign("D1", 359)).toBe(12);
  });

  it("Ashtakavarga totals are the classical 48, 49, 39, 54, 56, 52, 39 and 337", () => {
    const totals = Object.fromEntries(Object.entries(BINDU_TABLE).map(([p, row]) => [p, Object.values(row).reduce((n, a) => n + a.length, 0)]));
    expect(totals).toEqual({ sun: 48, moon: 49, mars: 39, mercury: 54, jupiter: 56, venus: 52, saturn: 39 });
    const av = ashtakavarga({ sun: 2, moon: 9, mars: 11, mercury: 1, jupiter: 3, venus: 12, saturn: 10, lagna: 4 });
    expect(av.sarva.reduce((a, b) => a + b, 0)).toBe(337);
    expect(av.bhinna.sun.reduce((a, b) => a + b, 0)).toBe(48);
  });

  it("dignities", () => {
    const signs = { sun: 1, moon: 2, mars: 10, mercury: 6, jupiter: 4, venus: 12, saturn: 7 };
    expect(dignityOf("sun", 1, 10, signs)).toBe("exalted");
    expect(dignityOf("saturn", 1, 10, { ...signs, saturn: 1 })).toBe("debilitated");
    expect(dignityOf("sun", 5, 10, { ...signs, sun: 5 })).toBe("moolatrikona");
    expect(dignityOf("sun", 5, 25, { ...signs, sun: 5 })).toBe("own");
  });

  it("sunrise in Hyderabad on 15 May 1990 is around 05:45 IST", () => {
    const d = sunDay(new Date("1990-05-15T05:00:00Z"), 17.385, 78.4867);
    expect(d.isDay).toBe(true);
    const ist = (d.sunrise!.getTime() / 3_600_000 + 5.5) % 24;
    expect(ist).toBeGreaterThan(5.5);
    expect(ist).toBeLessThan(6.1);
  });

  it("analysis: 16 vargas, 12 houses, Shadbala inside sensible bounds", () => {
    const r = buildChart(base);
    if (!r.ok) throw new Error("chart failed");
    const a = analyseChart(r.chart);
    expect(a.vargas).toHaveLength(16);
    expect(a.vargas.find((v) => v.varga === "D1")!.lagnaSign).toBe(r.chart.lagna!.rashi);
    expect(a.bhavas).toHaveLength(12);
    expect(a.bhavas.reduce((n, b) => n + b.sarvaPoints, 0)).toBe(337);
    expect(a.shadbala!.rows).toHaveLength(7);
    for (const row of a.shadbala!.rows) {
      expect(row.sthana.uchcha).toBeGreaterThanOrEqual(0);
      expect(row.sthana.uchcha).toBeLessThanOrEqual(60);
      expect(row.dig).toBeGreaterThanOrEqual(0);
      expect(row.dig).toBeLessThanOrEqual(60);
      expect(row.cheshta).toBeGreaterThanOrEqual(0);
      expect(row.cheshta).toBeLessThanOrEqual(60);
      expect(row.rupas).toBeGreaterThan(2);
      expect(row.rupas).toBeLessThan(15);
    }
    // Only one planet is the weekday lord (vara), only one the hora lord.
    expect(a.shadbala!.rows.filter((x) => x.kala.vara === 45)).toHaveLength(1);
    expect(a.shadbala!.rows.filter((x) => x.kala.hora === 60)).toHaveLength(1);
    // 15 May 1990 was a Tuesday: Mars is the weekday lord.
    expect(a.shadbala!.rows.find((x) => x.planet === "mars")!.kala.vara).toBe(45);
  });

  it("unknown birth time: no Shadbala, houses from the Moon", () => {
    const r = buildChart({ ...base, timeAccuracy: "unknown", time: undefined });
    if (!r.ok) throw new Error("chart failed");
    const a = analyseChart(r.chart);
    expect(a.shadbala).toBeNull();
    expect(a.basis).toBe("moon");
    expect(a.vargas[0].lagnaSign).toBeNull();
  });
});

describe("Part 104 — analysis route", () => {
  let server: TestServerHandle;
  const stamp = Date.now().toString(36);
  const asha = `part104-asha-${stamp}`;
  const ravi = `part104-ravi-${stamp}`;
  const call = async (method: string, path: string, who: string, body?: unknown) => {
    const r = await fetch(`${server.baseUrl}${path}`, {
      method,
      headers: { Authorization: `Bearer ${signAccessToken({ subject: who })}`, "Content-Type": "application/json" },
      body: body ? JSON.stringify(body) : undefined,
    });
    return { status: r.status, j: (await r.json().catch(() => ({}))) as any };
  };
  beforeAll(async () => { server = await getTestServer(); });
  afterAll(async () => { await pool.query(`DELETE FROM jyotish_profiles WHERE owner_user_id LIKE 'part104-%'`).catch(() => {}); });

  it("owner gets the analysis; another account gets 404", async () => {
    const created = await call("POST", "/jyotish/profiles", asha, { name: "Asha", relation: "self", ...base, placeLabel: "Hyderabad" });
    expect(created.status).toBe(201);
    const id = created.j.profile.id;
    const a = await call("GET", `/jyotish/profiles/${id}/analysis`, asha);
    expect(a.status).toBe(200);
    expect(a.j.analysis.vargas).toHaveLength(16);
    expect(a.j.analysis.shadbala.rows).toHaveLength(7);
    expect((await call("GET", `/jyotish/profiles/${id}/analysis`, ravi)).status).toBe(404);
  });
});
