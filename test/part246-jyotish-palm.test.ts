// -----------------------------------------------------------------------------
// PART 246 — Jyotish Mitra palmistry round P1: rules, texts, saved answers.
// Own hand only; only numbers and choices are saved, never a photo.
// -----------------------------------------------------------------------------
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { getTestServer, type TestServerHandle } from "./helpers/testServer.js";
import { signAccessToken } from "./helpers/testAuth.js";
import { pool } from "../src/db/pool.js";
import { catalogEntry } from "../src/services/jyotish/textCatalog.js";
import { fingersFromMeasures, PALM_OPTIONS, palmReading, shapeFromMeasures, type PalmAnswers } from "../src/services/jyotish/palm.js";
import { builtInTexts } from "../src/services/jyotish/starterService.js";
import "../src/services/jyotish/ask.js";
import "../src/services/jyotish/askRules.js";
import "../src/services/jyotish/askMatch.js";
import "../src/services/jyotish/reportsMore.js";
import "../src/services/jyotish/pairMatch.js";

const empty: PalmAnswers = { hand: "right", source: "quiz", measures: null, shape: null, life: null, head: null, heart: null, fate: null, sun: null, marriage: null, fingers: null, thumb: null, mounts: [] };

describe("Part 246 — palm rules (pure)", () => {
  it("hand type and fingers from measurements", () => {
    expect(shapeFromMeasures({ palmRatio: 1.0, fingerRatio: 0.7, indexRing: 1 })).toBe("earth");
    expect(shapeFromMeasures({ palmRatio: 1.0, fingerRatio: 0.9, indexRing: 1 })).toBe("air");
    expect(shapeFromMeasures({ palmRatio: 1.3, fingerRatio: 0.7, indexRing: 1 })).toBe("fire");
    expect(shapeFromMeasures({ palmRatio: 1.3, fingerRatio: 0.9, indexRing: 1 })).toBe("water");
    expect(fingersFromMeasures({ palmRatio: 1, fingerRatio: 1, indexRing: 1.08 })).toBe("index_long");
    expect(fingersFromMeasures({ palmRatio: 1, fingerRatio: 1, indexRing: 0.92 })).toBe("ring_long");
    expect(fingersFromMeasures({ palmRatio: 1, fingerRatio: 1, indexRing: 1.01 })).toBe("equal");
  });

  it("a reading lists what is missing and adds the life-line note", () => {
    const r0 = palmReading(empty);
    expect(r0.missing).toContain("life");
    expect(r0.keys).toContain("palm.disclaimer");
    const r = palmReading({ ...empty, measures: { palmRatio: 1.3, fingerRatio: 0.9, indexRing: 1.05 }, life: "short", heart: "curved_up", marriage: "clear", mounts: ["venus", "jupiter"] });
    expect(r.shape).toBe("water");
    expect(r.sections.find((s) => s.id === "energy")!.keys).toEqual(["palm.life.short", "palm.life_note"]);
    expect(r.sections.find((s) => s.id === "love")!.keys).toContain("palm.mounts.venus");
    for (const k of r.keys) expect(catalogEntry(k), k).toBeTruthy();
  });

  it("every option has a text in all five languages, and no text reads length of life or health", async () => {
    for (const lang of ["en", "hi", "te", "ta", "kn"]) {
      const texts = await builtInTexts(lang);
      for (const [field, values] of Object.entries(PALM_OPTIONS)) for (const v of values) expect(texts.get(`palm.${field}.${v}`)?.title, `${lang} ${field}.${v}`).toBeTruthy();
    }
    const en = await builtInTexts("en");
    for (const [k, t] of en) {
      if (!k.startsWith("palm.") || k === "palm.life_note" || k === "palm.disclaimer") continue;
      expect(/\b(die|death|lifespan|disease|illness|surgery)\b/i.test(`${t.title} ${t.simple}`), k).toBe(false);
    }
  });
});

describe("Part 246 — routes", () => {
  let server: TestServerHandle;
  const stamp = Date.now().toString(36);
  const asha = `part246-asha-${stamp}`;
  const ravi = `part246-ravi-${stamp}`;
  const base = { date: "1990-05-15", time: "10:30", timeAccuracy: "exact" as const, latitude: 17.385, longitude: 78.4867, timeZone: "Asia/Kolkata", nodeType: "mean" as const };
  const call = async (method: string, path: string, who: string, body?: unknown) => {
    const res = await fetch(`${server.baseUrl}${path}`, {
      method,
      headers: { Authorization: `Bearer ${signAccessToken({ subject: who })}`, "Content-Type": "application/json" },
      body: body ? JSON.stringify(body) : undefined,
    });
    return { status: res.status, j: (await res.json().catch(() => ({}))) as any };
  };
  beforeAll(async () => { server = await getTestServer(); });
  afterAll(async () => { await pool.query(`DELETE FROM jyotish_profiles WHERE owner_user_id LIKE 'part246-%'`).catch(() => {}); });

  it("saves, reads and deletes answers for the caller's own hand only", async () => {
    const self = (await call("POST", "/jyotish/profiles", asha, { name: "Asha", relation: "self", ...base })).j.profile.id;
    const friend = (await call("POST", "/jyotish/profiles", asha, { name: "Meera", relation: "friend", consentConfirmed: true, ...base })).j.profile.id;
    expect((await call("GET", `/jyotish/profiles/${self}/palm`, asha)).j.answers).toBeNull();
    const body = { hand: "right", source: "photo", measures: { palmRatio: 1.05, fingerRatio: 0.75, indexRing: 0.95 }, life: "long_deep", head: "curved", mounts: ["jupiter", "jupiter"] };
    const put = await call("PUT", `/jyotish/profiles/${self}/palm`, asha, body);
    expect(put.status).toBe(200);
    expect(put.j.reading.shape).toBe("earth");
    expect(put.j.answers.mounts).toEqual(["jupiter"]);
    expect((await call("GET", `/jyotish/profiles/${self}/palm`, asha)).j.answers.head).toBe("curved");
    // Someone else's hand, another user, a photo field, a bad choice.
    expect((await call("PUT", `/jyotish/profiles/${friend}/palm`, asha, body)).status).toBe(400);
    expect((await call("GET", `/jyotish/profiles/${self}/palm`, ravi)).status).toBe(404);
    expect((await call("PUT", `/jyotish/profiles/${self}/palm`, asha, { ...body, photo: "data:image/jpeg;base64,AAAA" })).status).toBe(400);
    expect((await call("PUT", `/jyotish/profiles/${self}/palm`, asha, { ...body, life: "ends_at_40" })).status).toBe(400);
    expect((await call("DELETE", `/jyotish/profiles/${self}/palm`, asha)).status).toBe(200);
    expect((await call("GET", `/jyotish/profiles/${self}/palm`, asha)).j.answers).toBeNull();
  });

  it("deleting the profile deletes its palm answers", async () => {
    const other = `part246-kiran-${stamp}`;
    const self = (await call("POST", "/jyotish/profiles", other, { name: "Kiran", relation: "self", ...base })).j.profile.id;
    await call("PUT", `/jyotish/profiles/${self}/palm`, other, { hand: "left", source: "quiz", shape: "fire" });
    await call("DELETE", `/jyotish/profiles/${self}`, other);
    const { rows } = await pool.query(`SELECT 1 FROM jyotish_palm_answers WHERE profile_id = $1`, [self]);
    expect(rows).toHaveLength(0);
  });
});
