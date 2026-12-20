// -----------------------------------------------------------------------------
// PART 119 — Jyotish Mitra round 21: lucky things and times, job or business,
// Rudraksha, Ishta Devata, marriage Nakshatras, house facing, place near me,
// and the new Panchang parts (Varjyam, Amrit Kalam, Vijaya, Godhuli,
// Samvatsara, Ritu, Disha Shool, Sankalpam).
// -----------------------------------------------------------------------------
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { getTestServer, type TestServerHandle } from "./helpers/testServer.js";
import { signAccessToken } from "./helpers/testAuth.js";
import { pool } from "../src/db/pool.js";
import { buildChart } from "../src/services/jyotish/chartService.js";
import { catalogEntry } from "../src/services/jyotish/textCatalog.js";
import {
  atmakaraka,
  houseFacing,
  ishtaDevata,
  jobOrBusiness,
  luckyThings,
  luckyTimes,
  marriageNakshatras,
  nakshatraSignPairs,
  rudraksha,
} from "../src/services/jyotish/extras.js";
import { AMRIT_GHATI, dailyPanchang, samvatsara, VARJYAM_GHATI } from "../src/services/jyotish/panchang.js";
import { LIFE_AREAS } from "../src/services/jyotish/lifeAreas.js";

const base = { date: "1990-05-15", time: "10:30", timeAccuracy: "exact" as const, latitude: 17.385, longitude: 78.4867, timeZone: "Asia/Kolkata", nodeType: "mean" as const };
const hyd = { latitude: 17.39, longitude: 78.49, timeZone: "Asia/Kolkata" };

const chartOf = () => {
  const r = buildChart(base);
  if (!r.ok) throw new Error("chart failed");
  return r.chart;
};

describe("Part 119 — round 21 (pure)", () => {
  it("lucky planets are the Lagna, 9th and 5th lords, without repeats", () => {
    const c = chartOf();
    const l = luckyThings(c);
    expect(l.planets.length).toBeGreaterThan(0);
    expect(l.planets.length).toBeLessThanOrEqual(3);
    expect(new Set(l.planets.map((p) => p.planet)).size).toBe(l.planets.length);
    expect(l.planets[0].why).toBe("lagna_lord");
    for (const k of l.keys) expect(catalogEntry(k), k).toBeTruthy();
  });

  it("lucky times are that day's Horas of the lucky planets", () => {
    const c = chartOf();
    const day = dailyPanchang("2026-12-21", hyd);
    if (!day.ok) throw new Error("panchang failed");
    const lords = new Set(luckyThings(c).planets.map((p) => p.planet));
    const t = luckyTimes(c, day.panchang);
    expect(t.length).toBeGreaterThan(0);
    for (const h of t) expect(lords.has(h.lord)).toBe(true);
  });

  it("job or business gives a lean with reasons on both sides counted", () => {
    const k = jobOrBusiness(chartOf());
    expect(["job", "business", "both"]).toContain(k.lean);
    expect(k.job).toBeGreaterThanOrEqual(k.reasons.filter((r) => r.side === "job").length);
    expect(k.business).toBeGreaterThanOrEqual(k.reasons.filter((r) => r.side === "business").length);
    expect(catalogEntry(k.key)).toBeTruthy();
  });

  it("Rudraksha and Ishta Devata", () => {
    const c = chartOf();
    const r = rudraksha(c);
    expect(r[0].why).toBe("lagna_lord");
    for (const x of r) expect(catalogEntry(x.key), x.key).toBeTruthy();
    const ak = atmakaraka(c);
    const deg = c.grahas.find((g) => g.id === ak)!.degreeInRashi;
    for (const g of c.grahas) if (g.id !== "rahu" && g.id !== "ketu") expect(g.degreeInRashi).toBeLessThanOrEqual(deg);
    const i = ishtaDevata(c);
    expect(i.sign).toBe(((i.karakamsa + 10) % 12) + 1);
    expect(i.deities.length).toBeGreaterThan(0);
  });

  it("36 Nakshatra-sign pairs, and the marriage list is best first", () => {
    const pairs = nakshatraSignPairs();
    expect(pairs).toHaveLength(36);
    const list = marriageNakshatras({ nakshatra: 4, rashi: 2, moonDegree: 15 }, "groom");
    expect(list).toHaveLength(36);
    for (const m of list) if (m.suitable) expect(m.total).toBeGreaterThanOrEqual(18);
    const firstUnsuitable = list.findIndex((m) => !m.suitable);
    if (firstUnsuitable > 0) expect(list.slice(firstUnsuitable).every((m) => !m.suitable)).toBe(true);
  });

  it("house facing", () => {
    expect(houseFacing("NE", null).rating).toBe("best");
    expect(houseFacing("SW", null).rating).toBe("avoid");
    expect(houseFacing("E", 1).suitsYou).toBe(true); // Mesha is a fire sign: east
    expect(houseFacing("W", 4).suitsYou).toBe(false); // Karka is water: north
  });

  it("business and love are life areas now", () => {
    expect(LIFE_AREAS.map((a) => a.id)).toEqual(expect.arrayContaining(["business", "love"]));
  });

  it("Panchang extras", () => {
    expect(VARJYAM_GHATI).toHaveLength(27);
    expect(AMRIT_GHATI).toHaveLength(27);
    expect(samvatsara(1946)).toEqual({ south: "Krodhi", north: "Pingala" });
    expect(samvatsara(1947).south).toBe("Vishvavasu");
    const day = dailyPanchang("2026-12-21", hyd);
    if (!day.ok) throw new Error("panchang failed");
    const x = day.panchang.extras!;
    expect(x.dishaShool).toBe("E"); // a Monday
    expect(x.vijaya).toBeTruthy();
    expect(x.ritu).toBeTruthy();
    expect(x.sankalpam.tithi).toBe(day.panchang.tithi[0].name);
    for (const w of [...x.varjyam, ...x.amritKalam]) {
      const len = Date.parse(w.end) - Date.parse(w.start);
      expect(len).toBeGreaterThan(60 * 60_000); // 4 ghatis of a Nakshatra: about 1.5 hours
      expect(len).toBeLessThan(2 * 60 * 60_000);
    }
  });
});

describe("Part 119 — routes", () => {
  let server: TestServerHandle;
  const stamp = Date.now().toString(36);
  const asha = `part119-asha-${stamp}`;
  const ravi = `part119-ravi-${stamp}`;
  const call = async (method: string, path: string, who: string, body?: unknown) => {
    const res = await fetch(`${server.baseUrl}${path}`, {
      method,
      headers: { Authorization: `Bearer ${signAccessToken({ subject: who })}`, "Content-Type": "application/json" },
      body: body ? JSON.stringify(body) : undefined,
    });
    return { status: res.status, j: (await res.json().catch(() => ({}))) as any };
  };
  beforeAll(async () => { server = await getTestServer(); });
  afterAll(async () => { await pool.query(`DELETE FROM jyotish_profiles WHERE owner_user_id LIKE 'part119-%'`).catch(() => {}); });

  it("extras for a profile, only its owner", async () => {
    const id = (await call("POST", "/jyotish/profiles", asha, { name: "Asha", relation: "self", ...base })).j.profile.id;
    const r = await call("GET", `/jyotish/profiles/${id}/extras?date=2026-12-21&lat=17.39&lon=78.49&tz=Asia/Kolkata`, asha);
    expect(r.status).toBe(200);
    expect(r.j.lucky.planets.length).toBeGreaterThan(0);
    expect(r.j.luckyTimes.length).toBeGreaterThan(0);
    expect(r.j.marriageNakshatras.asGroom).toHaveLength(36);
    expect((await call("GET", `/jyotish/profiles/${id}/extras`, asha)).j.luckyTimes).toBeNull();
    expect((await call("GET", `/jyotish/profiles/${id}/extras?date=2026-12-21`, asha)).status).toBe(400);
    expect((await call("GET", `/jyotish/profiles/${id}/extras`, ravi)).status).toBe(404);
  });

  it("Nakshatra table, house facing and place near me", async () => {
    expect((await call("GET", "/jyotish/match/nakshatra-table?nakshatra=4&rashi=2&side=bride", asha)).j.rows).toHaveLength(36);
    expect((await call("GET", "/jyotish/match/nakshatra-table?nakshatra=4&rashi=5", asha)).status).toBe(400);
    expect((await call("GET", "/jyotish/vastu/facing?dir=NE", asha)).j.facing.rating).toBe("best");
    expect((await call("GET", "/jyotish/vastu/facing?dir=UP", asha)).status).toBe(400);
    const near = await call("GET", "/jyotish/places/near?lat=17.385&lon=78.4867", asha);
    expect(near.status).toBe(200);
    expect(near.j.inIndia).toBe(true);
    const abroad = await call("GET", "/jyotish/places/near?lat=51.5&lon=-0.12", asha);
    expect(abroad.j.inIndia).toBe(false);
    expect(abroad.j.place).toBeNull();
  });
});
