// -----------------------------------------------------------------------------
// PART 245 — Jyotish Mitra round 6b: friendship, business and emotional match
// between two saved profiles, and a name match by numbers.
// -----------------------------------------------------------------------------
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { getTestServer, type TestServerHandle } from "./helpers/testServer.js";
import { signAccessToken } from "./helpers/testAuth.js";
import { pool } from "../src/db/pool.js";
import { buildChart } from "../src/services/jyotish/chartService.js";
import { catalogEntry } from "../src/services/jyotish/textCatalog.js";
import { nameMatch, PAIR_KINDS, pairMatch } from "../src/services/jyotish/pairMatch.js";
import { builtInTexts } from "../src/services/jyotish/starterService.js";
// Built-in texts are cached per language and filtered by the catalogue, and test
// files share modules here, so register every Ask catalogue group first.
import "../src/services/jyotish/ask.js";
import "../src/services/jyotish/askRules.js";
import "../src/services/jyotish/askMatch.js";
import "../src/services/jyotish/reportsMore.js";
import "../src/services/jyotish/pairMatch.js";

const a = { date: "1990-05-15", time: "10:30", timeAccuracy: "exact" as const, latitude: 17.385, longitude: 78.4867, timeZone: "Asia/Kolkata", nodeType: "mean" as const };
const b = { ...a, date: "1992-11-03", time: "06:15", latitude: 12.97, longitude: 77.59 };

describe("Part 245 — pair and name match (pure)", () => {
  const ca = buildChart(a);
  const cb = buildChart(b);
  if (!ca.ok || !cb.ok) throw new Error("chart failed");

  it("each kind gives a 0–100 score with factors that add up", () => {
    for (const kind of PAIR_KINDS) {
      const m = pairMatch(ca.chart, cb.chart, kind);
      expect(m.score).toBeGreaterThanOrEqual(0);
      expect(m.score).toBeLessThanOrEqual(100);
      expect(m.factors.reduce((s, f) => s + f.weight, 0)).toBe(100);
      for (const k of m.keys) expect(catalogEntry(k), k).toBeTruthy();
      expect(m.keys).toContain("pair.note");
    }
  });

  it("the same person matched with themself scores high", () => {
    expect(pairMatch(ca.chart, ca.chart, "friendship").level).toBe("high");
  });

  it("name match needs English letters and adds destiny numbers from dates", () => {
    const m = nameMatch("Akhil", "Priya", "chaldean", "1990-05-15", "1992-11-03")!;
    expect(m.a.number).toBeGreaterThanOrEqual(1);
    expect(m.a.number).toBeLessThanOrEqual(9);
    expect(m.destinies).not.toBeNull();
    expect(nameMatch("అఖిల్", "Priya")).toBeNull();
    expect(nameMatch("Akhil", "Priya")!.destinies).toBeNull();
  });

  it("texts exist in all five languages", async () => {
    for (const lang of ["en", "hi", "te", "ta", "kn"]) {
      const texts = await builtInTexts(lang);
      for (const k of ["pair.intro", "pair.note", "pair.kind.business", "pair.level.low", "pair.factor.overlay", "numerology.pair.enemy"]) expect(texts.get(k)?.title, `${lang} ${k}`).toBeTruthy();
    }
  });
});

describe("Part 245 — routes", () => {
  let server: TestServerHandle;
  const stamp = Date.now().toString(36);
  const asha = `part245-asha-${stamp}`;
  const ravi = `part245-ravi-${stamp}`;
  const call = async (method: string, path: string, who: string, body?: unknown) => {
    const res = await fetch(`${server.baseUrl}${path}`, {
      method,
      headers: { Authorization: `Bearer ${signAccessToken({ subject: who })}`, "Content-Type": "application/json" },
      body: body ? JSON.stringify(body) : undefined,
    });
    return { status: res.status, j: (await res.json().catch(() => ({}))) as any };
  };
  beforeAll(async () => { server = await getTestServer(); });
  afterAll(async () => { await pool.query(`DELETE FROM jyotish_profiles WHERE owner_user_id LIKE 'part245-%'`).catch(() => {}); });

  it("pair match works only on the caller's own profiles", async () => {
    const p1 = (await call("POST", "/jyotish/profiles", asha, { name: "Asha", relation: "self", ...a })).j.profile.id;
    const p2 = (await call("POST", "/jyotish/profiles", asha, { name: "Meera", relation: "friend", consentConfirmed: true, ...b })).j.profile.id;
    const r = await call("POST", "/jyotish/match/pair", asha, { aProfileId: p1, bProfileId: p2, kind: "business" });
    expect(r.status).toBe(200);
    expect(r.j.match.kind).toBe("business");
    expect((await call("POST", "/jyotish/match/pair", ravi, { aProfileId: p1, bProfileId: p2, kind: "business" })).status).toBe(404);
    expect((await call("POST", "/jyotish/match/pair", asha, { aProfileId: p1, bProfileId: p1, kind: "business" })).status).toBe(400);
    expect((await call("POST", "/jyotish/match/pair", asha, { aProfileId: p1, bProfileId: p2, kind: "romance" })).status).toBe(400);
  });

  it("name match", async () => {
    const r = await call("POST", "/jyotish/numerology/match", asha, { nameA: "Akhil", nameB: "Priya" });
    expect(r.status).toBe(200);
    expect(["friend", "neutral", "enemy"]).toContain(r.j.match.names);
    expect((await call("POST", "/jyotish/numerology/match", asha, { nameA: "అఖిల్", nameB: "ప్రియ" })).status).toBe(400);
  });
});
