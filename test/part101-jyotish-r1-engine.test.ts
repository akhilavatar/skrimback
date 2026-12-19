// -----------------------------------------------------------------------------
// PART 101 — Jyotish Mitra round 1: the calculation engine.
//
// Pure checks (no server): Lahiri ayanamsha against Swiss Ephemeris values,
// the ascendant formula, Rashi/Nakshatra/Pada boundaries, birth-time
// conversion (India's old clocks, wartime, daylight-saving gaps), and sky
// facts any correct engine must reproduce (an eclipse, Mesha Sankranti,
// Mercury retrograde, the Moon's node).
// HTTP checks: sign-in required, bad input rejected, chart shapes for exact,
// approximate and unknown birth times, India place search.
// -----------------------------------------------------------------------------
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { getTestServer, type TestServerHandle } from "./helpers/testServer.js";
import { signAccessToken } from "./helpers/testAuth.js";
import { lahiriAyanamshaDeg } from "../src/services/jyotish/ayanamsha.js";
import { angleDiff, ascendantFromRamc, grahaPositions } from "../src/services/jyotish/astro.js";
import { birthToUtc } from "../src/services/jyotish/birthTime.js";
import { buildChart, placementOf } from "../src/services/jyotish/chartService.js";

const lon = (utc: Date, id: string, node: "mean" | "true" = "mean") => grahaPositions(utc, node).find((g) => g.id === id)!;

describe("Part 101 — Jyotish Mitra round 1 engine (pure)", () => {
  it("Lahiri ayanamsha matches Swiss Ephemeris (mean) within 2 arcseconds, 1800–2200", () => {
    // [Julian day UT, Swiss Ephemeris 2.10 Lahiri with FLG_NONUT]
    const ref: Array<[number, number]> = [
      [2378496.5, 21.064602051653296], // 1800-01-01
      [2415020.5, 22.460530592361348], // 1900-01-01
      [2433282.5, 23.158725143876065], // 1950-01-01
      [2451544.5, 23.857073231355002], // 2000-01-01
      [2460676.5, 24.206343096583794], // 2025-01-01
      [2488069.5, 25.2542682728116], // 2100-01-01
      [2524593.5, 26.652039191529752], // 2200-01-01
    ];
    for (const [jd, deg] of ref) expect(Math.abs(lahiriAyanamshaDeg(jd) - deg) * 3600).toBeLessThan(2);
  });

  it("ascendant formula lands in the right quadrant", () => {
    expect(ascendantFromRamc(0, 0, 23.44)).toBeCloseTo(90, 6);
    expect(ascendantFromRamc(90, 0, 23.44)).toBeCloseTo(180, 6);
    expect(ascendantFromRamc(180, 0, 23.44)).toBeCloseTo(270, 6);
    expect(ascendantFromRamc(270, 0, 23.44)).toBeCloseTo(0, 6);
    // London-style table of houses: sidereal time 0h at 51.5°N → about 26.6° Cancer.
    expect(ascendantFromRamc(0, 51.5, 23.44)).toBeCloseTo(116.57, 1);
  });

  it("Rashi, Nakshatra and Pada boundaries", () => {
    expect(placementOf(0)).toMatchObject({ rashi: 1, nakshatra: 1, pada: 1, nakshatraLord: "ketu" });
    expect(placementOf(13.3334)).toMatchObject({ rashi: 1, nakshatra: 2, pada: 1, nakshatraLord: "venus" });
    expect(placementOf(120)).toMatchObject({ rashi: 5, nakshatra: 10, pada: 1, nakshatraLord: "ketu" });
    expect(placementOf(359.99)).toMatchObject({ rashi: 12, nakshatra: 27, pada: 4, nakshatraLord: "mercury" });
    expect(placementOf(-0.5).rashi).toBe(12);
  });

  it("birth time: IST, wartime, Bombay and Calcutta clocks, clock changes", () => {
    const hyd = { latitude: 17.385, longitude: 78.4867, timeZone: "Asia/Kolkata" };
    expect(birthToUtc({ date: "1990-05-15", time: "10:30", ...hyd })!.utc.toISOString()).toBe("1990-05-15T05:00:00.000Z");
    const war = birthToUtc({ date: "1943-03-01", time: "10:30", ...hyd })!;
    expect(war.utc.toISOString()).toBe("1943-03-01T04:00:00.000Z");
    expect(war.notes).toContain("war_time");
    const bombay = birthToUtc({ date: "1950-01-01", time: "10:30", latitude: 19.08, longitude: 72.88, timeZone: "Asia/Kolkata" })!;
    expect(bombay.utc.toISOString()).toBe("1950-01-01T05:39:00.000Z");
    expect(bombay.notes).toEqual(expect.arrayContaining(["check_old_clock", "bombay_time"]));
    const calcutta = birthToUtc({ date: "1940-01-01", time: "10:30", latitude: 22.57, longitude: 88.36, timeZone: "Asia/Kolkata" })!;
    expect(calcutta.utc.toISOString()).toBe("1940-01-01T04:36:40.000Z");
    expect(birthToUtc({ date: "2024-03-10", time: "02:30", latitude: 40.7, longitude: -74, timeZone: "America/New_York" })!.notes).toContain("clock_skipped");
    const repeated = birthToUtc({ date: "2024-11-03", time: "01:30", latitude: 40.7, longitude: -74, timeZone: "America/New_York" })!;
    expect(repeated.utc.toISOString()).toBe("2024-11-03T05:30:00.000Z");
    expect(repeated.notes).toContain("clock_repeated");
    expect(birthToUtc({ date: "2000-01-01", time: "06:00", latitude: 0, longitude: 0, utcOffsetMinutes: 330 })!.utc.toISOString()).toBe("2000-01-01T00:30:00.000Z");
    expect(birthToUtc({ date: "2023-02-29", time: "10:00", ...hyd })).toBeNull();
    expect(birthToUtc({ date: "2023-01-01", time: "10:00", latitude: 0, longitude: 0, timeZone: "Nowhere/City" })).toBeNull();
  });

  it("sky facts: total solar eclipse of 8 April 2024 — Sun and Moon together, near a node", () => {
    const t = new Date("2024-04-08T18:17:00Z");
    const sun = lon(t, "sun").longitude;
    const moon = lon(t, "moon").longitude;
    expect(Math.abs(angleDiff(sun, moon))).toBeLessThan(0.5);
    const rahu = lon(t, "rahu").longitude;
    const nearNode = Math.min(Math.abs(angleDiff(sun, rahu)), Math.abs(angleDiff(sun, rahu + 180)));
    expect(nearNode).toBeLessThan(18);
  });

  it("sky facts: Mesha Sankranti — sidereal Sun at 0° on 14 April 2025", () => {
    const sun = lon(new Date("2025-04-14T00:00:00Z"), "sun").longitude;
    expect(Math.abs(angleDiff(sun, 0))).toBeLessThan(1);
  });

  it("sky facts: speeds, retrograde Mercury (April 2024), Ketu opposite Rahu", () => {
    const t = new Date("2024-04-10T00:00:00Z");
    const all = grahaPositions(t, "mean");
    const get = (id: string) => all.find((g) => g.id === id)!;
    expect(get("mercury").speed).toBeLessThan(0);
    expect(get("sun").speed).toBeGreaterThan(0.95);
    expect(get("sun").speed).toBeLessThan(1.03);
    expect(get("moon").speed).toBeGreaterThan(11.5);
    expect(get("moon").speed).toBeLessThan(15.5);
    expect(get("rahu").speed).toBeCloseTo(-0.053, 2);
    expect(Math.abs(angleDiff(get("ketu").longitude, get("rahu").longitude + 180))).toBeLessThan(1e-9);
    // True Rahu stays within about 2° of mean Rahu.
    expect(Math.abs(angleDiff(lon(t, "rahu", "true").longitude, get("rahu").longitude))).toBeLessThan(2.2);
  });

  it("chart: houses follow the Lagna, unknown time counts from the Moon", () => {
    const base = { date: "1990-05-15", latitude: 17.385, longitude: 78.4867, timeZone: "Asia/Kolkata", nodeType: "mean" as const };
    const exact = buildChart({ ...base, time: "10:30", timeAccuracy: "exact" });
    expect(exact.ok).toBe(true);
    if (!exact.ok) return;
    expect(exact.chart.grahas).toHaveLength(9);
    expect(exact.chart.houses).toHaveLength(12);
    expect(exact.chart.houses[0].rashi).toBe(exact.chart.lagna!.rashi);
    for (const g of exact.chart.grahas) expect(exact.chart.houses[g.house - 1].grahas).toContain(g.id);
    expect(exact.chart.grahas.find((g) => g.id === "sun")!.combust).toBe(false);

    const unknown = buildChart({ ...base, timeAccuracy: "unknown" });
    expect(unknown.ok && unknown.chart.lagna).toBe(null);
    if (!unknown.ok) return;
    expect(unknown.chart.settings.housesFrom).toBe("moon");
    expect(unknown.chart.houses[0].rashi).toBe(unknown.chart.summary.moonRashi);
  });
});

describe("Part 101 — Jyotish Mitra round 1 routes", () => {
  let server: TestServerHandle;
  const stamp = Date.now().toString(36);
  const user = `part101-asha-${stamp}`;
  const call = async (method: string, path: string, body?: unknown, who: string | null = user) => {
    const headers: Record<string, string> = { "Content-Type": "application/json" };
    if (who) headers.Authorization = `Bearer ${signAccessToken({ subject: who })}`;
    const r = await fetch(`${server.baseUrl}${path}`, { method, headers, body: body ? JSON.stringify(body) : undefined });
    return { status: r.status, j: (await r.json().catch(() => ({}))) as any };
  };
  const birth = { date: "1990-05-15", time: "10:30", latitude: 17.385, longitude: 78.4867, timeZone: "Asia/Kolkata" };

  beforeAll(async () => {
    server = await getTestServer();
  });
  afterAll(async () => {});

  it("needs sign-in", async () => {
    expect((await call("POST", "/jyotish/chart", birth, null)).status).toBe(401);
    expect((await call("GET", "/jyotish/places?q=500001", undefined, null)).status).toBe(401);
  });

  it("rejects bad birth details", async () => {
    expect((await call("POST", "/jyotish/chart", { ...birth, timeZone: undefined })).status).toBe(400);
    expect((await call("POST", "/jyotish/chart", { ...birth, date: "2023-02-29" })).status).toBe(400);
    expect((await call("POST", "/jyotish/chart", { ...birth, date: "1700-01-01" })).status).toBe(400);
    expect((await call("POST", "/jyotish/chart", { ...birth, time: undefined })).status).toBe(400);
    expect((await call("POST", "/jyotish/chart", { ...birth, latitude: 95 })).status).toBe(400);
    expect((await call("POST", "/jyotish/chart", { ...birth, timeZone: "Nowhere/City" })).status).toBe(400);
  });

  it("returns a full chart for an exact time", async () => {
    const r = await call("POST", "/jyotish/chart", birth);
    expect(r.status).toBe(200);
    const c = r.j.chart;
    expect(c.engine).toBe("jyotish-r1");
    expect(c.settings).toMatchObject({ ayanamsha: "lahiri", nodeType: "mean", houseSystem: "whole_sign", housesFrom: "lagna" });
    expect(c.birth.utc).toBe("1990-05-15T05:00:00.000Z");
    expect(c.lagna.rashi).toBeGreaterThanOrEqual(1);
    expect(c.lagna.certain).toBe(true);
    expect(c.grahas.map((g: any) => g.id)).toEqual(["sun", "moon", "mars", "mercury", "jupiter", "venus", "saturn", "rahu", "ketu"]);
    expect(c.summary.moonRashi).toBe(c.grahas[1].rashi);
  });

  it("approximate and unknown birth times, and true Rahu on request", async () => {
    const approx = await call("POST", "/jyotish/chart", { ...birth, timeAccuracy: "approximate", timeWindowMinutes: 120 });
    expect(approx.status).toBe(200);
    expect(approx.j.chart.lagna.rangeRashis.length).toBeGreaterThanOrEqual(1);
    const unknown = await call("POST", "/jyotish/chart", { ...birth, time: undefined, timeAccuracy: "unknown" });
    expect(unknown.status).toBe(200);
    expect(unknown.j.chart.lagna).toBeNull();
    const trueNode = await call("POST", "/jyotish/chart", { ...birth, nodeType: "true" });
    expect(trueNode.j.chart.settings.nodeType).toBe("true");
  });

  it("finds birth places in India by PIN code and by name", async () => {
    const pin = await call("GET", "/jyotish/places?q=500001");
    expect(pin.status).toBe(200);
    expect(pin.j.places[0]).toMatchObject({ pincode: "500001", state: "Telangana", timeZone: "Asia/Kolkata" });
    const name = await call("GET", "/jyotish/places?q=Tirupati");
    expect(name.j.places.some((p: any) => p.name.startsWith("Tirupati"))).toBe(true);
    expect((await call("GET", "/jyotish/places?q=a")).status).toBe(400);
  });

  it("serves the reference names", async () => {
    const r = await call("GET", "/jyotish/reference");
    expect(r.status).toBe(200);
    expect(r.j.rashis).toHaveLength(12);
    expect(r.j.nakshatras).toHaveLength(27);
  });
});
