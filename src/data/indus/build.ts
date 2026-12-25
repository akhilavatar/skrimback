// Copy of skrimfront src/lib/indus (Indus Seal Decoder's rules), kept the same so the server can replay the daily puzzle. Re-copy when the app rules change.
/**
 * Indus Seal Decoder — builds one puzzle from a seed and a short plan: the
 * board's size, how many balances and trade routes, and how many tags to
 * leave empty. It starts from a filled board, adds clues that the answer
 * keeps, then empties tags one by one while the logic solver (solve.ts) can
 * still finish it. The same seed and plan always make the same puzzle.
 */
import { rng, shuffle, type Rand } from '../arcade/rng.js';
import { logicSolve } from './solve.js';
import type { Clue, IndusLevel, Goal } from './sim.js';

export interface PuzzlePlan { n: number; gt: number; routes: number; empty: number; seals?: number[] }

export function latin(r: Rand, n: number): number[] {
  const rowP = shuffle(r, Array.from({ length: n }, (_, i) => i));
  const colP = shuffle(r, Array.from({ length: n }, (_, i) => i));
  const symP = shuffle(r, Array.from({ length: n }, (_, i) => i + 1));
  const g = new Array<number>(n * n);
  for (let i = 0; i < n; i++) for (let j = 0; j < n; j++) g[rowP[i] * n + colP[j]] = symP[(i + j) % n];
  return g;
}

const nbrs = (n: number, i: number) => {
  const r = Math.floor(i / n), c = i % n, out: number[] = [];
  if (c + 1 < n) out.push(i + 1); if (c > 0) out.push(i - 1); if (r + 1 < n) out.push(i + n); if (r > 0) out.push(i - n);
  return out;
};

export function makeClues(r: Rand, n: number, sol: number[], gt: number, routes: number): Clue[] {
  const out: Clue[] = [];
  const used = new Set<string>();
  for (let k = 0; k < gt * 4 && out.filter((c) => c.kind === 'gt').length < gt; k++) {
    const a = Math.floor(r() * n * n), ns = nbrs(n, a), b = ns[Math.floor(r() * ns.length)];
    const key = a < b ? `${a}-${b}` : `${b}-${a}`;
    if (used.has(key)) continue;
    used.add(key);
    out.push(sol[a] > sol[b] ? { kind: 'gt', a, b } : { kind: 'gt', a: b, b: a });
  }
  for (let k = 0; k < routes * 8 && out.filter((c) => c.kind === 'route').length < routes; k++) {
    // walk from a low seal to higher ones next to it
    let at = Math.floor(r() * n * n);
    const cells = [at];
    for (let len = 0; len < 3; len++) {
      const up = nbrs(n, at).filter((x) => sol[x] > sol[at] && !cells.includes(x));
      if (!up.length) break;
      at = up[Math.floor(r() * up.length)]; cells.push(at);
    }
    if (cells.length >= 3 && !cells.some((x) => out.some((c) => c.kind === 'route' && c.cells.includes(x)))) out.push({ kind: 'route', cells });
  }
  return out;
}

export function buildPuzzle(seed: number, p: PuzzlePlan): { givens: number[]; solution: number[]; clues: Clue[] } | null {
  const r = rng(seed);
  const n = p.n, sol = latin(r, n);
  const clues = makeClues(r, n, sol, p.gt, p.routes);
  const givens = [...sol];
  let empty = 0;
  for (const i of shuffle(r, Array.from({ length: n * n }, (_, k) => k))) {
    if (empty >= p.empty) break;
    const keep = givens[i]; givens[i] = 0;
    const got = logicSolve(n, givens, clues);
    if (got && got.every((v, k) => v === sol[k])) empty++; else givens[i] = keep;
  }
  return empty >= Math.min(p.empty, n * n - 1) * 0.85 ? { givens, solution: sol, clues } : null;
}

export function puzzle(id: number, part: number, seed: number, p: PuzzlePlan, goal: Goal, o: Partial<IndusLevel> = {}): IndusLevel | null {
  const b = buildPuzzle(seed, p);
  if (!b) return null;
  const empties = b.givens.filter((v) => !v).length;
  return { id, part, seed, n: p.n, ...b, seals: (p.seals ?? [0, 1, 2, 3, 4, 5]).slice(0, p.n), par: Math.ceil(15 + empties * (4 + p.n) + b.clues.length * 2), goal, kind: 'normal', ...o };
}
