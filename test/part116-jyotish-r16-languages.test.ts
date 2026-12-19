// -----------------------------------------------------------------------------
// PART 116 — Jyotish Mitra round 16: rolling out languages.
// Coverage and "live" languages, CSV export for translators, importing a
// spreadsheet as drafts, and approving a whole language at once.
// -----------------------------------------------------------------------------
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { getTestServer, type TestServerHandle } from "./helpers/testServer.js";
import { signAccessToken } from "./helpers/testAuth.js";
import { pool } from "../src/db/pool.js";
import { config } from "../src/config.js";
import { csvCell, forgetCoverage } from "../src/services/jyotish/languageService.js";
import { textCatalog } from "../src/services/jyotish/textCatalog.js";
import { UI_STRINGS } from "../src/services/jyotish/uiStrings.js";

describe("Part 116 — Jyotish Mitra round 16 languages", () => {
  let server: TestServerHandle;
  const stamp = Date.now().toString(36);
  const astrologer = `part116-astro-${stamp}`;
  const translator = `part116-trans-${stamp}`;
  const reader = `part116-reader-${stamp}`;
  // Kannada: kept clean by this test only.
  const LANG = "kn";
  const KEYS = ["ui.home.horoscope", "ui.home.festivals", "nakshatra.1"];
  const call = async (method: string, path: string, who: string, body?: unknown) => {
    const r = await fetch(`${server.baseUrl}${path}`, {
      method,
      headers: { Authorization: `Bearer ${signAccessToken({ subject: who })}`, "Content-Type": "application/json" },
      body: body ? JSON.stringify(body) : undefined,
    });
    const text = await r.text();
    let j: any = {};
    try {
      j = JSON.parse(text);
    } catch {
      /* CSV */
    }
    return { status: r.status, j, text, type: r.headers.get("content-type") ?? "" };
  };
  const wipe = async () => {
    await pool.query(`DELETE FROM jyotish_texts WHERE lang = $1`, [LANG]);
    await pool.query(`DELETE FROM jyotish_text_history WHERE lang = $1`, [LANG]);
    forgetCoverage();
  };

  beforeAll(async () => {
    server = await getTestServer();
    config.jyotish.approverUserIds.push(astrologer);
    config.jyotish.editorUserIds.push(translator);
    await wipe();
  });
  afterAll(async () => {
    config.jyotish.approverUserIds.splice(config.jyotish.approverUserIds.indexOf(astrologer), 1);
    config.jyotish.editorUserIds.splice(config.jyotish.editorUserIds.indexOf(translator), 1);
    config.jyotish.liveLanguages.splice(0, config.jyotish.liveLanguages.length);
    await wipe().catch(() => {});
  });

  it("app words are in the catalog once each", () => {
    const keys = new Set(textCatalog().map((e) => e.key));
    for (const [k] of UI_STRINGS) expect(keys.has(k)).toBe(true);
    expect(new Set(UI_STRINGS.map(([k]) => k)).size).toBe(UI_STRINGS.length);
  });

  it("CSV cells are quoted and can't run as spreadsheet formulas", () => {
    expect(csvCell("plain")).toBe("plain");
    expect(csvCell('say "hi", ok')).toBe('"say ""hi"", ok"');
    expect(csvCell("=HYPERLINK(1)")).toBe("'=HYPERLINK(1)");
    expect(csvCell("-1")).toBe("'-1");
    expect(csvCell(null)).toBe("");
  });

  it("readers only see live languages; English is always live; a language can be switched on by setting", async () => {
    const r = await call("GET", "/jyotish/languages", reader);
    expect(r.status).toBe(200);
    const codes = r.j.languages.map((l: any) => l.code);
    expect(codes).toContain("en");
    expect(codes).not.toContain(LANG);
    // ?all=1 is ignored for readers.
    expect((await call("GET", "/jyotish/languages?all=1", reader)).j.languages.length).toBe(codes.length);
    config.jyotish.liveLanguages.push(LANG);
    expect((await call("GET", "/jyotish/languages", reader)).j.languages.map((l: any) => l.code)).toContain(LANG);
    config.jyotish.liveLanguages.splice(config.jyotish.liveLanguages.indexOf(LANG), 1);
  });

  it("export, import and approve-all are hidden from ordinary users", async () => {
    expect((await call("GET", `/jyotish/editor/export?lang=${LANG}`, reader)).status).toBe(404);
    expect((await call("POST", "/jyotish/editor/import", reader, { lang: LANG, rows: [{ key: KEYS[0], title: "x", simple: "y" }] })).status).toBe(404);
    expect((await call("POST", "/jyotish/editor/approve-all", reader, { lang: LANG, expectedCount: 1 })).status).toBe(404);
  });

  it("export gives a CSV with every catalog key and the English beside it", async () => {
    const r = await call("GET", `/jyotish/editor/export?lang=${LANG}`, translator);
    expect(r.status).toBe(200);
    expect(r.type).toContain("text/csv");
    const lines = r.text.replace(/^\uFEFF/, "").trim().split("\r\n");
    expect(lines[0]).toBe("key,group,label,has_tone,english_title,english_simple,english_detail,title,simple,detail,tone,status");
    expect(lines.length).toBe(textCatalog().length + 1);
    // App words carry their English wording even before anyone writes it.
    expect(lines.find((l) => l.startsWith("ui.home.horoscope,"))).toContain(",Horoscope,");
  });

  it("import saves drafts only, skips bad rows, and approve-all needs the right count", async () => {
    const rows = [
      { key: KEYS[0], title: "ಜಾತಕ ಫಲ", simple: "" }, // app word: simple may be empty
      { key: KEYS[1], title: "ಹಬ್ಬಗಳು", simple: "" },
      { key: KEYS[2], title: "ಅಶ್ವಿನಿ", simple: "ಮೊದಲ ನಕ್ಷತ್ರ.", tone: "" },
      { key: "nakshatra.99", title: "x", simple: "y" }, // not in the catalog
      { key: "nakshatra.2", title: "", simple: "y" }, // empty title
    ];
    const imp = await call("POST", "/jyotish/editor/import", translator, { lang: LANG, rows });
    expect(imp.status).toBe(200);
    expect(imp.j).toMatchObject({ saved: 3, unchanged: 0 });
    expect(imp.j.skipped.map((s: any) => s.key).sort()).toEqual(["nakshatra.2", "nakshatra.99"]);
    // The same file again changes nothing.
    expect((await call("POST", "/jyotish/editor/import", translator, { lang: LANG, rows: rows.slice(0, 3) })).j).toMatchObject({ saved: 0, unchanged: 3 });
    // Drafts are not shown to users.
    expect((await call("GET", `/jyotish/texts?lang=${LANG}&keys=${KEYS[2]}`, reader)).j.texts[KEYS[2]]?.lang ?? "none").not.toBe(LANG);
    // English can't be imported; too many rows are refused.
    expect((await call("POST", "/jyotish/editor/import", translator, { lang: "en", rows: rows.slice(0, 1) })).status).toBe(400);
    const many = Array.from({ length: 201 }, () => rows[0]);
    expect((await call("POST", "/jyotish/editor/import", translator, { lang: LANG, rows: many })).status).toBe(400);

    // Translators can't approve; a wrong count is refused with the real one.
    expect((await call("POST", "/jyotish/editor/approve-all", translator, { lang: LANG, expectedCount: 3 })).status).toBe(403);
    const wrong = await call("POST", "/jyotish/editor/approve-all", astrologer, { lang: LANG, expectedCount: 2 });
    expect(wrong.status).toBe(409);
    expect(wrong.j.count).toBe(3);
    const ok = await call("POST", "/jyotish/editor/approve-all", astrologer, { lang: LANG, expectedCount: 3 });
    expect(ok.status).toBe(200);
    expect(ok.j.approved).toBe(3);
    expect((await call("GET", `/jyotish/texts?lang=${LANG}&keys=${KEYS[0]}`, reader)).j.texts[KEYS[0]]).toMatchObject({ lang: LANG, title: "ಜಾತಕ ಫಲ" });
    // Coverage shows for editors.
    const langs = await call("GET", "/jyotish/languages?all=1", astrologer);
    expect(langs.j.languages.find((l: any) => l.code === LANG).coverage).toBeGreaterThan(0);
    const hist = await pool.query(`SELECT count(*)::int AS n FROM jyotish_text_history WHERE lang = $1 AND action = 'approve'`, [LANG]);
    expect(hist.rows[0].n).toBe(3);
  });
});
