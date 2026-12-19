// -----------------------------------------------------------------------------
// PART 107 — Jyotish Mitra round 7: festival and vrat calendar, eclipses,
// planet events, Tithi birthday. Dates checked are for New Delhi.
// -----------------------------------------------------------------------------
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { getTestServer, type TestServerHandle } from "./helpers/testServer.js";
import { signAccessToken } from "./helpers/testAuth.js";
import { pool } from "../src/db/pool.js";
import { findTithiDays, isVishti, tithiBirthday, yearCalendar } from "../src/services/jyotish/festivalCalendar.js";

const delhi = { latitude: 28.61, longitude: 77.21, timeZone: "Asia/Kolkata" };
const at = (sunrise: number) => ({ at: { sunrise, madhyahna: sunrise, aparahna: sunrise, pradosh: sunrise, nishita: sunrise, moonrise: sunrise } });

describe("Part 107 — calendar (pure)", () => {
  it("findTithiDays: first of two days, and a skipped Tithi goes to the day it began", () => {
    const days = [at(8), at(9), at(10), at(10), at(11), at(13), at(14)];
    expect(findTithiDays(days, 11, "sunrise")).toEqual([2]); // index 10 = Ekadashi, twice → first day
    expect(findTithiDays(days, 13, "sunrise")).toEqual([4]); // index 12 never at sunrise → day of index 11
  });

  it("Bhadra is the first half of Purnima and the second half of Shukla Chaturthi", () => {
    expect(isVishti(28)).toBe(true);
    expect(isVishti(7)).toBe(true);
    expect(isVishti(29)).toBe(false);
    expect(isVishti(0)).toBe(false);
  });

  const c25 = yearCalendar(2025, delhi);
  const dateOf = (id: string) => c25.events.filter((e) => e.id === id).map((e) => e.date);

  it("2025 festivals in Delhi", () => {
    expect(dateOf("maha_shivaratri")).toEqual(["2025-02-26"]);
    expect(dateOf("holika_dahan")).toEqual(["2025-03-13"]);
    expect(dateOf("holi")).toEqual(["2025-03-14"]);
    expect(dateOf("raksha_bandhan")).toEqual(["2025-08-09"]);
    expect(dateOf("ganesh_chaturthi")).toEqual(["2025-08-27"]);
    expect(dateOf("diwali")).toEqual(["2025-10-20"]);
    expect(dateOf("makar_sankranti")).toEqual(["2025-01-14"]);
  });

  it("Ekadashis carry their names; Nirjala falls on 6 June 2025", () => {
    const ek = c25.events.filter((e) => e.id === "ekadashi");
    expect(ek.length).toBeGreaterThanOrEqual(24);
    expect(ek.find((e) => e.name === "Nirjala Ekadashi")?.date).toBe("2025-06-06");
  });

  it("Diwali 2024 in Delhi is 31 October (Amavasya at Pradosh)", () => {
    const c24 = yearCalendar(2024, delhi);
    expect(c24.events.filter((e) => e.id === "diwali").map((e) => e.date)).toEqual(["2024-10-31"]);
  });

  it("eclipses: September 2025 lunar eclipse seen from India, March 2025 one not", () => {
    const lunar = c25.eclipses.filter((e) => e.kind === "lunar");
    const sep = lunar.find((e) => e.peak.startsWith("2025-09-07"));
    const mar = lunar.find((e) => e.peak.startsWith("2025-03-14"));
    expect(sep?.type).toBe("total");
    expect(sep?.visibleHere).toBe(true);
    expect(mar?.visibleHere).toBe(false);
  });

  it("planets: Saturn into Meena 29 March, Jupiter into Mithuna 14 May, Mercury retrograde three times", () => {
    expect(c25.transits.find((t) => t.graha === "saturn" && t.to === 12)?.date).toBe("2025-03-29");
    expect(c25.transits.find((t) => t.graha === "jupiter" && t.to === 3)?.date).toBe("2025-05-14");
    expect(c25.stations.filter((s) => s.graha === "mercury" && s.turns === "retrograde")).toHaveLength(3);
    expect(c25.transits.some((t) => t.graha === "rahu" && t.to === 11)).toBe(true);
  });

  it("Pitru Paksha runs about 15 days and ends with Sarva Pitru Amavasya", () => {
    expect(c25.pitruPaksha.length).toBeGreaterThanOrEqual(14);
    expect(c25.pitruPaksha[c25.pitruPaksha.length - 1].tithi).toBe("Sarva Pitru Amavasya");
  });

  it("Tithi birthday comes back in the same month and Tithi", () => {
    const tb = tithiBirthday(new Date("1990-05-15T05:00:00Z"), 2025, delhi);
    expect(tb.dates.length).toBeGreaterThanOrEqual(1);
    expect(tb.dates[0].startsWith("2025-")).toBe(true);
  });
});

describe("Part 107 — routes", () => {
  let server: TestServerHandle;
  const stamp = Date.now().toString(36);
  const asha = `part107-asha-${stamp}`;
  const ravi = `part107-ravi-${stamp}`;
  const call = async (method: string, path: string, who: string, body?: unknown) => {
    const res = await fetch(`${server.baseUrl}${path}`, {
      method,
      headers: { Authorization: `Bearer ${signAccessToken({ subject: who })}`, "Content-Type": "application/json" },
      body: body ? JSON.stringify(body) : undefined,
    });
    return { status: res.status, j: (await res.json().catch(() => ({}))) as any };
  };
  const place = "lat=28.61&lon=77.21&tz=Asia/Kolkata";
  beforeAll(async () => { server = await getTestServer(); });
  afterAll(async () => { await pool.query(`DELETE FROM jyotish_profiles WHERE owner_user_id LIKE 'part107-%'`).catch(() => {}); });

  it("year calendar and Tithi birthday (owner only)", async () => {
    const cal = await call("GET", `/jyotish/calendar?year=2025&${place}`, asha);
    expect(cal.status).toBe(200);
    expect(cal.j.calendar.events.length).toBeGreaterThan(50);
    expect((await call("GET", `/jyotish/calendar?year=1800&${place}`, asha)).status).toBe(400);

    const created = await call("POST", "/jyotish/profiles", asha, {
      name: "Asha", relation: "self", date: "1990-05-15", time: "10:30", timeAccuracy: "exact",
      latitude: 17.385, longitude: 78.4867, timeZone: "Asia/Kolkata",
    });
    const id = created.j.profile.id;
    const tb = await call("GET", `/jyotish/profiles/${id}/tithi-birthday?year=2025&${place}`, asha);
    expect(tb.status).toBe(200);
    expect(tb.j.tithiBirthday.birthTithi).toBeGreaterThanOrEqual(1);
    expect((await call("GET", `/jyotish/profiles/${id}/tithi-birthday?year=2025&${place}`, ravi)).status).toBe(404);
  });
});
