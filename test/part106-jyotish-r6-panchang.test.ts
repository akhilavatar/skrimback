// -----------------------------------------------------------------------------
// PART 106 — Jyotish Mitra round 6: Panchang.
// -----------------------------------------------------------------------------
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { getTestServer, type TestServerHandle } from "./helpers/testServer.js";
import { signAccessToken } from "./helpers/testAuth.js";
import { pool } from "../src/db/pool.js";
import { angleDiff, norm360, siderealBodyLongitude } from "../src/services/jyotish/astro.js";
import { choghadiyaOrder, CHOGHADIYA, dailyPanchang, karanaName, monthlyPanchang, personalDay, tithiName } from "../src/services/jyotish/panchang.js";

const delhi = { latitude: 28.61, longitude: 77.21, timeZone: "Asia/Kolkata" };
const elong = (iso: string) => {
  const t = new Date(iso);
  return norm360(siderealBodyLongitude("moon", t) - siderealBodyLongitude("sun", t));
};

describe("Part 106 — Panchang (pure)", () => {
  const r = dailyPanchang("2025-01-01", delhi);
  if (!r.ok) throw new Error("panchang failed");
  const p = r.panchang;

  it("sunrise in Delhi on 1 Jan is a little after 7 AM IST", () => {
    const t = new Date(p.sunrise).getTime();
    expect(t).toBeGreaterThan(Date.UTC(2025, 0, 1, 1, 30));
    expect(t).toBeLessThan(Date.UTC(2025, 0, 1, 2, 0));
    expect(p.weekday.english).toBe("Wednesday");
  });

  it("each Tithi ends where the Moon–Sun angle reaches the next 12° mark", () => {
    expect(p.tithi.length).toBeGreaterThanOrEqual(1);
    for (const t of p.tithi) {
      expect(t.end).not.toBeNull();
      expect(Math.abs(angleDiff(elong(t.end!), (t.number % 30) * 12))).toBeLessThan(0.02);
      expect(new Date(t.end!).getTime()).toBeGreaterThan(new Date(p.sunrise).getTime());
    }
  });

  it("names: Purnima, Amavasya and the fixed Karanas", () => {
    expect(tithiName(14)).toBe("Purnima");
    expect(tithiName(29)).toBe("Amavasya");
    expect(tithiName(10)).toBe("Ekadashi");
    expect(tithiName(25)).toBe("Ekadashi");
    expect(karanaName(0)).toBe("Kimstughna");
    expect(karanaName(1)).toBe("Bava");
    expect(karanaName(56)).toBe("Vishti");
    expect(karanaName(59)).toBe("Naga");
  });

  it("Rahu Kalam on Wednesday is the 5th eighth of the daytime", () => {
    const rise = new Date(p.sunrise).getTime();
    const set = new Date(p.sunset!).getTime();
    const len = (set - rise) / 8;
    expect(Math.abs(new Date(p.timings!.rahuKalam.start).getTime() - (rise + 4 * len))).toBeLessThan(2);
  });

  it("Hora starts with the weekday's lord; there are 24 and 16 Choghadiyas", () => {
    expect(p.hora).toHaveLength(24);
    expect(p.hora![0].lord).toBe("mercury");
    expect(p.hora![1].lord).toBe("moon");
    expect(p.choghadiya).toHaveLength(16);
  });

  it("Choghadiya order: Sunday day Udveg, night Shubh; Monday day Amrit, night Char", () => {
    const name = (i: number) => CHOGHADIYA[i].name;
    expect(choghadiyaOrder(0).day.map(name).slice(0, 3)).toEqual(["Udveg", "Char", "Labh"]);
    expect(choghadiyaOrder(0).night.map(name).slice(0, 4)).toEqual(["Shubh", "Amrit", "Char", "Rog"]);
    expect(name(choghadiyaOrder(1).day[0])).toBe("Amrit");
    expect(name(choghadiyaOrder(1).night[0])).toBe("Char");
    expect(name(choghadiyaOrder(6).day[0])).toBe("Kaal");
  });

  it("Lagna timings run without gaps from sunrise to the next sunrise", () => {
    const l = p.lagna!;
    expect(l.length).toBeGreaterThanOrEqual(12);
    expect(l[0].start).toBe(p.sunrise);
    for (let i = 1; i < l.length; i++) expect(l[i].start).toBe(l[i - 1].end);
    expect(l[l.length - 1].end).toBe(p.nextSunrise);
  });

  it("year and month: Shaka 1946 in January 2025, 1947 by June; Diwali 2024 is Amanta Ashwin, Purnimanta Kartika", () => {
    expect(p.samvat).toMatchObject({ shaka: 1946, vikram: 2081 });
    const june = dailyPanchang("2025-06-01", delhi, { full: false });
    expect(june.ok && june.panchang.samvat).toMatchObject({ shaka: 1947, vikram: 2082 });
    const diwali = dailyPanchang("2024-11-01", delhi, { full: false });
    if (!diwali.ok) throw new Error("diwali failed");
    expect(diwali.panchang.tithi[0].paksha).toBe("krishna");
    expect(diwali.panchang.month).toMatchObject({ amanta: "Ashwin", purnimanta: "Kartika" });
  });

  it("Tarabala counts from the birth Nakshatra; Chandrabala counts houses from the birth Moon", () => {
    const n = p.nakshatra[0].number;
    const same = personalDay(p, n, p.moonRashi[0].rashi);
    expect(same.tarabala[0]).toMatchObject({ tara: 1, name: "Janma" });
    expect(same.chandrabala[0]).toMatchObject({ houseFromMoon: 1, quality: "good" });
    const next = personalDay(p, ((n + 25) % 27) + 1, p.moonRashi[0].rashi);
    expect(next.tarabala[0]).toMatchObject({ tara: 2, name: "Sampat", quality: "good" });
  });

  it("a month view has a row for every day", () => {
    expect(monthlyPanchang(2025, 2, delhi)).toHaveLength(28);
  });
});

describe("Part 106 — routes", () => {
  let server: TestServerHandle;
  const stamp = Date.now().toString(36);
  const asha = `part106-asha-${stamp}`;
  const ravi = `part106-ravi-${stamp}`;
  const call = async (method: string, path: string, who: string, body?: unknown) => {
    const res = await fetch(`${server.baseUrl}${path}`, {
      method,
      headers: { Authorization: `Bearer ${signAccessToken({ subject: who })}`, "Content-Type": "application/json" },
      body: body ? JSON.stringify(body) : undefined,
    });
    return { status: res.status, j: (await res.json().catch(() => ({}))) as any };
  };
  const q = "date=2025-01-01&lat=28.6139&lon=77.209&tz=Asia/Kolkata";
  beforeAll(async () => { server = await getTestServer(); });
  afterAll(async () => { await pool.query(`DELETE FROM jyotish_profiles WHERE owner_user_id LIKE 'part106-%'`).catch(() => {}); });

  it("day Panchang, bad input, and personal Tara for my own profile only", async () => {
    const ok = await call("GET", `/jyotish/panchang?${q}`, asha);
    expect(ok.status).toBe(200);
    expect(ok.j.panchang.place.latitude).toBe(28.61);
    expect(ok.j.personal).toBeNull();
    expect((await call("GET", "/jyotish/panchang?date=2025-02-30&lat=28.6&lon=77.2&tz=Asia/Kolkata", asha)).status).toBe(400);
    expect((await call("GET", "/jyotish/panchang?date=2025-01-01&lat=28.6&lon=77.2&tz=Mars/Base", asha)).status).toBe(400);
    expect((await call("GET", "/jyotish/panchang?date=2025-01-01&lat=70&lon=20&tz=Europe/Oslo", asha)).status).toBe(400);

    const created = await call("POST", "/jyotish/profiles", asha, {
      name: "Asha", relation: "self", date: "1990-05-15", time: "10:30", timeAccuracy: "exact",
      latitude: 17.385, longitude: 78.4867, timeZone: "Asia/Kolkata",
    });
    const id = created.j.profile.id;
    const mine = await call("GET", `/jyotish/panchang?${q}&profileId=${id}`, asha);
    expect(mine.j.personal.tarabala.length).toBeGreaterThanOrEqual(1);
    expect((await call("GET", `/jyotish/panchang?${q}&profileId=${id}`, ravi)).status).toBe(404);
  });

  it("month Panchang", async () => {
    const m = await call("GET", "/jyotish/panchang/month?year=2025&month=1&lat=28.6&lon=77.2&tz=Asia/Kolkata", asha);
    expect(m.status).toBe(200);
    expect(m.j.days).toHaveLength(31);
  });
});
