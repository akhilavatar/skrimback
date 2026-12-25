// Copy of skrimfront src/lib/indus (Indus Seal Decoder's rules), kept the same so the server can replay the daily puzzle. Re-copy when the app rules change.
/**
 * Indus Seal Decoder — the puzzle maker. Each puzzle is made from its world,
 * its number in the world and a seed, so puzzle 4,321 is the same for
 * everyone and 10,000 puzzles take no space. Puzzles grow as you go: bigger
 * boards, fewer stamped tags, more balances and trade routes. Something new
 * arrives every 10 puzzles. Every 10th is a challenge, every 100th a boss
 * board. A puzzle is kept only if the logic solver (solve.ts) finishes it
 * without a guess, so it has exactly one answer. The server keeps a copy of
 * these rules (skrimback src/data/indus/).
 */
import { hash, rng } from '../arcade/rng.js';
import { carefulInputs, result, type Goal, type IndusLevel } from './sim.js';
import { puzzle } from './build.js';
import { worldOf } from './worlds.js';

export const PLACE_SIZE = 1_000;
export type Thing = 'balance' | 'route' | 'bigger' | 'biggest' | 'fewer';
export function worldThings(world: number): Thing[] {
  const w = worldOf(world);
  const out: Thing[] = [];
  if (w.gt) out.push('balance');
  if (w.routes) out.push('route');
  if (w.sizes[1] >= 5) out.push('bigger');
  if (w.sizes[1] >= 6) out.push('biggest');
  out.push('fewer');
  return out;
}
export function thingsAt(world: number, local: number): Thing[] {
  const all = worldThings(world);
  return all.slice(0, Math.min(all.length, Math.floor(Math.max(0, local - 1) / 10)));
}
export function kindOfLocal(local: number): IndusLevel['kind'] {
  return local >= PLACE_SIZE ? 'finale' : local % 100 === 0 ? 'boss' : local % 10 === 0 ? 'challenge' : 'normal';
}

export function makePuzzle(world: number, local: number, seedOff = 0): IndusLevel | null {
  const seed = hash(`indus:${world}:${local}:${seedOff}`);
  const r = rng(seed ^ 0x2545f491);
  const w = worldOf(world);
  const kind = kindOfLocal(local);
  const things = thingsAt(world, local);
  const has = (t: Thing) => things.includes(t);
  const d = Math.min(1, local / PLACE_SIZE);
  const hard = Math.min(1, d + (kind === 'boss' || kind === 'finale' ? 0.35 : kind === 'challenge' ? 0.12 : 0) + r() * 0.1);
  const n = has('biggest') && hard > 0.55 ? 6 : has('bigger') && hard > 0.25 ? Math.max(5, w.sizes[0]) : Math.min(w.sizes[0], 4 + (world > 3 ? 1 : 0));
  const gt = has('balance') ? Math.round(w.gt * (1 + hard * 4) * (n / 4)) : 0;
  const routes = has('route') ? Math.round(w.routes * (1 + hard * 2)) : 0;
  const share = 0.45 + (has('fewer') ? 0.3 : 0.18) * hard;
  const empty = Math.round(n * n * share);
  const goals: Goal[] = [{ kind: 'nohint' }, { kind: 'time' }, { kind: 'clean' }];
  const goal = kind === 'boss' || kind === 'finale' ? { kind: 'nohint' as const } : goals[Math.floor(r() * 3)];
  return puzzle((world - 1) * PLACE_SIZE + local, world, seed % 100_000, { n, gt, routes, empty, seals: w.seals }, goal, { kind });
}

/** Keeps a puzzle only if a careful solver gets 3 stars (the builder already proved logic alone finds its one answer). */
export function checked(l: IndusLevel | null): IndusLevel | null {
  if (!l) return null;
  return result(l, carefulInputs(l).state).stars === 3 ? l : null;
}

export function puzzleAt(world: number, local: number, seedBase = 0): IndusLevel {
  for (let off = seedBase; off < seedBase + 24; off++) { const c = checked(makePuzzle(world, local, off)); if (c) return c; }
  for (let off = seedBase; off < seedBase + 24; off++) { const c = checked(makePuzzle(world, Math.min(local, 9), off)); if (c) return { ...c, id: (world - 1) * PLACE_SIZE + local, kind: kindOfLocal(local) }; }
  throw new Error(`No puzzle ${world}:${local}`);
}
