// -----------------------------------------------------------------------------
// PART 108 — Jyotish Mitra round 8: Dashas, transits, Sade Sati, Varshaphal.
// -----------------------------------------------------------------------------
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { getTestServer, type TestServerHandle } from "./helpers/testServer.js";
import { signAccessToken } from "./helpers/testAuth.js";
import { pool } from "../src/db/pool.js";
import { angleDiff, siderealBodyLongitude } from "../src/services/jyotish/astro.js";
import { buildChart } from "../src/services/jyotish/chartService.js";
import { charDasha, currentVimshottari, DASHA_YEAR_DAYS, pratyantars, vimshottari, yogini } from "../src/services/jyotish/dasha.js";
import { gocharAt, saturnSpells, slowTransits, varshaphal } from "../src/services/jyotish/gochar.js";

const YEAR = DASHA_YEAR_DAYS * 86_400_000;
const birth = new Date("1990-05-15T05:00:00Z");
const years = (p: { start: string; end: string }) => (Date.parse(p.end) - Date.parse(p.start)) / YEAR;
const base = { date: "1990-05-15", time: "10:30", timeAccuracy: "exact" as const, latitude: 17.385, longitude: 78.4867, timeZone: "Asia/Kolkata", nodeType: "mean" as const };

describe("Part 108 — Dashas (pure)", () => {
  it("Vimshottari from the start of Ashwini: Ketu 7 years, then Venus 20, totalling 120", () => {
    const v = vimshottari(0, birth);
    expect(v.balance).toEqual({ lord: "ketu", years: 7 });
    expect(v.mahadashas.map((m) => m.lord)).toEqual(["ketu", "venus", "sun", "moon", "mars", "rahu", "jupiter", "saturn", "mercury"]);
    expect(v.mahadashas.reduce((s, m) => s + years(m), 0)).toBeCloseTo(120, 6);
    const venus = v.mahadashas[1];
    expect(venus.antardashas![0].lord).toBe("venus");
    expect(venus.antardashas!.reduce((s, a) => s + years(a), 0)).toBeCloseTo(20, 6);
  });

  it("half way through Ashwini leaves 3.5 years of Ketu; sub-periods before birth are cut off", () => {
    const v = vimshottari(360 / 54, birth);
    expect(v.balance.years).toBeCloseTo(3.5, 2);
    expect(v.mahadashas[0].start).toBe(birth.toISOString());
    expect(v.mahadashas[0].antardashas![0].start).toBe(birth.toISOString());
  });

  it("current Dasha and Pratyantars", () => {
    const c = currentVimshottari(0, birth, birth.getTime() + 86_400_000);
    expect(c?.mahadasha.lord).toBe("ketu");
    expect(c?.antardasha.lord).toBe("ketu");
    expect(c?.pratyantar.lord).toBe("ketu");
    const pds = pratyantars("ketu", "ketu", birth.getTime());
    expect(pds).toHaveLength(9);
    expect(pds.reduce((s, p) => s + years(p), 0)).toBeCloseTo((7 * 7) / 120, 6);
  });

  it("Yogini: Ashwini starts with Bhramari (4 years)", () => {
    const y = yogini(0, birth);
    expect(y[0].lord).toBe("Bhramari");
    expect(years(y[0])).toBeCloseTo(4, 6);
    expect(y[1].lord).toBe("Bhadrika");
  });

  const r = buildChart(base);
  if (!r.ok) throw new Error("chart failed");
  const chart = r.chart;

  it("Char Dasha starts at the Lagna; second cycle is 12 minus the first", () => {
    const c = charDasha(chart)!;
    expect(c[0].sign).toBe(chart.lagna!.rashi);
    for (const p of c) expect(p.years).toBeGreaterThanOrEqual(0);
    const first = new Map(c.slice(0, 12).map((p) => [p.sign, p.years]));
    for (const p of c.slice(12)) expect(p.years).toBe(12 - first.get(p.sign)!);
    const unknown = buildChart({ ...base, timeAccuracy: "unknown", time: undefined });
    expect(unknown.ok && charDasha(unknown.chart)).toBeNull();
  });
});

describe("Part 108 — transits (pure)", () => {
  const r = buildChart(base);
  if (!r.ok) throw new Error("chart failed");
  const chart = r.chart;

  it("at birth the Moon transits the 1st from the birth Moon", () => {
    const g = gocharAt(chart, new Date(chart.birth.utc), "mean");
    expect(g).toHaveLength(9);
    expect(g.find((x) => x.graha === "moon")?.houseFromMoon).toBe(1);
  });

  it("Sade Sati spells last roughly seven and a half years and run rising, peak, setting", () => {
    const spells = saturnSpells(chart, 100).filter((s) => s.kind === "sade_sati");
    expect(spells.length).toBeGreaterThanOrEqual(3);
    for (const s of spells.slice(0, -1)) {
      const y = (Date.parse(s.end) - Date.parse(s.start)) / (365.25 * 86_400_000);
      if (Date.parse(s.start) > Date.parse(chart.birth.utc) + 86_400_000) expect(y).toBeGreaterThan(6);
      expect(y).toBeLessThan(9);
      expect(s.phases![s.phases!.length - 1].phase).toBe("setting");
    }
  });

  it("slow transits list Jupiter, Saturn, Rahu and Ketu with houses", () => {
    const rows = slowTransits(chart, Date.parse("2025-01-01T00:00:00Z"), 3, "mean");
    for (const g of ["jupiter", "saturn", "rahu", "ketu"]) expect(rows.some((x) => x.graha === g)).toBe(true);
    const rahu = rows.filter((x) => x.graha === "rahu");
    const ketu = rows.filter((x) => x.graha === "ketu");
    expect(((rahu[0].rashi + 5) % 12) + 1).toBe(ketu[0].rashi);
  });

  it("Varshaphal: the Sun is back at its birth longitude, and Muntha moves one sign a year", () => {
    const v = varshaphal(chart, 2025, { latitude: base.latitude, longitude: base.longitude }, "mean")!;
    const natal = chart.grahas.find((g) => g.id === "sun")!.longitude;
    expect(Math.abs(angleDiff(siderealBodyLongitude("sun", new Date(v.returnUtc)), natal))).toBeLessThan(0.001);
    expect(v.age).toBe(35);
    expect(v.muntha.rashi).toBe(((chart.lagna!.rashi - 1 + 35) % 12) + 1);
    expect(v.returnUtc.startsWith("2025-05-")).toBe(true);
    expect(varshaphal(chart, 1980, { latitude: 0, longitude: 0 }, "mean")).toBeNull();
  });
});

describe("Part 108 — routes", () => {
  let server: TestServerHandle;
  const stamp = Date.now().toString(36);
  const asha = `part108-asha-${stamp}`;
  const ravi = `part108-ravi-${stamp}`;
  const call = async (method: string, path: string, who: string, body?: unknown) => {
    const res = await fetch(`${server.baseUrl}${path}`, {
      method,
      headers: { Authorization: `Bearer ${signAccessToken({ subject: who })}`, "Content-Type": "application/json" },
      body: body ? JSON.stringify(body) : undefined,
    });
    return { status: res.status, j: (await res.json().catch(() => ({}))) as any };
  };
  beforeAll(async () => { server = await getTestServer(); });
  afterAll(async () => { await pool.query(`DELETE FROM jyotish_profiles WHERE owner_user_id LIKE 'part108-%'`).catch(() => {}); });

  it("dashas, transits and Varshaphal are owner-only", async () => {
    const created = await call("POST", "/jyotish/profiles", asha, { name: "Asha", relation: "self", ...base });
    const id = created.j.profile.id;
    const d = await call("GET", `/jyotish/profiles/${id}/dashas?at=2025-01-01`, asha);
    expect(d.status).toBe(200);
    expect(d.j.vimshottari.mahadashas).toHaveLength(9);
    expect(d.j.current.pratyantars).toHaveLength(9);
    expect(Array.isArray(d.j.char)).toBe(true);
    const t = await call("GET", `/jyotish/profiles/${id}/transits?at=2025-01-01&years=2`, asha);
    expect(t.status).toBe(200);
    expect(t.j.gochar).toHaveLength(9);
    const v = await call("GET", `/jyotish/profiles/${id}/varshaphal?year=2025`, asha);
    expect(v.status).toBe(200);
    expect((await call("GET", `/jyotish/profiles/${id}/varshaphal?year=1985`, asha)).status).toBe(400);
    expect((await call("GET", `/jyotish/profiles/${id}/dashas`, ravi)).status).toBe(404);
  });
});
