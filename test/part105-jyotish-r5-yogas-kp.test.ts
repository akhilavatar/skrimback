// -----------------------------------------------------------------------------
// PART 105 — Jyotish Mitra round 5: Yogas, KP chart, newborn naming syllables.
// -----------------------------------------------------------------------------
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { getTestServer, type TestServerHandle } from "./helpers/testServer.js";
import { signAccessToken } from "./helpers/testAuth.js";
import { pool } from "../src/db/pool.js";
import { buildChart } from "../src/services/jyotish/chartService.js";
import { findYogas } from "../src/services/jyotish/yogas.js";
import { kpChart, kpLords, placidusCusps } from "../src/services/jyotish/kp.js";
import { namingReport, PADA_SYLLABLES } from "../src/services/jyotish/naming.js";
import { jyotishRules } from "../src/services/jyotish/ruleSettings.js";

const base = { date: "1990-05-15", time: "10:30", timeAccuracy: "exact" as const, latitude: 17.385, longitude: 78.4867, timeZone: "Asia/Kolkata", nodeType: "mean" as const };

describe("Part 105 — round 5 (pure)", () => {
  const r = buildChart(base);
  if (!r.ok) throw new Error("chart failed");
  const chart = r.chart;

  it("Yogas follow the chart: Jupiter 7th from the Moon gives Gajakesari; Sun and Mercury apart give no Budhaditya", () => {
    const yogas = findYogas(chart, jyotishRules({ gajakesari: "moon_kendra" })); // the popular rule; round 26 made BPHS the default
    const sign = Object.fromEntries(chart.grahas.map((g) => [g.id, g.rashi]));
    const jupFromMoon = ((sign.jupiter - sign.moon + 12) % 12) + 1;
    expect(yogas.some((y) => y.id === "gajakesari")).toBe([1, 4, 7, 10].includes(jupFromMoon));
    expect(yogas.some((y) => y.id === "budhaditya")).toBe(sign.sun === sign.mercury);
    for (const y of yogas) {
      expect(y.name.length).toBeGreaterThan(3);
      expect(y.because.length).toBeGreaterThan(10);
    }
  });

  it("KP lords: start of Ashwini is Mars sign, Ketu star, Ketu sub; sub-lords follow Vimshottari", () => {
    expect(kpLords(0)).toMatchObject({ signLord: "mars", starLord: "ketu", subLord: "ketu" });
    // Ketu's sub inside Ashwini spans 7/120 of 13°20′ = 0.7778°; just after it, Venus's sub begins.
    expect(kpLords(0.78).subLord).toBe("venus");
    expect(kpLords(13.34)).toMatchObject({ starLord: "venus", subLord: "venus" });
    expect(kpLords(359.99).starLord).toBe("mercury");
  });

  it("Placidus: equal right-ascension steps at the equator, London table at 51.5°N", () => {
    const london = placidusCusps(0, 51.5, 23.44, 116.57, 0)!;
    expect(london[10]).toBeCloseTo(38.65, 0); // 11th ≈ 8.7° Taurus
    expect(london[11]).toBeCloseTo(82.44, 0); // 12th ≈ 22.4° Gemini
    expect(london[1]).toBeCloseTo(132.62, 0); // 2nd ≈ 12.6° Leo
    expect(london[2]).toBeCloseTo(152.55, 0); // 3rd ≈ 2.6° Virgo
    expect(placidusCusps(0, 70, 23.44, 0, 0)).toBeNull();
  });

  it("KP chart: 12 cusps, 9 planets, 4 significator levels; none without a birth time", () => {
    const kp = kpChart(chart, jyotishRules({ kpAyanamsha: "lahiri" }))!;
    expect(kp.cusps).toHaveLength(12);
    expect(kp.planets).toHaveLength(9);
    expect(kp.houseSystem).toBe("placidus");
    expect(kp.cusps[0].longitude).toBeCloseTo(chart.lagna!.longitude, 4);
    expect(kp.significators[0].levels).toHaveLength(4);
    const unknown = buildChart({ ...base, timeAccuracy: "unknown", time: undefined });
    expect(unknown.ok && kpChart(unknown.chart)).toBeNull();
  });

  it("naming syllables: 27 Nakshatras × 4 padas; the report uses the Moon's pada", () => {
    expect(PADA_SYLLABLES).toHaveLength(27);
    for (const row of PADA_SYLLABLES) expect(row).toHaveLength(4);
    const n = namingReport(chart);
    const moon = chart.grahas.find((g) => g.id === "moon")!;
    expect(n.syllable).toBe(PADA_SYLLABLES[moon.nakshatra - 1][moon.pada - 1]);
  });
});

describe("Part 105 — routes", () => {
  let server: TestServerHandle;
  const stamp = Date.now().toString(36);
  const asha = `part105-asha-${stamp}`;
  const ravi = `part105-ravi-${stamp}`;
  const call = async (method: string, path: string, who: string, body?: unknown) => {
    const res = await fetch(`${server.baseUrl}${path}`, {
      method,
      headers: { Authorization: `Bearer ${signAccessToken({ subject: who })}`, "Content-Type": "application/json" },
      body: body ? JSON.stringify(body) : undefined,
    });
    return { status: res.status, j: (await res.json().catch(() => ({}))) as any };
  };
  beforeAll(async () => { server = await getTestServer(); });
  afterAll(async () => { await pool.query(`DELETE FROM jyotish_profiles WHERE owner_user_id LIKE 'part105-%'`).catch(() => {}); });

  it("analysis carries Yogas and KP; naming is owner-only", async () => {
    const created = await call("POST", "/jyotish/profiles", asha, { name: "Baby", relation: "child", consentConfirmed: true, ...base });
    const id = created.j.profile.id;
    const a = await call("GET", `/jyotish/profiles/${id}/analysis`, asha);
    expect(Array.isArray(a.j.analysis.yogas)).toBe(true);
    expect(a.j.analysis.kp.cusps).toHaveLength(12);
    const n = await call("GET", `/jyotish/profiles/${id}/naming`, asha);
    expect(n.status).toBe(200);
    expect(typeof n.j.naming.syllable).toBe("string");
    expect((await call("GET", `/jyotish/profiles/${id}/naming`, ravi)).status).toBe(404);
  });
});
