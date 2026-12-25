// Copy of skrimfront src/lib/indus (Indus Seal Decoder's rules), kept the same so the server can replay the daily puzzle. Re-copy when the app rules change.
/**
 * Indus Seal Decoder — the logic solver the puzzle maker uses. It only does
 * what a careful person can do by reasoning: cross out seals already in the
 * row or column, place a seal when it fits only one tag, and use the
 * balances (heavier than) and trade routes (rising) to cross out more. A
 * puzzle is kept only if this solver finishes it, so no puzzle ever needs a
 * guess, and it has exactly one answer.
 */
import type { Clue } from './sim.js';

const bits = (m: number) => { let c = 0; while (m) { m &= m - 1; c++; } return c; };
const low = (m: number) => { let v = 1; while (!(m & (1 << v))) v++; return v; };
const high = (m: number) => { let v = 6; while (!(m & (1 << v))) v--; return v; };

/** Returns the filled grid, or null if logic alone gets stuck (or it can't be done). */
export function logicSolve(n: number, givens: number[], clues: Clue[]): number[] | null {
  const all = ((1 << (n + 1)) - 1) & ~1;
  const cand = givens.map((v) => (v ? 1 << v : all));
  const rows = Array.from({ length: n }, (_, r) => Array.from({ length: n }, (_, c) => r * n + c));
  const cols = Array.from({ length: n }, (_, c) => Array.from({ length: n }, (_, r) => r * n + c));
  const units = [...rows, ...cols];
  for (let guard = 0; guard < 400; guard++) {
    let changed = false;
    const set = (i: number, m: number) => { if (m !== cand[i]) { cand[i] = m; changed = true; } };
    // a placed seal leaves its row and column
    for (const u of units) for (const i of u) if (bits(cand[i]) === 1) for (const j of u) if (j !== i) set(j, cand[j] & ~cand[i]);
    // a seal that fits only one tag in a row or column goes there
    for (const u of units) for (let v = 1; v <= n; v++) {
      const at = u.filter((i) => cand[i] & (1 << v));
      if (at.length === 1) set(at[0], 1 << v);
    }
    // balances and routes cross out seals too light or too heavy
    for (const c of clues) {
      const pairs: [number, number][] = c.kind === 'gt' ? [[c.a, c.b]] : c.cells.slice(1).map((x, k) => [x, c.cells[k]] as [number, number]);
      for (const [hi, lo] of pairs) {
        if (!cand[hi] || !cand[lo]) return null;
        const minLo = low(cand[lo]), maxHi = high(cand[hi]);
        let m = cand[hi]; for (let v = 1; v <= minLo; v++) m &= ~(1 << v); set(hi, m);
        m = cand[lo]; for (let v = maxHi; v <= 6; v++) m &= ~(1 << v); set(lo, m);
      }
    }
    if (cand.some((m) => m === 0)) return null;
    if (!changed) break;
  }
  if (cand.some((m) => bits(m) !== 1)) return null;
  return cand.map(low);
}
