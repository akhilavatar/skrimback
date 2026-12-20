// -----------------------------------------------------------------------------
// PART 124 — Jyotish Mitra round 27: extras from the books.
// -----------------------------------------------------------------------------
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { getTestServer, type TestServerHandle } from "./helpers/testServer.js";
import { signAccessToken } from "./helpers/testAuth.js";
import { pool } from "../src/db/pool.js";
import { buildChart } from "../src/services/jyotish/chartService.js";
import { analyseChart } from "../src/services/jyotish/analysis.js";
import {
  ashtottari,
  bookExtras,
  ekadhipatyaShodhana,
  HORARY_STARTS,
  kpHorary,
  nabhasaYogas,
  rulingPlanets,
  specialLagnas,
  subSubLord,
  trikonaShodhana,
} from "../src/services/jyotish/bookExtras.js";
import { kpLords } from "../src/services/jyotish/kp.js";
import { jyotishRules } from "../src/services/jyotish/ruleSettings.js";

const base = { date: "1990-05-15", time: "10:30", timeAccuracy: "exact" as const, latitude: 17.385, longitude: 78.4867, timeZone: "Asia/Kolkata", nodeType: "mean" as const };
const chartOf = () => {
  const r = buildChart(base);
  if (!r.ok) throw new Error("chart failed");
  return r.chart;
};

describe("Part 124 — book extras (pure)", () => {
  it("Trikona Shodhana: a zero leaves the group, equal values go to zero, else the smallest comes off", () => {
    //            Me Vr Mi Ka Si Kn Tu Vs Dh Mk Ku Mn
    const row = [4, 3, 5, 2, 0, 3, 4, 3, 5, 6, 2, 1];
    const t = trikonaShodhana(row);
    expect([t[0], t[4], t[8]]).toEqual([4, 0, 5]); // Simha is 0: group left alone
    expect([t[1], t[5], t[9]]).toEqual([0, 0, 3]); // 3, 3, 6 → minus 3
    expect([t[2], t[6], t[10]]).toEqual([3, 2, 0]); // 5, 4, 2 → minus 2
    expect(trikonaShodhana([2, 0, 0, 0, 2, 0, 0, 0, 2, 0, 0, 0]).slice(0, 1)).toEqual([0]); // all equal → 0
  });

  it("Ekadhipatya Shodhana follows the occupied and empty sign rules", () => {
    const row = [4, 3, 0, 0, 0, 0, 3, 2, 0, 0, 0, 0];
    const none = Array(12).fill(false);
    // Both empty: Mesha 4 / Vrischika 2 go to the smaller (2); Vrishabha 3 / Tula 3 are equal and go to 0.
    expect(ekadhipatyaShodhana(row, none).slice(0, 8)).toEqual([2, 0, 0, 0, 0, 0, 0, 2]);
    const occMesha = [...none];
    occMesha[0] = true;
    expect(ekadhipatyaShodhana(row, occMesha)[7]).toBe(0); // occupied has more: the empty one goes to 0
    const occVrishabha = [...none];
    occVrishabha[1] = true;
    expect(ekadhipatyaShodhana(row, occVrishabha)[6]).toBe(0); // equal: the empty one goes to 0
  });

  it("Shodhya Pinda is Rasi plus Graha Pinda for every planet", () => {
    const c = chartOf();
    const x = bookExtras(c, analyseChart(c).ashtakavarga);
    expect(x.shodhana.rows).toHaveLength(7);
    for (const r of x.shodhana.rows) expect(r.shodhyaPinda).toBe(r.rasiPinda + r.grahaPinda);
    expect(x.argala.houses).toHaveLength(12);
    expect(x.kp).not.toBeNull();
    expect(x.kp!.subSub).toHaveLength(21);
  });

  it("Sankhya Yoga matches the number of signs the seven planets use", () => {
    const c = chartOf();
    const n = new Set(c.grahas.filter((g) => g.id !== "rahu" && g.id !== "ketu").map((g) => g.rashi)).size;
    const s = nabhasaYogas(c).find((y) => y.group === "sankhya")!;
    expect(s.id).toBe(`sankhya_${n}`);
  });

  it("special Lagnas run at their speeds from the Sun at sunrise", () => {
    const sl = specialLagnas(chartOf())!;
    const gap = (a: number, b: number) => (((a - b) % 360) + 360) % 360;
    const apart = (a: number, b: number) => Math.min(gap(a, b), gap(b, a));
    // Hora runs twice as fast as Bhava: the gap between them is what Bhava has moved since sunrise.
    expect(apart(gap(sl.hora.longitude, sl.bhava.longitude), ((sl.minutesFromSunrise / 120) * 30) % 360)).toBeLessThan(1);
  });

  it("Ashtottari: 8 lords, 108 years; the Moon at the start of Ardra gives the Sun's full 6 years", () => {
    const a = ashtottari(66.6667 + 1e-6, new Date("2000-01-01T00:00:00Z"));
    expect(a.balance.lord).toBe("sun");
    expect(a.balance.years).toBeCloseTo(6, 1);
    expect(a.mahadashas.map((m) => m.lord)).toEqual(["sun", "moon", "mars", "mercury", "saturn", "jupiter", "rahu", "venus"]);
    expect(a.mahadashas.reduce((s, m) => s + m.years, 0)).toBe(108);
  });

  it("KP: 249 horary divisions; sub-sub lord at 0° is Ketu and agrees with the sub at its start", () => {
    expect(HORARY_STARTS).toHaveLength(249);
    expect(HORARY_STARTS[0]).toBe(0);
    expect(subSubLord(0)).toBe("ketu");
    expect(subSubLord(0.78)).toBe(kpLords(0.78).subLord); // the first sub-sub of a sub is the sub-lord itself
  });

  it("KP horary puts the Lagna inside the chosen division; ruling planets come 5 or 6", () => {
    const at = new Date("2026-12-20T06:00:00Z");
    const h = kpHorary(100, at, 17.39, 78.49, "mean", jyotishRules({ kpAyanamsha: "krishnamurti" }))!;
    expect(h.cusps).toHaveLength(12);
    expect(h.cusps[0].longitude).toBeGreaterThanOrEqual(HORARY_STARTS[99]);
    expect(h.cusps[0].longitude).toBeLessThan(HORARY_STARTS[100]);
    expect(kpHorary(0, at, 17.39, 78.49, "mean")).toBeNull();
    expect(kpHorary(250, at, 17.39, 78.49, "mean")).toBeNull();
    expect(rulingPlanets(at, 17.39, 78.49).list).toHaveLength(5);
    expect(rulingPlanets(at, 17.39, 78.49, true).list).toHaveLength(6);
  });
});

describe("Part 124 — routes", () => {
  let server: TestServerHandle;
  const asha = signAccessToken({ subject: "part124-asha" });
  const ravi = signAccessToken({ subject: "part124-ravi" });
  const call = async (method: string, path: string, token: string, body?: unknown) => {
    const res = await fetch(`${server.baseUrl}${path}`, {
      method,
      headers: { Authorization: `Bearer ${token}`, "Content-Type": "application/json" },
      body: body ? JSON.stringify(body) : undefined,
    });
    return { status: res.status, j: (await res.json().catch(() => ({}))) as any };
  };
  beforeAll(async () => { server = await getTestServer(); });
  afterAll(async () => { await pool.query(`DELETE FROM jyotish_profiles WHERE owner_user_id LIKE 'part124-%'`).catch(() => {}); });

  it("book extras and the KP time check are for the owner only; horary checks its number", async () => {
    const id = (await call("POST", "/jyotish/profiles", asha, { name: "Asha", relation: "self", ...base })).j.profile.id;
    const r = await call("GET", `/jyotish/profiles/${id}/book-extras`, asha);
    expect(r.status).toBe(200);
    expect(r.j.extras.ashtottari.mahadashas).toHaveLength(8);
    expect((await call("GET", `/jyotish/profiles/${id}/book-extras`, ravi)).status).toBe(404);
    const t = await call("GET", `/jyotish/profiles/${id}/kp-time-check?lat=17.39&lon=78.49`, asha);
    expect(t.status).toBe(200);
    expect(typeof t.j.check.subLordFound).toBe("boolean");
    expect((await call("GET", "/jyotish/kp/horary?number=300&lat=17.39&lon=78.49", asha)).status).toBe(400);
    const h = await call("GET", "/jyotish/kp/horary?number=12&lat=17.39&lon=78.49", asha);
    expect(h.status).toBe(200);
    expect(h.j.horary.significators).toHaveLength(12);
  });
});
