// -----------------------------------------------------------------------------
// Jyotish Mitra round 16 — rolling out languages.
//
// A language is offered to users ("live") when enough of the catalog has
// text in it (JYOTISH_LANGUAGE_MIN_COVERAGE percent, 90 by default), or when
// it's named in JYOTISH_LIVE_LANGUAGES. Round 32: approved texts and the
// app's built-in texts both count. English is always live. Editors and
// approvers see every language with its coverage.
//
// Translators work in a spreadsheet: export a language as CSV (with the
// English beside each text), fill it in, and import it back. An import only
// saves drafts; the astrologer (approver) still approves them, one by one or
// all at once with the count they were shown.
// -----------------------------------------------------------------------------
import { pool } from "../../db/pool.js";
import { config } from "../../config.js";
import { JYOTISH_LANGUAGES, RTL_LANGUAGES } from "./languages.js";
import { catalogEntry, textCatalog } from "./textCatalog.js";
import { saveDraft, type Tone } from "./textService.js";
import { builtInTexts } from "./starterService.js";

export interface LanguageInfo {
  code: string;
  name: string;
  rtl: boolean;
  /** Approved or built-in texts as a share of the catalog, 0–100. */
  coverage: number;
  live: boolean;
}

let coverageCache: { at: number; byLang: Map<string, number> } | null = null;

async function approvedCounts(): Promise<Map<string, number>> {
  if (coverageCache && Date.now() - coverageCache.at < 5 * 60_000) return coverageCache.byLang;
  const keys = textCatalog().map((e) => e.key);
  const { rows } = await pool.query<{ lang: string; key: string }>(
    `SELECT lang, key FROM jyotish_texts WHERE key = ANY($1::text[]) AND title IS NOT NULL AND simple IS NOT NULL`,
    [keys],
  );
  // A key counts once, whether it is approved, built in, or both.
  const have = new Map<string, Set<string>>();
  for (const r of rows) {
    if (!have.has(r.lang)) have.set(r.lang, new Set());
    have.get(r.lang)!.add(r.key);
  }
  for (const l of JYOTISH_LANGUAGES) {
    const b = await builtInTexts(l.code);
    if (!b.size) continue;
    if (!have.has(l.code)) have.set(l.code, new Set());
    for (const k of b.keys()) have.get(l.code)!.add(k);
  }
  const byLang = new Map([...have].map(([lang, set]) => [lang, set.size]));
  coverageCache = { at: Date.now(), byLang };
  return byLang;
}

export function forgetCoverage(): void {
  coverageCache = null;
}

export async function languageList(includeAll: boolean): Promise<LanguageInfo[]> {
  const counts = await approvedCounts();
  const total = textCatalog().length;
  const list = JYOTISH_LANGUAGES.map((l) => {
    const coverage = total ? Math.floor(((counts.get(l.code) ?? 0) * 1000) / total) / 10 : 0;
    const live = l.code === "en" || config.jyotish.liveLanguages.includes(l.code) || coverage >= config.jyotish.languageMinCoverage;
    return { code: l.code, name: l.name, rtl: RTL_LANGUAGES.has(l.code), coverage, live };
  });
  return includeAll ? list : list.filter((l) => l.live);
}

// ---- CSV export ----

const CSV_HEADER = ["key", "group", "label", "has_tone", "english_title", "english_simple", "english_detail", "title", "simple", "detail", "tone", "status"];

export function csvCell(v: string | null | undefined): string {
  const s = v ?? "";
  // A leading = + - @ would run as a formula in a spreadsheet; a quote mark stops that.
  const safe = /^[=+\-@\t\r]/.test(s) ? `'${s}` : s;
  return /[",\n\r]/.test(safe) ? `"${safe.replace(/"/g, '""')}"` : safe;
}

interface Row {
  key: string;
  lang: string;
  title: string | null;
  simple: string | null;
  detail: string | null;
  tone: Tone | null;
  draft_title: string | null;
  draft_simple: string | null;
  draft_detail: string | null;
  draft_tone: Tone | null;
}

export async function exportCsv(lang: string): Promise<string> {
  const { rows } = await pool.query<Row>(`SELECT key, lang, title, simple, detail, tone, draft_title, draft_simple, draft_detail, draft_tone FROM jyotish_texts WHERE lang = ANY($1::text[])`, [[lang, "en"]]);
  const mine = new Map(rows.filter((r) => r.lang === lang).map((r) => [r.key, r]));
  const en = new Map(rows.filter((r) => r.lang === "en").map((r) => [r.key, r]));
  const lines = [CSV_HEADER.join(",")];
  for (const e of textCatalog()) {
    const m = mine.get(e.key);
    const E = en.get(e.key);
    const hasDraft = !!m?.draft_simple;
    const approved = !!m?.title && !!m?.simple;
    lines.push(
      [
        e.key, e.group, e.label, e.hasTone ? "yes" : "no",
        E?.title ?? (e.group === "ui" ? e.label : null), E?.simple, E?.detail,
        hasDraft ? m!.draft_title : m?.title, hasDraft ? m!.draft_simple : m?.simple, hasDraft ? m!.draft_detail : m?.detail, hasDraft ? m!.draft_tone : m?.tone,
        approved ? (hasDraft ? "approved_with_draft" : "approved") : hasDraft ? "draft" : "missing",
      ].map((v) => csvCell(v as string | null | undefined)).join(","),
    );
  }
  return lines.join("\r\n") + "\r\n";
}

// ---- import (rows already read from the spreadsheet by the app) ----

export interface ImportRow {
  key: string;
  title: string;
  simple: string;
  detail?: string | null;
  tone?: Tone | null;
}

export interface ImportResult {
  saved: number;
  unchanged: number;
  skipped: Array<{ key: string; why: string }>;
}

const clean = (s: string | null | undefined) => (s ?? "").replace(/^'(?=[=+\-@])/, "").trim();

export async function importRows(lang: string, rowsIn: ImportRow[], by: string): Promise<ImportResult> {
  const result: ImportResult = { saved: 0, unchanged: 0, skipped: [] };
  const keys = rowsIn.map((r) => r.key);
  const { rows } = await pool.query<Row>(`SELECT key, lang, title, simple, detail, tone, draft_title, draft_simple, draft_detail, draft_tone FROM jyotish_texts WHERE lang = $1 AND key = ANY($2::text[])`, [lang, keys]);
  const existing = new Map(rows.map((r) => [r.key, r]));
  for (const r of rowsIn) {
    const entry = catalogEntry(r.key);
    if (!entry) {
      result.skipped.push({ key: r.key, why: "not in the catalog" });
      continue;
    }
    const title = clean(r.title);
    // App words (ui.*) are just the title; the simple text can be left empty.
    const simple = clean(r.simple) || (r.key.startsWith("ui.") ? title : "");
    const detail = clean(r.detail) || null;
    const tone = entry.hasTone ? r.tone ?? null : null;
    if (!title || !simple) {
      result.skipped.push({ key: r.key, why: "title or simple text is empty" });
      continue;
    }
    if (title.length > 120 || simple.length > 2000 || (detail?.length ?? 0) > 4000) {
      result.skipped.push({ key: r.key, why: "too long" });
      continue;
    }
    const e = existing.get(r.key);
    const same = (a: string | null | undefined, b: string | null | undefined) => (a ?? "") === (b ?? "");
    const matchesDraft = e?.draft_simple && same(e.draft_title, title) && same(e.draft_simple, simple) && same(e.draft_detail, detail) && same(e.draft_tone, tone);
    const matchesPublished = !e?.draft_simple && e?.simple && same(e.title, title) && same(e.simple, simple) && same(e.detail, detail) && same(e.tone, tone);
    if (matchesDraft || matchesPublished) {
      result.unchanged++;
      continue;
    }
    await saveDraft(r.key, lang, { title, simple, detail, tone }, by);
    result.saved++;
  }
  return result;
}

/** Publishes every draft in a language, only if there are exactly `expected` of them. */
export async function approveAll(lang: string, expected: number, by: string): Promise<{ ok: boolean; count: number }> {
  const client = await pool.connect();
  try {
    await client.query("BEGIN");
    // Only keys still in the catalog, so the count matches what the editor shows.
    const keys = textCatalog().map((e) => e.key);
    const pending = await client.query<{ n: string }>(
      `SELECT count(*) AS n FROM jyotish_texts WHERE lang = $1 AND key = ANY($2::text[]) AND draft_simple IS NOT NULL AND draft_title IS NOT NULL`,
      [lang, keys],
    );
    const count = Number(pending.rows[0].n);
    if (count !== expected) {
      await client.query("ROLLBACK");
      return { ok: false, count };
    }
    const r = await client.query<{ key: string; title: string; simple: string; detail: string | null; tone: Tone | null }>(
      `UPDATE jyotish_texts SET title = draft_title, simple = draft_simple, detail = draft_detail, tone = draft_tone,
         version = version + 1, approved_by = $2, approved_at = now(),
         draft_title = NULL, draft_simple = NULL, draft_detail = NULL, draft_tone = NULL, draft_by = NULL, draft_at = NULL
       WHERE lang = $1 AND key = ANY($3::text[]) AND draft_simple IS NOT NULL AND draft_title IS NOT NULL
       RETURNING key, title, simple, detail, tone`,
      [lang, by, keys],
    );
    for (const row of r.rows) {
      await client.query(
        `INSERT INTO jyotish_text_history (key, lang, action, title, simple, detail, tone, changed_by) VALUES ($1, $2, 'approve', $3, $4, $5, $6, $7)`,
        [row.key, lang, row.title, row.simple, row.detail, row.tone, by],
      );
    }
    await client.query("COMMIT");
    forgetCoverage();
    return { ok: true, count: r.rowCount ?? 0 };
  } catch (e) {
    await client.query("ROLLBACK").catch(() => {});
    throw e;
  } finally {
    client.release();
  }
}
