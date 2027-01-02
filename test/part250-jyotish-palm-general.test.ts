// -----------------------------------------------------------------------------
// PART 250 — Jyotish Mitra palmistry round P4: lines found on the phone and a
// general meaning for any line the user isn't sure about, so no part of the
// reading is empty. Only line names are sent, never pixels or a photo.
// -----------------------------------------------------------------------------
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { getTestServer, type TestServerHandle } from "./helpers/testServer.js";
import { signAccessToken } from "./helpers/testAuth.js";
import { pool } from "../src/db/pool.js";
import { catalogEntry } from "../src/services/jyotish/textCatalog.js";
import { palmReading, type PalmAnswers } from "../src/services/jyotish/palm.js";
import { builtInTexts } from "../src/services/jyotish/starterService.js";

const empty: PalmAnswers = { hand: "right", source: "photo", measures: { palmRatio: 1.1, fingerRatio: 0.8, indexRing: 1 }, shape: null, life: null, head: null, heart: null, fate: null, sun: null, marriage: null, fingers: null, thumb: null, mounts: [] };
const GENERAL = ["life", "head", "heart", "fate", "sun", "marriage"];

describe("Part 250 — general meanings (pure)", () => {
  it("every part of the reading has something even when no line is picked", () => {
    const r = palmReading(empty);
    for (const s of r.sections) expect(s.keys.length, s.id).toBeGreaterThan(0);
    expect(r.general.sort()).toEqual([...GENERAL].sort());
    expect(r.sections.find((s) => s.id === "energy")!.keys).toEqual(["palm.general.life", "palm.life_note"]);
    for (const k of r.keys) expect(catalogEntry(k), k).toBeTruthy();
  });

  it("a picked or found line replaces its general meaning", () => {
    const r = palmReading({ ...empty, heart: "curved_up", life: "long_deep", auto: ["heart", "life"] });
    expect(r.general).not.toContain("heart");
    expect(r.sections.find((s) => s.id === "love")!.keys).toEqual(["palm.heart.curved_up", "palm.general.marriage"]);
    expect(r.sections.find((s) => s.id === "energy")!.keys).toEqual(["palm.life.long_deep", "palm.life_note"]);
  });

  it("general texts exist in all five languages and read no length of life, health, counts or dates as fact", async () => {
    for (const lang of ["en", "hi", "te", "ta", "kn"]) {
      const texts = await builtInTexts(lang);
      for (const f of GENERAL) expect(texts.get(`palm.general.${f}`)?.simple, `${lang} ${f}`).toBeTruthy();
    }
    const en = await builtInTexts("en");
    for (const f of GENERAL) {
      const t = en.get(`palm.general.${f}`)!;
      expect(/\b(die|death|lifespan|disease|illness|surgery)\b/i.test(`${t.title} ${t.simple}`), f).toBe(false);
      expect(t.title).toMatch(/in general/);
    }
  });
});

describe("Part 250 — routes", () => {
  let server: TestServerHandle;
  const stamp = Date.now().toString(36);
  const who = `part250-asha-${stamp}`;
  const base = { date: "1990-05-15", time: "10:30", timeAccuracy: "exact" as const, latitude: 17.385, longitude: 78.4867, timeZone: "Asia/Kolkata", nodeType: "mean" as const };
  const call = async (method: string, path: string, body?: unknown) => {
    const res = await fetch(`${server.baseUrl}${path}`, {
      method,
      headers: { Authorization: `Bearer ${signAccessToken({ subject: who })}`, "Content-Type": "application/json" },
      body: body ? JSON.stringify(body) : undefined,
    });
    return { status: res.status, j: (await res.json().catch(() => ({}))) as any };
  };
  beforeAll(async () => { server = await getTestServer(); });
  afterAll(async () => { await pool.query(`DELETE FROM jyotish_profiles WHERE owner_user_id LIKE 'part250-%'`).catch(() => {}); });

  it("keeps which lines the phone found, only for lines that have a shape", async () => {
    const self = (await call("POST", "/jyotish/profiles", { name: "Asha", relation: "self", ...base })).j.profile.id;
    const body = { hand: "right", source: "photo", measures: { palmRatio: 1.05, fingerRatio: 0.75, indexRing: 0.95 }, heart: "straight", life: "long_deep", auto: ["heart", "life", "head", "life"] };
    const put = await call("PUT", `/jyotish/profiles/${self}/palm`, body);
    expect(put.status).toBe(200);
    expect(put.j.answers.auto).toEqual(["heart", "life"]);
    expect(put.j.reading.general).toEqual(expect.arrayContaining(["head", "fate", "sun", "marriage"]));
    expect((await call("GET", `/jyotish/profiles/${self}/palm`)).j.answers.auto).toEqual(["heart", "life"]);
    // Only the four lines the phone can find, by name.
    expect((await call("PUT", `/jyotish/profiles/${self}/palm`, { ...body, auto: ["marriage"] })).status).toBe(400);
    expect((await call("PUT", `/jyotish/profiles/${self}/palm`, { ...body, auto: [{ x: 1, y: 2 }] })).status).toBe(400);
    // Older saved answers without the field still read.
    expect((await call("PUT", `/jyotish/profiles/${self}/palm`, { hand: "left", source: "quiz", shape: "fire" })).j.answers.auto).toEqual([]);
  });
});
