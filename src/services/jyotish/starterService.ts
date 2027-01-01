// -----------------------------------------------------------------------------
// Jyotish Mitra round 30 — loading the starter draft texts.
//
// Round 32: the owner decided these texts ship BUILT IN. Users read them
// straight away (builtInText below); an approved text from the editor still
// replaces the built-in one for its key and language. Loading them as drafts
// stays possible for editors who want to rework a text.
//
// The starter packs (src/services/jyotish/starter/<lang>.ts) hold first
// drafts written in our own words from the classical rules. Loading a pack
// only fills EMPTY slots: a key that already has a draft or a published text
// in that language is left alone, so nothing the astrologer wrote is ever
// overwritten. Loaded texts are drafts; users see none of them until the
// approver approves each one (or approves all after checking them).
// -----------------------------------------------------------------------------
import { pool } from "../../db/pool.js";
import { catalogEntry } from "./textCatalog.js";
import type { StarterText } from "./starter/types.js";
import { extraTexts } from "./starter/extra.js";

/** Who the drafts are marked as written by, in the editor and the history. */
export const STARTER_AUTHOR = "starter-draft";

const PACKS: Record<string, () => Promise<{ STARTER: StarterText[] }>> = {
  en: () => import("./starter/en.js"),
  // Round 31: core texts only (app words, planets, houses, signs, Lagnas,
  // Nakshatras, Dashas, planet in house/sign, Antardashas). The rest falls back
  // to approved English. A native speaker must check these before approval.
  te: () => import("./starter/te.js"),
  hi: () => import("./starter/hi.js"),
  ta: () => import("./starter/ta.js"),
  kn: () => import("./starter/kn.js"),
};

export const STARTER_LANGS = Object.keys(PACKS);

export async function starterPack(lang: string): Promise<StarterText[] | null> {
  const load = PACKS[lang];
  if (!load) return null;
  // Jan 2027: hand-written modules (Ask Jyotish Mitra and later) join the generated pack.
  return [...(await load()).STARTER, ...extraTexts(lang)];
}

export interface StarterLoadResult {
  loaded: number;
  /** Already had a draft or an approved text: left as it was. */
  kept: number;
  /** Not in the catalog any more, or too long for the editor. */
  skipped: number;
}

const fits = (r: StarterText) => r.title.length <= 120 && r.simple.length <= 2000 && (r.detail?.length ?? 0) <= 4000;

export async function loadStarter(lang: string): Promise<StarterLoadResult | null> {
  const pack = await starterPack(lang);
  if (!pack) return null;
  const rows = pack.filter((r) => catalogEntry(r.key) && fits(r));
  const result: StarterLoadResult = { loaded: 0, kept: 0, skipped: pack.length - rows.length };
  const client = await pool.connect();
  try {
    await client.query("BEGIN");
    for (let i = 0; i < rows.length; i += 200) {
      const chunk = rows.slice(i, i + 200);
      const params: unknown[] = [lang, STARTER_AUTHOR];
      const values = chunk.map((r) => {
        const tone = catalogEntry(r.key)!.hasTone ? r.tone : null;
        params.push(r.key, r.title, r.simple, r.detail, tone);
        const n = params.length;
        return `($${n - 4}, $1, $${n - 3}, $${n - 2}, $${n - 1}, $${n}, $2, now())`;
      });
      // Only empty slots: no draft and nothing published in this language yet.
      const ins = await client.query<{ key: string; draft_title: string; draft_simple: string; draft_detail: string | null; draft_tone: string | null }>(
        `INSERT INTO jyotish_texts (key, lang, draft_title, draft_simple, draft_detail, draft_tone, draft_by, draft_at)
         VALUES ${values.join(", ")}
         ON CONFLICT (key, lang) DO UPDATE SET draft_title = EXCLUDED.draft_title, draft_simple = EXCLUDED.draft_simple,
           draft_detail = EXCLUDED.draft_detail, draft_tone = EXCLUDED.draft_tone, draft_by = EXCLUDED.draft_by, draft_at = now()
         WHERE jyotish_texts.draft_simple IS NULL AND jyotish_texts.simple IS NULL
         RETURNING key, draft_title, draft_simple, draft_detail, draft_tone`,
        params,
      );
      for (const r of ins.rows) {
        await client.query(
          `INSERT INTO jyotish_text_history (key, lang, action, title, simple, detail, tone, changed_by) VALUES ($1, $2, 'draft', $3, $4, $5, $6, $7)`,
          [r.key, lang, r.draft_title, r.draft_simple, r.draft_detail, r.draft_tone, STARTER_AUTHOR],
        );
      }
      result.loaded += ins.rowCount ?? 0;
      result.kept += chunk.length - (ins.rowCount ?? 0);
    }
    await client.query("COMMIT");
    return result;
  } catch (e) {
    await client.query("ROLLBACK").catch(() => {});
    throw e;
  } finally {
    client.release();
  }
}

/** Per language: how many starter texts there are. */
export async function starterSummary(): Promise<Array<{ lang: string; count: number }>> {
  const out: Array<{ lang: string; count: number }> = [];
  for (const lang of STARTER_LANGS) {
    const pack = await starterPack(lang).catch(() => null);
    if (pack) out.push({ lang, count: pack.length });
  }
  return out;
}

// ---- Round 32: built-in texts ----

const builtIns = new Map<string, Promise<Map<string, StarterText>>>();

/** The built-in texts of a language by key (empty when there is no pack). */
export function builtInTexts(lang: string): Promise<Map<string, StarterText>> {
  let p = builtIns.get(lang);
  if (!p) {
    p = starterPack(lang)
      .then((pack) => new Map((pack ?? []).filter((r) => catalogEntry(r.key) && fits(r)).map((r) => [r.key, r])))
      .catch(() => new Map<string, StarterText>());
    builtIns.set(lang, p);
  }
  return p;
}
