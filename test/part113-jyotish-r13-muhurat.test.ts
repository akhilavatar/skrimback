// -----------------------------------------------------------------------------
// PART 113 — Jyotish Mitra round 13: Muhurat finder and Prashna.
// -----------------------------------------------------------------------------
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { getTestServer, type TestServerHandle } from "./helpers/testServer.js";
import { signAccessToken } from "./helpers/testAuth.js";
import { pool } from "../src/db/pool.js";
import { norm360, siderealBodyLongitude } from "../src/services/jyotish/astro.js";
import { dailyPanchang } from "../src/services/jyotish/panchang.js";
import { findMuhurat } from "../src/services/jyotish/muhurat.js";
import { prashna } from "../src/services/jyotish/prashna.js";

const delhi = { latitude: 28.61, longitude: 77.21, timeZone: "Asia/Kolkata" };
const tithiAt = (iso: string) => {
  const t = new Date(iso);
  return Math.floor(norm360(siderealBodyLongitude("moon", t) - siderealBodyLongitude("sun", t)) / 12) + 1;
};

describe("Part 113 — Muhurat (pure)", () => {
  it("general windows keep every rule", () => {
    const r = findMuhurat("general", "2025-02-01", 14, delhi);
    expect(r.days.length + r.skipped.length).toBe(14);
    for (const d of r.days) {
      const p = dailyPanchang(d.date, delhi);
      if (!p.ok) throw new Error("panchang");
      expect([1, 3, 4, 5]).toContain(p.panchang.weekday.index);
      const rk = p.panchang.timings!.rahuKalam;
      for (const w of d.windows) {
        expect(Date.parse(w.end) - Date.parse(w.start)).toBeGreaterThanOrEqual(24 * 60_000);
        expect(Date.parse(w.start)).toBeGreaterThanOrEqual(Date.parse(p.panchang.sunrise));
        const overlapsRahu = Date.parse(w.start) < Date.parse(rk.end) && Date.parse(w.end) > Date.parse(rk.start);
        expect(overlapsRahu).toBe(false);
        const mid = new Date((Date.parse(w.start) + Date.parse(w.end)) / 2).toISOString();
        expect([4, 9, 14, 19, 24, 29, 30]).not.toContain(tithiAt(mid));
        expect(["Amrit", "Shubh", "Labh"]).toContain(w.choghadiya);
      }
    }
  });

  it("no wedding dates in Kharmas (late December)", () => {
    const r = findMuhurat("marriage", "2025-12-20", 5, delhi);
    expect(r.days).toHaveLength(0);
    expect(r.skipped.some((s) => s.why.includes("Kharmas"))).toBe(true);
  });

  it("Prashna leans yes, mixed or no with reasons", () => {
    const p = prashna("job", new Date("2025-01-01T06:00:00Z"), { latitude: 28.61, longitude: 77.21 })!;
    expect(["yes", "mixed", "no"]).toContain(p.lean);
    expect(p.reasons.length).toBeGreaterThan(0);
    expect(p.chart.lagna).not.toBeNull();
    expect(prashna("nonsense", new Date(), { latitude: 0, longitude: 0 })).toBeNull();
  });
});

describe("Part 113 — routes", () => {
  let server: TestServerHandle;
  const stamp = Date.now().toString(36);
  const asha = `part113-asha-${stamp}`;
  const ravi = `part113-ravi-${stamp}`;
  const call = async (method: string, path: string, who: string, body?: unknown) => {
    const res = await fetch(`${server.baseUrl}${path}`, {
      method,
      headers: { Authorization: `Bearer ${signAccessToken({ subject: who })}`, "Content-Type": "application/json" },
      body: body ? JSON.stringify(body) : undefined,
    });
    return { status: res.status, j: (await res.json().catch(() => ({}))) as any };
  };
  beforeAll(async () => { server = await getTestServer(); });
  afterAll(async () => { await pool.query(`DELETE FROM jyotish_profiles WHERE owner_user_id LIKE 'part113-%'`).catch(() => {}); });

  it("muhurat with my profile, not someone else's; prashna", async () => {
    const id = (await call("POST", "/jyotish/profiles", asha, {
      name: "Asha", relation: "self", date: "1990-05-15", time: "10:30", timeAccuracy: "exact", latitude: 17.385, longitude: 78.4867, timeZone: "Asia/Kolkata",
    })).j.profile.id;
    const body = { event: "vehicle", from: "2025-02-01", days: 7, latitude: 28.6139, longitude: 77.209, timeZone: "Asia/Kolkata", profileIds: [id] };
    const ok = await call("POST", "/jyotish/muhurat", asha, body);
    expect(ok.status).toBe(200);
    expect(ok.j.muhurat.event).toBe("vehicle");
    expect((await call("POST", "/jyotish/muhurat", ravi, body)).status).toBe(404);
    expect((await call("POST", "/jyotish/muhurat", asha, { ...body, days: 90 })).status).toBe(400);
    const p = await call("POST", "/jyotish/prashna", asha, { topic: "marriage", latitude: 28.6, longitude: 77.2 });
    expect(p.status).toBe(200);
    expect(["yes", "mixed", "no"]).toContain(p.j.prashna.lean);
  });
});
