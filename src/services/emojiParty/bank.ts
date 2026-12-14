// COPY of the phone app's src/lib/emoji/bank.ts (main-app repo) — keep the two identical
// (only the imports differ: ".js" for Node ESM). The server runs it for online Emoji Guess rooms.
/**
 * The Emoji Guess puzzle bank: ~4,000 hand-written puzzles (bank/*.ts, each
 * fact-checked) + ~6,000 auto-made ones (gen/). Every puzzle is checked when
 * the bank loads — anything malformed is dropped, and so are repeats (the
 * same answer twice among hand-written ones, or the same emoji clue twice).
 * Used by the phone and by the server's friends rooms (a copy of this folder).
 */
import { HAND_FILES } from './bank/index.js';
import { generatedPuzzles, type RawP } from './gen/index.js';
import { CATS, type Cat } from './cats.js';
export { CATS, CAT_IDS, type Cat } from './cats.js';

/** One puzzle. `a` = the answer (A–Z, 0–9 and single spaces), `e` = the emoji clue, `h` = the hint line. */
export interface P { id: number; d: 1 | 2 | 3; cat: Cat; e: string; a: string; h: string; gen: boolean }

export function textHash(s: string) {
  let h = 2166136261;
  for (let i = 0; i < s.length; i++) { h ^= s.charCodeAt(i); h = Math.imul(h, 16777619); }
  h ^= h >>> 13; h = Math.imul(h, 0x5bd1e995); h ^= h >>> 15;
  return h >>> 0;
}
import { MAX_ANSWER, squash } from './text.js';
export { MAX_ANSWER, squash } from './text.js';
const META = /\b(remove|skip|todo|not sure|duplicate)\b/i;

/** Check one puzzle; null = drop it. */
export function clean(raw: RawP): P | null {
  const a = raw.a?.trim().toUpperCase().replace(/\s+/g, ' '), e = raw.e?.trim(), h = (raw.h ?? '').trim();
  if (!a || !e || !/^[A-Z0-9]+( [A-Z0-9]+)*$/.test(a) || a.length > MAX_ANSWER || squash(a).length < 2) return null;
  if (/[A-Za-z]/.test(e.replace(/[\u{1F1E6}-\u{1F1FF}]/gu, '')) || e.length > 40) return null;
  if (META.test(h) || h.length > 80) return null;
  if (h && a.length >= 4 && h.toUpperCase().includes(a)) return null;
  if (!(raw.d >= 1 && raw.d <= 3) || !(raw.cat in CATS)) return null;
  return { id: textHash(e + '|' + a), d: raw.d, cat: raw.cat as Cat, e, a, h, gen: !!raw.gen };
}

/** Parse one hand-written file: `difficulty|emojis|ANSWER|hint` per line. */
export function parseFile(cat: string, text: string): RawP[] {
  const out: RawP[] = [];
  for (const line of text.split('\n')) {
    const p = line.split('|');
    if (p.length !== 4 || !/^[123]$/.test(p[0].trim())) continue;
    out.push({ d: Number(p[0]) as 1 | 2 | 3, cat, e: p[1], a: p[2], h: p[3] });
  }
  return out;
}

let BANK: P[] | null = null;
/** The whole checked bank (built once). */
export function getBank(): P[] {
  if (BANK) return BANK;
  const out: P[] = [];
  const answers = new Set<string>(), clues = new Set<string>(), ids = new Set<number>();
  const add = (raw: RawP) => {
    const x = clean(raw); if (!x || ids.has(x.id) || clues.has(x.e)) return;
    const k = squash(x.a);
    if (!x.gen && answers.has(k)) return;
    ids.add(x.id); clues.add(x.e); if (!x.gen) answers.add(k); out.push(x);
  };
  for (const [cat, text] of HAND_FILES) for (const r of parseFile(cat, text)) add(r);
  for (const r of generatedPuzzles()) add(r);
  BANK = out;
  return out;
}
