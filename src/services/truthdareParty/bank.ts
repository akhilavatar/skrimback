// COPY of the phone app's src/lib/truthdare/bank.ts (main-app repo) — keep the two identical
// (only the imports differ: ".js" for Node ESM). The server runs it for online Truth or Dare rooms.
/**
 * The Truth or Dare prompt bank: ~4,000 hand-written truths and dares in
 * four modes (bank/<mode>1.ts; every file safety-checked by a separate
 * agent). Each prompt is checked when the bank loads (format, length, no
 * writer's notes) and repeats are dropped. Used by the phone (solo truths +
 * friends rooms) and by the server's friends rooms (a copy of this folder).
 */
import { HAND_FILES } from './bank/index.js';
import { MODES, type Mode } from './modes.js';
export { MODES, MODE_IDS, type Mode } from './modes.js';

export type Kind = 'T' | 'D';
/** One prompt: a truth (question) or a dare (instruction). */
export interface P { id: number; mode: Mode; kind: Kind; spice: 1 | 2; text: string }

export function textHash(s: string) {
  let h = 2166136261;
  for (let i = 0; i < s.length; i++) { h ^= s.charCodeAt(i); h = Math.imul(h, 16777619); }
  h ^= h >>> 13; h = Math.imul(h, 0x5bd1e995); h ^= h >>> 15;
  return h >>> 0;
}
const norm = (s: string) => s.toLowerCase().replace(/[^a-z0-9]+/g, ' ').trim();
const META = /\b(todo|skip this|placeholder|remove)\b/i;

/** Check one line `kind|spice|text`; null = drop it. */
export function clean(mode: string, line: string): P | null {
  const p = line.split('|');
  if (p.length !== 3) return null;
  const kind = p[0].trim(), spice = Number(p[1]), text = p[2].trim();
  if ((kind !== 'T' && kind !== 'D') || (spice !== 1 && spice !== 2) || !(mode in MODES)) return null;
  if (text.length < 12 || text.length > 160 || META.test(text) || /[`]/.test(text)) return null;
  return { id: textHash(mode + '|' + norm(text)), mode: mode as Mode, kind, spice, text };
}

let BANK: P[] | null = null;
export function getBank(): P[] {
  if (BANK) return BANK;
  const out: P[] = [], seen = new Set<string>();
  for (const [mode, text] of HAND_FILES) for (const line of text.split('\n')) {
    const x = clean(mode, line); if (!x) continue;
    const k = x.mode + '|' + norm(x.text);
    if (seen.has(k)) continue; seen.add(k); out.push(x);
  }
  BANK = out;
  return out;
}
