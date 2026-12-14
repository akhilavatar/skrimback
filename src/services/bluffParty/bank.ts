// COPY of the phone app's src/lib/bluff/bank.ts (main-app repo) — keep the two identical
// (only the imports differ: ".js" for Node ESM, quiz bank → ../quizParty). The server runs it for online Bluff Quiz rooms.
/**
 * The Bluff Quiz question bank (~10,000):
 * - ~3,000 hand-written "strange but true" questions (bank/*.ts, each
 *   fact-checked): a surprising true answer + 4 believable fakes.
 * - ~7,000 short-answer questions reused from the Quiz Battle bank (its 3
 *   wrong options become the fakes) — only ones whose answers are short and
 *   that make sense without options ("which of these…", "NOT" etc. are left
 *   out), with Numbers capped so it stays fun.
 * Every question is checked when the bank loads; repeats are dropped.
 * Used by the phone and by the server's friends rooms (a copy of this folder).
 */
import { HAND_FILES } from './bank/index.js';
import { getBank as getQuizBank, textHash } from '../quizParty/bank.js';
import { CATS, FROM_QUIZ, type Cat } from './cats.js';
import { MAX_ANSWER, norm, sameAnswer } from './text.js';
export { CATS, CAT_IDS, type Cat } from './cats.js';

/** One question. `t` = the true answer, `f` = believable fakes (3–4). */
export interface B { id: number; d: 1 | 2 | 3; cat: Cat; q: string; t: string; f: string[]; strange: boolean }
interface RawB { d: number; cat: string; q: string; t: string; f: string[]; strange: boolean }

const META = /\b(skip|unsure|not sure|todo|remove)\b/i;
const BAD_REUSE = /which of (these|the following)|\bnot\b|true or false|odd one|all of|none of|both|following|these/i;
export const REUSED_TARGET = 7000;
const MATHS_CAP = 1200;

/** Check one question; null = drop it. */
export function clean(r: RawB): B | null {
  const q = r.q?.trim(), t = r.t?.trim(), f = (r.f ?? []).map((x) => x?.trim()).filter(Boolean);
  if (!q || q.length < 12 || q.length > 200 || !t || t.length > MAX_ANSWER || f.length < 3) return null;
  if (f.some((x) => x.length > MAX_ANSWER || sameAnswer(x, t))) return null;
  if (new Set(f.map(norm)).size !== f.length) return null;
  if (META.test(q) || META.test(t) || /[|`]/.test(q + t + f.join(''))) return null;
  if (!(r.d >= 1 && r.d <= 3) || !(r.cat in CATS)) return null;
  return { id: textHash((r.strange ? 's|' : 'q|') + norm(q) + '|' + norm(t)), d: r.d as 1 | 2 | 3, cat: r.cat as Cat, q, t, f, strange: r.strange };
}

/** Parse one hand-written file: `difficulty|question|TRUTH|fake1|fake2|fake3|fake4` per line. */
export function parseFile(cat: string, text: string): RawB[] {
  const out: RawB[] = [];
  for (const line of text.split('\n')) {
    const p = line.split('|');
    if (p.length < 6 || !/^[123]$/.test(p[0].trim())) continue;
    out.push({ d: Number(p[0]), cat, q: p[1], t: p[2], f: p.slice(3), strange: true });
  }
  return out;
}

let BANK: B[] | null = null;
/** The whole checked bank (built once). */
export function getBank(): B[] {
  if (BANK) return BANK;
  const out: B[] = [], ids = new Set<number>(), qs = new Set<string>();
  const add = (r: RawB) => {
    const x = clean(r); if (!x) return false;
    const k = norm(x.q);
    if (ids.has(x.id) || qs.has(k)) return false;
    ids.add(x.id); qs.add(k); out.push(x); return true;
  };
  for (const [cat, text] of HAND_FILES) for (const r of parseFile(cat, text)) add(r);
  let reused = 0, maths = 0;
  const quiz = getQuizBank().filter((q) => q.a.every((x) => x.length <= MAX_ANSWER) && !BAD_REUSE.test(q.q) && /\?$/.test(q.q.trim()) && !q.a.some((x) => /^(yes|no|true|false)$/i.test(x)));
  // non-maths first, then a slice of maths, in a fixed order
  const ordered = [...quiz.filter((q) => q.cat !== 'maths'), ...quiz.filter((q) => q.cat === 'maths')];
  for (const q of ordered) {
    if (reused >= REUSED_TARGET) break;
    if (q.cat === 'maths') { if (maths >= MATHS_CAP) continue; }
    if (add({ d: q.d, cat: FROM_QUIZ[q.cat] ?? 'gk', q: q.q, t: q.a[0], f: q.a.slice(1), strange: false })) { reused++; if (q.cat === 'maths') maths++; }
  }
  BANK = out;
  return out;
}
