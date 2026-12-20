// -----------------------------------------------------------------------------
// PART 123 — Jyotish Mitra round 26: rule settings where the books differ.
// -----------------------------------------------------------------------------
import { afterEach, beforeAll, describe, expect, it } from "vitest";
import { getTestServer, type TestServerHandle } from "./helpers/testServer.js";
import { signAccessToken } from "./helpers/testAuth.js";
import { buildChart } from "../src/services/jyotish/chartService.js";
import { beneficsOf, describeRules, jyotishRules, RULE_DEFS } from "../src/services/jyotish/ruleSettings.js";
import { krishnamurtiAyanamshaDeg, lahiriAyanamshaDeg } from "../src/services/jyotish/ayanamsha.js";
import { kpChart } from "../src/services/jyotish/kp.js";
import { requiredRupas, shadbala } from "../src/services/jyotish/shadbala.js";
import { findYogas } from "../src/services/jyotish/yogas.js";
import { manglik } from "../src/services/jyotish/matching.js";
import { charDasha } from "../src/services/jyotish/dasha.js";
import { jaiminiKarakas } from "../src/services/jyotish/reportSections.js";
import { lunarMonth } from "../src/services/jyotish/panchang.js";
import { siderealMidheaven } from "../src/services/jyotish/astro.js";

const base = { date: "1990-05-15", time: "10:30", timeAccuracy: "exact" as const, latitude: 17.385, longitude: 78.4867, timeZone: "Asia/Kolkata", nodeType: "mean" as const };
const chartOf = (over: Partial<typeof base> = {}) => {
  const r = buildChart({ ...base, ...over });
  if (!r.ok) throw new Error("chart failed");
  return r.chart;
};

describe("Part 123 — rule settings (pure)", () => {
  afterEach(() => {
    for (const d of RULE_DEFS) delete process.env[d.env];
  });

  it("defaults, env overrides, and unknown values fall back", () => {
    expect(jyotishRules()).toMatchObject({ kpAyanamsha: "krishnamurti", sunMinRupas: "6.5", manglik: "popular", charaKarakas: "7" });
    process.env.JYOTISH_RULE_MANGLIK = "BPHS";
    process.env.JYOTISH_RULE_KP_AYANAMSHA = "nonsense";
    expect(jyotishRules()).toMatchObject({ manglik: "bphs", kpAyanamsha: "krishnamurti" });
    const listed = describeRules();
    expect(listed).toHaveLength(RULE_DEFS.length);
    for (const r of listed) expect(r.choices.map((c) => c.value)).toContain(r.inUse);
  });

  it("Krishnamurti ayanamsha is about 23°40′ for 1994 and about 6′ below Lahiri", () => {
    const jd1994 = 2449353.5;
    expect(krishnamurtiAyanamshaDeg(jd1994)).toBeCloseTo(23 + 40.6 / 60, 2);
    const gapMin = (lahiriAyanamshaDeg(jd1994) - krishnamurtiAyanamshaDeg(jd1994)) * 60;
    expect(gapMin).toBeGreaterThan(5);
    expect(gapMin).toBeLessThan(7);
  });

  it("KP chart moves by the ayanamsha gap", () => {
    const c = chartOf();
    const lahiri = kpChart(c, jyotishRules({ kpAyanamsha: "lahiri" }))!;
    const kp = kpChart(c, jyotishRules({ kpAyanamsha: "krishnamurti" }))!;
    expect(kp.ayanamsha).toBe("krishnamurti");
    const gap = lahiri.ayanamshaDeg - kp.ayanamshaDeg;
    const moved = (((kp.planets[0].longitude - lahiri.planets[0].longitude) % 360) + 360) % 360;
    expect(moved).toBeCloseTo(gap, 4);
  });

  it("Sun's required Shadbala follows the setting", () => {
    expect(requiredRupas(jyotishRules({ sunMinRupas: "6.5" })).sun).toBe(6.5);
    expect(requiredRupas(jyotishRules({ sunMinRupas: "5" })).sun).toBe(5);
    const c = chartOf();
    const s = shadbala(c, siderealMidheaven(new Date(c.birth.utc), c.birth.longitude), jyotishRules({ sunMinRupas: "5" }))!;
    expect(s.rows.find((r) => r.planet === "sun")!.requiredRupas).toBe(5);
  });

  it("Mercury turns malefic beside a malefic only under the 'joined' rule", () => {
    const c = chartOf();
    const sign = (id: string) => c.grahas.find((g) => g.id === id)!.rashi;
    const withMalefic = ["sun", "mars", "saturn", "rahu", "ketu"].some((m) => sign(m) === sign("mercury"));
    expect(beneficsOf(c, jyotishRules({ mercury: "benefic" })).has("mercury")).toBe(true);
    expect(beneficsOf(c, jyotishRules({ mercury: "joined" })).has("mercury")).toBe(!withMalefic);
  });

  it("BPHS Gajakesari is never found when the popular rule finds none from either kendra", () => {
    for (const date of ["1990-05-15", "1985-11-02", "2001-02-20", "1972-08-09"]) {
      const c = chartOf({ date });
      const bphs = findYogas(c, jyotishRules({ gajakesari: "bphs" })).some((y) => y.id === "gajakesari");
      const sign = Object.fromEntries(c.grahas.map((g) => [g.id, g.rashi]));
      const k = (a: number, b: number) => [1, 4, 7, 10].includes(((b - a + 12) % 12) + 1);
      if (bphs) expect(k(sign.moon, sign.jupiter) || k(c.lagna!.rashi, sign.jupiter)).toBe(true);
    }
  });

  it("Manglik styles: BPHS counts from the Lagna only; weighted gives a percent", () => {
    const c = chartOf();
    const b = manglik(c, jyotishRules({ manglik: "bphs" }));
    expect(b.style).toBe("bphs");
    expect(b.fromVenus).toBe(false);
    const mars = c.grahas.find((g) => g.id === "mars")!.rashi;
    const h = ((mars - c.lagna!.rashi + 12) % 12) + 1;
    expect(b.level !== "none").toBe([1, 4, 7, 8, 12].includes(h));
    const w = manglik(c, jyotishRules({ manglik: "weighted" }));
    expect(w.percent).not.toBeNull();
    expect(w.percent!).toBeGreaterThanOrEqual(0);
    expect(w.percent!).toBeLessThanOrEqual(100);
    expect(manglik(c, jyotishRules({ manglik: "popular" })).percent).toBeNull();
  });

  it("Char Dasha: Scorpio and Aquarius can take Ketu and Rahu; Mars and Saturn otherwise", () => {
    const c = chartOf();
    const nodes = charDasha(c, jyotishRules({ charCoLords: "nodes" }))!;
    const old = charDasha(c, jyotishRules({ charCoLords: "mars_saturn" }))!;
    expect(["mars", "ketu"]).toContain(nodes.find((p) => p.sign === 8)!.lord);
    expect(["saturn", "rahu"]).toContain(nodes.find((p) => p.sign === 11)!.lord);
    expect(old.find((p) => p.sign === 8)!.lord).toBe("mars");
    expect(old.find((p) => p.sign === 11)!.lord).toBe("saturn");
  });

  it("Eight Chara Karakas add Rahu, counted back from the end of its sign", () => {
    const c = chartOf();
    const k8 = jaiminiKarakas(c, jyotishRules({ charaKarakas: "8" }));
    expect(k8.chara).toHaveLength(8);
    const rahu = k8.chara.find((x) => x.planet === "rahu")!;
    expect(rahu.countedDegree).toBeCloseTo(30 - rahu.degreeInRashi, 1);
    expect(jaiminiKarakas(c, jyotishRules({ charaKarakas: "7" })).chara).toHaveLength(7);
  });

  it("Purnimanta keeps the Adhika month's name in its dark half by default", () => {
    // Adhika Shravana 2023: 18 July to 16 August 2023 (Amanta). 10 August is in its dark half.
    const at = new Date("2023-08-10T01:00:00Z");
    const keep = lunarMonth(at, true, jyotishRules({ purnimantaAdhika: "keep" }))!;
    const shift = lunarMonth(at, true, jyotishRules({ purnimantaAdhika: "shift" }))!;
    expect(keep.adhika).toBe(true);
    expect(keep.purnimanta).toBe(keep.amanta);
    expect(shift.purnimanta).not.toBe(shift.amanta);
    expect(keep.kshaya).toBeNull();
  });
});

describe("Part 123 — GET /jyotish/rules", () => {
  let server: TestServerHandle;
  beforeAll(async () => {
    server = await getTestServer();
  });

  it("needs sign-in, then lists every rule with the one in use", async () => {
    const anon = await fetch(`${server.baseUrl}/jyotish/rules`);
    expect(anon.status).toBe(401);
    const res = await fetch(`${server.baseUrl}/jyotish/rules`, { headers: { Authorization: `Bearer ${signAccessToken({ subject: "part123-user" })}` } });
    expect(res.status).toBe(200);
    const j = (await res.json()) as { rules: Array<{ id: string; inUse: string }> };
    expect(j.rules.map((r) => r.id)).toContain("manglik");
  });
});
