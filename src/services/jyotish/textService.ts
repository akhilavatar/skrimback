// -----------------------------------------------------------------------------
// Jyotish Mitra round 2 — reading and editing the explanation library.
//
// Users read APPROVED text first. Round 32: when a key has no approved text,
// the app's BUILT-IN text (written from the classical rules, see
// starterService.ts) is used, so readings show without waiting for approval.
// Order: approved in the user's language, built-in in that language, approved
// English, built-in English. Only when none exists is the key missing.
// -----------------------------------------------------------------------------
import { pool } from "../../db/pool.js";
import { catalogEntry, textCatalog, TEXT_GROUPS } from "./textCatalog.js";
import { builtInTexts } from "./starterService.js";

export type Tone = "supportive" | "mixed" | "challenging";

export interface PublishedText {
  key: string;
  lang: string;
  title: string;
  simple: string;
  detail: string | null;
  tone: Tone | null;
  /** True when this is the app's built-in text, not one an editor approved. */
  builtIn?: boolean;
}

interface Row {
  key: string;
  lang: string;
  title: string | null;
  simple: string | null;
  detail: string | null;
  tone: Tone | null;
  version: number;
  approved_by: string | null;
  approved_at: Date | null;
  draft_title: string | null;
  draft_simple: string | null;
  draft_detail: string | null;
  draft_tone: Tone | null;
  draft_by: string | null;
  draft_at: Date | null;
}

const isPublished = (r: Row) => !!r.title && !!r.simple;

/** Approved (or else built-in) texts for these keys, in `lang`, falling back to English. */
export async function getPublishedTexts(keys: string[], lang: string): Promise<Record<string, PublishedText>> {
  if (keys.length === 0) return {};
  const langs = lang === "en" ? ["en"] : [lang, "en"];
  const { rows } = await pool.query<Row>(`SELECT * FROM jyotish_texts WHERE key = ANY($1::text[]) AND lang = ANY($2::text[])`, [keys, langs]);
  const out: Record<string, PublishedText> = {};
  for (const want of langs) {
    for (const r of rows) {
      if (r.lang !== want || out[r.key] || !isPublished(r)) continue;
      out[r.key] = { key: r.key, lang: r.lang, title: r.title!, simple: r.simple!, detail: r.detail, tone: r.tone };
    }
    const builtIn = await builtInTexts(want);
    for (const k of keys) {
      const b = builtIn.get(k);
      if (out[k] || !b) continue;
      out[k] = { key: k, lang: want, title: b.title, simple: b.simple, detail: b.detail, tone: catalogEntry(k)?.hasTone ? b.tone : null, builtIn: true };
    }
  }
  return out;
}

/** Keys that start with `prefix` (e.g. "glossary."), from the catalog. */
export function catalogKeysWithPrefix(prefix: string): string[] {
  return textCatalog().filter((e) => e.key.startsWith(prefix)).map((e) => e.key);
}

export interface CatalogStatus {
  groups: Array<{ id: string; label: string; total: number; approved: number; draft: number; builtIn: number }>;
  /** builtIn: the app has a built-in text that users see while nothing is approved. */
  entries: Array<{ key: string; group: string; label: string; hasTone: boolean; status: "missing" | "draft" | "approved" | "approved_with_draft"; builtIn: boolean }>;
}

export async function catalogStatus(lang: string): Promise<CatalogStatus> {
  const { rows } = await pool.query<Row>(`SELECT * FROM jyotish_texts WHERE lang = $1`, [lang]);
  const byKey = new Map(rows.map((r) => [r.key, r]));
  const builtIn = await builtInTexts(lang);
  const entries = textCatalog().map((e) => {
    const r = byKey.get(e.key);
    const hasDraft = !!r && !!r.draft_simple;
    const approved = !!r && isPublished(r);
    const status: CatalogStatus["entries"][number]["status"] = approved ? (hasDraft ? "approved_with_draft" : "approved") : hasDraft ? "draft" : "missing";
    return { key: e.key, group: e.group, label: e.label, hasTone: e.hasTone, status, builtIn: builtIn.has(e.key) };
  });
  const groups = TEXT_GROUPS.map((g) => {
    const mine = entries.filter((e) => e.group === g.id);
    return {
      id: g.id,
      label: g.label,
      total: mine.length,
      approved: mine.filter((e) => e.status === "approved" || e.status === "approved_with_draft").length,
      draft: mine.filter((e) => e.status === "draft" || e.status === "approved_with_draft").length,
      builtIn: mine.filter((e) => e.builtIn).length,
    };
  });
  return { groups, entries };
}

export interface EditorText {
  key: string;
  label: string;
  hasTone: boolean;
  lang: string;
  published: { title: string; simple: string; detail: string | null; tone: Tone | null; approvedBy: string | null; approvedAt: string | null; version: number } | null;
  draft: { title: string | null; simple: string | null; detail: string | null; tone: Tone | null; by: string | null; at: string | null } | null;
  /** The approved (or else built-in) English text, shown beside a translation. */
  english: { title: string; simple: string; detail: string | null } | null;
  /** Round 32: the app's built-in text for this key and language, if any. */
  builtIn: { title: string; simple: string; detail: string | null; tone: Tone | null } | null;
  history: Array<{ action: string; title: string | null; simple: string | null; by: string; at: string }>;
}

export async function getEditorText(key: string, lang: string): Promise<EditorText | null> {
  const entry = catalogEntry(key);
  if (!entry) return null;
  const { rows } = await pool.query<Row>(`SELECT * FROM jyotish_texts WHERE key = $1 AND lang = ANY($2::text[])`, [key, [lang, "en"]]);
  const mine = rows.find((r) => r.lang === lang);
  const en = rows.find((r) => r.lang === "en");
  const mineBuiltIn = (await builtInTexts(lang)).get(key);
  const enBuiltIn = (await builtInTexts("en")).get(key);
  const hist = await pool.query<{ action: string; title: string | null; simple: string | null; changed_by: string; changed_at: Date }>(
    `SELECT action, title, simple, changed_by, changed_at FROM jyotish_text_history WHERE key = $1 AND lang = $2 ORDER BY changed_at DESC, id DESC LIMIT 20`,
    [key, lang],
  );
  return {
    key,
    label: entry.label,
    hasTone: entry.hasTone,
    lang,
    published:
      mine && isPublished(mine)
        ? { title: mine.title!, simple: mine.simple!, detail: mine.detail, tone: mine.tone, approvedBy: mine.approved_by, approvedAt: mine.approved_at?.toISOString() ?? null, version: mine.version }
        : null,
    draft: mine && mine.draft_simple ? { title: mine.draft_title, simple: mine.draft_simple, detail: mine.draft_detail, tone: mine.draft_tone, by: mine.draft_by, at: mine.draft_at?.toISOString() ?? null } : null,
    english: lang === "en" ? null : en && isPublished(en) ? { title: en.title!, simple: en.simple!, detail: en.detail } : enBuiltIn ? { title: enBuiltIn.title, simple: enBuiltIn.simple, detail: enBuiltIn.detail } : null,
    builtIn: mineBuiltIn ? { title: mineBuiltIn.title, simple: mineBuiltIn.simple, detail: mineBuiltIn.detail, tone: entry.hasTone ? mineBuiltIn.tone : null } : null,
    history: hist.rows.map((h) => ({ action: h.action, title: h.title, simple: h.simple, by: h.changed_by, at: h.changed_at.toISOString() })),
  };
}

export interface DraftInput {
  title: string;
  simple: string;
  detail: string | null;
  tone: Tone | null;
}

export async function saveDraft(key: string, lang: string, input: DraftInput, by: string): Promise<void> {
  const client = await pool.connect();
  try {
    await client.query("BEGIN");
    await client.query(
      `INSERT INTO jyotish_texts (key, lang, draft_title, draft_simple, draft_detail, draft_tone, draft_by, draft_at)
       VALUES ($1, $2, $3, $4, $5, $6, $7, now())
       ON CONFLICT (key, lang) DO UPDATE SET draft_title = EXCLUDED.draft_title, draft_simple = EXCLUDED.draft_simple,
         draft_detail = EXCLUDED.draft_detail, draft_tone = EXCLUDED.draft_tone, draft_by = EXCLUDED.draft_by, draft_at = now()`,
      [key, lang, input.title, input.simple, input.detail, input.tone, by],
    );
    await client.query(
      `INSERT INTO jyotish_text_history (key, lang, action, title, simple, detail, tone, changed_by) VALUES ($1, $2, 'draft', $3, $4, $5, $6, $7)`,
      [key, lang, input.title, input.simple, input.detail, input.tone, by],
    );
    await client.query("COMMIT");
  } catch (e) {
    await client.query("ROLLBACK").catch(() => {});
    throw e;
  } finally {
    client.release();
  }
}

/** Publishes the draft. Returns false when there is no draft to approve. */
export async function approveDraft(key: string, lang: string, by: string): Promise<boolean> {
  const client = await pool.connect();
  try {
    await client.query("BEGIN");
    const r = await client.query<Row>(
      `UPDATE jyotish_texts SET title = draft_title, simple = draft_simple, detail = draft_detail, tone = draft_tone,
         version = version + 1, approved_by = $3, approved_at = now(),
         draft_title = NULL, draft_simple = NULL, draft_detail = NULL, draft_tone = NULL, draft_by = NULL, draft_at = NULL
       WHERE key = $1 AND lang = $2 AND draft_simple IS NOT NULL AND draft_title IS NOT NULL
       RETURNING *`,
      [key, lang, by],
    );
    if (r.rowCount === 0) {
      await client.query("ROLLBACK");
      return false;
    }
    const row = r.rows[0];
    await client.query(
      `INSERT INTO jyotish_text_history (key, lang, action, title, simple, detail, tone, changed_by) VALUES ($1, $2, 'approve', $3, $4, $5, $6, $7)`,
      [key, lang, row.title, row.simple, row.detail, row.tone, by],
    );
    await client.query("COMMIT");
    return true;
  } catch (e) {
    await client.query("ROLLBACK").catch(() => {});
    throw e;
  } finally {
    client.release();
  }
}

/** Throws away an unapproved draft (the published text stays). */
export async function discardDraft(key: string, lang: string, by: string): Promise<boolean> {
  const r = await pool.query(
    `UPDATE jyotish_texts SET draft_title = NULL, draft_simple = NULL, draft_detail = NULL, draft_tone = NULL, draft_by = NULL, draft_at = NULL
     WHERE key = $1 AND lang = $2 AND draft_simple IS NOT NULL`,
    [key, lang],
  );
  if ((r.rowCount ?? 0) === 0) return false;
  await pool.query(`INSERT INTO jyotish_text_history (key, lang, action, changed_by) VALUES ($1, $2, 'discard', $3)`, [key, lang, by]);
  return true;
}
