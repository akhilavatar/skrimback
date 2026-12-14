// COPY of the phone app's src/lib/quiz/bank.ts (main-app repo) — keep the two identical
// (only the imports differ: ".js" for Node ESM). The server runs it for online Quiz Battle rooms.
/**
 * The quiz question bank: ~6,000 hand-written questions (bank/*.ts, each
 * fact-checked) + ~4,000+ auto-made ones (gen/). Every question is checked
 * when the bank loads — anything malformed is dropped, and so are
 * duplicates (same question with the same answer, worded slightly
 * differently). The correct answer is stored first; options are shuffled
 * when a question is asked. Used by the phone and by the server's
 * friends rooms (a copy of this folder).
 */
import { HAND_FILES } from './bank/index.js';
import { generatedQuestions, type RawQ } from './gen/index.js';

import { CATS, type Cat } from './cats.js';
export { CATS, CAT_IDS, type Cat } from './cats.js';

/** One question. `a[0]` is the correct answer. `id` is stable (built from the text). */
export interface Q { id: number; d: 1 | 2 | 3; cat: Cat; q: string; a: [string, string, string, string] }

export function textHash(s: string) {
  let h = 2166136261;
  for (let i = 0; i < s.length; i++) { h ^= s.charCodeAt(i); h = Math.imul(h, 16777619); }
  h ^= h >>> 13; h = Math.imul(h, 0x5bd1e995); h ^= h >>> 15;
  return h >>> 0;
}
const norm = (s: string) => s.toLowerCase().normalize('NFKD').replace(/[\u0300-\u036f]/g, '').replace(/[^a-z0-9₹%]+/g, ' ').trim();
const STOP = new Set('a an the of in on at to is was are were be which what who whom whose where when how why does did do this that these those for from by with as and or called known famous popular name named often also first'.split(' '));
const signature = (q: string) => norm(q).split(' ').filter((w) => w && !STOP.has(w)).sort().join(' ');
/** Lines a writer left as notes, not real questions. */
const META = /( — |\bactually\b|\bno —|\?\s*—|\bwait\b|\btodo\b)/i;

/** Check one question; null = drop it. */
export function clean(raw: RawQ): Q | null {
  const q = raw.q?.trim(), a = raw.a?.map((x) => (x ?? '').trim().replace(/\s+only$/i, '')) as [string, string, string, string];
  if (!q || q.length < 8 || q.length > 220 || !a || a.length !== 4) return null;
  if (a.some((x) => !x || x.length > 90)) return null;
  if (new Set(a.map((x) => x.toLowerCase().replace(/\s+/g, ' '))).size !== 4) return null;
  if (META.test(q) || a.some((x) => META.test(x))) return null;
  if (!(raw.d >= 1 && raw.d <= 3) || !(raw.cat in CATS)) return null;
  return { id: textHash(norm(q) + '|' + a.map(norm).sort().join('|')), d: raw.d, cat: raw.cat as Cat, q, a };
}

/** Parse one hand-written file: `difficulty|question|correct|wrong|wrong|wrong` per line. */
export function parseFile(cat: string, text: string): RawQ[] {
  const out: RawQ[] = [];
  for (const line of text.split('\n')) {
    const p = line.split('|');
    if (p.length !== 6 || !/^[123]$/.test(p[0].trim())) continue;
    out.push({ d: Number(p[0]) as 1 | 2 | 3, cat, q: p[1], a: [p[2], p[3], p[4], p[5]] });
  }
  return out;
}

let BANK: Q[] | null = null;
/** The whole checked bank (built once). */
export function getBank(): Q[] {
  if (BANK) return BANK;
  const out: Q[] = [];
  const exact = new Set<string>(), near = new Set<string>(), ids = new Set<number>();
  const add = (raw: RawQ) => {
    const x = clean(raw); if (!x || ids.has(x.id)) return;
    const k1 = norm(x.q) + '|' + norm(x.a[0]);
    if (!raw.gen && exact.has(k1)) return;
    const k2 = signature(x.q) + '|' + norm(x.a[0]);
    if (!raw.gen && near.has(k2)) return;
    ids.add(x.id); exact.add(k1); near.add(k2); out.push(x);
  };
  for (const [cat, text] of HAND_FILES) for (const r of parseFile(cat, text)) add(r);
  for (const r of generatedQuestions()) add(r);
  BANK = out;
  return out;
}
