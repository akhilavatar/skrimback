// -----------------------------------------------------------------------------
// PART 102 — Jyotish Mitra round 2: the explanation library and its editor.
// Two real accounts: an approver (the astrologer) and an ordinary user, plus a
// translator who may write but not approve.
// -----------------------------------------------------------------------------
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { getTestServer, type TestServerHandle } from "./helpers/testServer.js";
import { signAccessToken } from "./helpers/testAuth.js";
import { pool } from "../src/db/pool.js";
import { config } from "../src/config.js";
import { textCatalog } from "../src/services/jyotish/textCatalog.js";

describe("Part 102 — Jyotish Mitra round 2 explanations", () => {
  let server: TestServerHandle;
  const stamp = Date.now().toString(36);
  const astrologer = `part102-astro-${stamp}`;
  const translator = `part102-trans-${stamp}`;
  const reader = `part102-reader-${stamp}`;
  const KEY = "nakshatra.21";
  const call = async (method: string, path: string, who: string, body?: unknown) => {
    const r = await fetch(`${server.baseUrl}${path}`, {
      method,
      headers: { Authorization: `Bearer ${signAccessToken({ subject: who })}`, "Content-Type": "application/json" },
      body: body ? JSON.stringify(body) : undefined,
    });
    return { status: r.status, j: (await r.json().catch(() => ({}))) as any };
  };

  beforeAll(async () => {
    server = await getTestServer();
    config.jyotish.approverUserIds.push(astrologer);
    config.jyotish.editorUserIds.push(translator);
    await pool.query(`DELETE FROM jyotish_texts WHERE key = $1`, [KEY]);
    await pool.query(`DELETE FROM jyotish_text_history WHERE key = $1`, [KEY]);
  });
  afterAll(async () => {
    config.jyotish.approverUserIds.splice(config.jyotish.approverUserIds.indexOf(astrologer), 1);
    config.jyotish.editorUserIds.splice(config.jyotish.editorUserIds.indexOf(translator), 1);
    await pool.query(`DELETE FROM jyotish_texts WHERE key = $1`, [KEY]).catch(() => {});
    await pool.query(`DELETE FROM jyotish_text_history WHERE key = $1`, [KEY]).catch(() => {});
  });

  it("catalog lists every core explanation once", () => {
    const keys = textCatalog().map((e) => e.key);
    expect(new Set(keys).size).toBe(keys.length);
    expect(keys).toContain("lagna.12");
    expect(keys).toContain("nakshatra.27");
    expect(keys).toContain("graha_in_house.ketu.12");
    expect(keys).toContain("graha_in_rashi.sun.1");
    expect(keys).toContain("chart.D9");
    expect(keys.length).toBeGreaterThan(330);
  });

  it("ordinary users can't see or use the editor", async () => {
    expect((await call("GET", "/jyotish/editor/me", reader)).j).toMatchObject({ canEdit: false, canApprove: false });
    expect((await call("GET", "/jyotish/editor/catalog?lang=en", reader)).status).toBe(404);
    expect((await call("PUT", `/jyotish/editor/texts/${KEY}`, reader, { lang: "en", title: "x", simple: "y" })).status).toBe(404);
  });

  it("nothing is shown before approval; English fallback after; translations need approval too", async () => {
    // Translator writes the English draft; readers still see nothing.
    expect((await call("PUT", `/jyotish/editor/texts/${KEY}`, translator, { lang: "en", title: "Uttara Ashadha", simple: "A steady, patient Nakshatra." })).status).toBe(200);
    expect((await call("GET", `/jyotish/texts?lang=en&keys=${KEY}`, reader)).j.texts[KEY]).toBeUndefined();
    // Translator can't approve.
    expect((await call("POST", `/jyotish/editor/texts/${KEY}/approve`, translator, { lang: "en" })).status).toBe(403);
    // Astrologer approves; reader sees it, also when asking in Telugu (English fallback).
    expect((await call("POST", `/jyotish/editor/texts/${KEY}/approve`, astrologer, { lang: "en" })).status).toBe(200);
    expect((await call("GET", `/jyotish/texts?lang=en&keys=${KEY}`, reader)).j.texts[KEY]).toMatchObject({ title: "Uttara Ashadha", lang: "en" });
    expect((await call("GET", `/jyotish/texts?lang=te&keys=${KEY}`, reader)).j.texts[KEY].lang).toBe("en");
    // A Telugu draft doesn't replace English until approved.
    await call("PUT", `/jyotish/editor/texts/${KEY}`, translator, { lang: "te", title: "ఉత్తరాషాఢ", simple: "స్థిరమైన నక్షత్రం." });
    expect((await call("GET", `/jyotish/texts?lang=te&keys=${KEY}`, reader)).j.texts[KEY].lang).toBe("en");
    await call("POST", `/jyotish/editor/texts/${KEY}/approve`, astrologer, { lang: "te" });
    expect((await call("GET", `/jyotish/texts?lang=te&keys=${KEY}`, reader)).j.texts[KEY]).toMatchObject({ lang: "te", title: "ఉత్తరాషాఢ" });
  });

  it("editing an approved text keeps the old one live until the new one is approved", async () => {
    await call("PUT", `/jyotish/editor/texts/${KEY}`, astrologer, { lang: "en", title: "Uttara Ashadha (new)", simple: "Changed." });
    expect((await call("GET", `/jyotish/texts?lang=en&keys=${KEY}`, reader)).j.texts[KEY].title).toBe("Uttara Ashadha");
    const ed = await call("GET", `/jyotish/editor/texts/${KEY}?lang=en`, astrologer);
    expect(ed.j.text.draft.title).toBe("Uttara Ashadha (new)");
    expect(ed.j.text.history.length).toBeGreaterThanOrEqual(3);
    expect((await call("POST", `/jyotish/editor/texts/${KEY}/discard`, astrologer, { lang: "en" })).status).toBe(200);
    expect((await call("POST", `/jyotish/editor/texts/${KEY}/approve`, astrologer, { lang: "en" })).status).toBe(409);
  });

  it("checks input: unknown keys, tone only on placement texts, unknown language", async () => {
    expect((await call("PUT", `/jyotish/editor/texts/not.a.key`, astrologer, { lang: "en", title: "x", simple: "y" })).status).toBe(404);
    expect((await call("PUT", `/jyotish/editor/texts/${KEY}`, astrologer, { lang: "en", title: "x", simple: "y", tone: "mixed" })).status).toBe(400);
    expect((await call("PUT", `/jyotish/editor/texts/graha_in_house.sun.10`, astrologer, { lang: "xx", title: "x", simple: "y" })).status).toBe(400);
    expect((await call("GET", `/jyotish/texts?lang=en`, reader)).status).toBe(400);
  });

  it("catalog shows progress per language", async () => {
    const r = await call("GET", "/jyotish/editor/catalog?lang=te", astrologer);
    expect(r.status).toBe(200);
    const nak = r.j.groups.find((g: any) => g.id === "nakshatra");
    expect(nak.total).toBe(27);
    expect(nak.approved).toBeGreaterThanOrEqual(1);
    expect(r.j.entries.find((e: any) => e.key === KEY).status).toBe("approved");
  });

  it("languages list has 50 entries for editors with right-to-left marked (round 16: readers see live ones)", async () => {
    const r = await call("GET", "/jyotish/languages?all=1", translator);
    expect(r.j.languages).toHaveLength(50);
    expect(r.j.languages.find((l: any) => l.code === "ur").rtl).toBe(true);
    const mine = await call("GET", "/jyotish/languages?all=1", reader);
    expect(mine.j.languages.some((l: any) => l.code === "en")).toBe(true);
    expect(mine.j.languages.every((l: any) => l.live)).toBe(true);
  });
});
