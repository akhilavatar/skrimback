// Copy of skrimfront src/lib/city (Bharat 2047 City Builder's rules), kept the same so the server can replay the daily city. Re-copy when the app rules change.
/**
 * Bharat 2047 City Builder — the puzzle maker. Each city is made from its
 * region, its number in the region and a seed, so city 4,321 is the same
 * for everyone and 10,000 cities take no space. Cities get bigger and need
 * more as you go: a clinic, parks, a water plant, solar roofs, a metro
 * station, a place of worship, more homes; and each region adds its own
 * ground: a river with flood-prone banks, the sea, dry land where water
 * plants reach less far, green hills that stay green, old homes that stay
 * where they are, a factory, an island. Something new arrives every 10
 * cities. Every 10th is a challenge, every 100th a boss. The planner (sim.ts)
 * finds the score to beat, and a city is kept only if the planner's own
 * city gets 3 stars. The server keeps a copy of these rules (skrimback
 * src/data/city/).
 */
import { hash, rng, type Rand } from '../arcade/rng.js';
import { carefulInputs, fitted, result, WATER, GREEN, FLOOD, OLD, FACTORY, LAND, type Block, type CityLevel, type Goal } from './sim.js';
import { regionOf } from './regions.js';

export const PLACE_SIZE = 1_000;
export type Thing = 'clinic' | 'park' | 'water' | 'solar' | 'metro' | 'worship' | 'more' | 'bigger' | 'river' | 'sea' | 'dry' | 'hills' | 'old' | 'factory' | 'island' | 'crowd';
const REGION_THINGS: Thing[][] = [
  ['clinic', 'park', 'more', 'water', 'solar', 'worship', 'metro', 'bigger'],
  ['river', 'clinic', 'park', 'water', 'more', 'worship', 'solar', 'bigger'],
  ['sea', 'clinic', 'park', 'water', 'more', 'solar', 'worship', 'bigger'],
  ['dry', 'clinic', 'park', 'more', 'solar', 'worship', 'metro', 'bigger'],
  ['hills', 'clinic', 'park', 'water', 'more', 'worship', 'solar', 'bigger'],
  ['old', 'clinic', 'park', 'worship', 'water', 'more', 'metro', 'bigger'],
  ['factory', 'clinic', 'park', 'solar', 'water', 'more', 'worship', 'bigger'],
  ['island', 'clinic', 'park', 'water', 'solar', 'more', 'worship', 'bigger'],
  ['metro', 'crowd', 'clinic', 'park', 'water', 'solar', 'worship', 'bigger'],
  ['river', 'old', 'factory', 'hills', 'metro', 'clinic', 'park', 'water', 'solar', 'worship', 'crowd', 'bigger'],
];
export function thingsAt(region: number, local: number): Thing[] {
  const all = REGION_THINGS[(region - 1) % 10];
  return all.slice(0, Math.min(all.length, Math.floor(Math.max(0, local - 1) / 10)));
}
export function kindOfLocal(local: number): CityLevel['kind'] {
  return local >= PLACE_SIZE ? 'finale' : local % 100 === 0 ? 'boss' : local % 10 === 0 ? 'challenge' : 'normal';
}

const int = (r: Rand, a: number, b: number) => a + Math.floor(r() * (b - a + 1));

export function makeCity(region: number, local: number, seedOff = 0): CityLevel {
  const seed = hash(`city:${region}:${local}:${seedOff}`);
  const r = rng(seed ^ 0x5bd1e995);
  const kind = kindOfLocal(local);
  const has = (t: Thing) => thingsAt(region, local).includes(t);
  const d = Math.min(1, local / PLACE_SIZE);
  const hard = Math.min(1, d + (kind === 'boss' || kind === 'finale' ? 0.3 : kind === 'challenge' ? 0.1 : 0) + r() * 0.1);
  const n = Math.min(9, 4 + Math.round(hard * 2) + (has('bigger') ? 1 + Math.round(hard) : 0) + (has('island') ? 1 : 0));
  const g: number[] = new Array(n * n).fill(LAND);
  const at = (row: number, col: number) => row * n + col;
  if (has('river')) {
    const across = r() < 0.5, k = int(r, 1, n - 2);
    for (let j = 0; j < n; j++) { const i = across ? at(k, j) : at(j, k); g[i] = WATER; }
    for (let j = 0; j < n; j++) for (const dk of [-1, 1]) { const kk = k + dk; if (kk < 0 || kk >= n) continue; const i = across ? at(kk, j) : at(j, kk); if (g[i] === LAND && r() < 0.7) g[i] = FLOOD; }
  }
  if (has('sea')) { for (let j = 0; j < n; j++) { g[at(0, j)] = WATER; if (r() < 0.6) g[at(1, j)] = FLOOD; } }
  if (has('island')) for (let j = 0; j < n; j++) { for (const i of [at(0, j), at(n - 1, j), at(j, 0), at(j, n - 1)]) g[i] = WATER; }
  const freeLand = () => g.map((v, i) => (v === LAND ? i : -1)).filter((i) => i >= 0);
  const sprinkle = (v: number, count: number) => { for (let k = 0; k < count; k++) { const f = freeLand(); if (f.length < 6) return; g[f[Math.floor(r() * f.length)]] = v; } };
  if (has('hills')) sprinkle(GREEN, 1 + Math.round(hard * 3));
  if (has('old')) sprinkle(OLD, 1 + Math.round(hard * 3));
  if (has('factory')) { const edge = [at(n - 1, int(r, 0, n - 1)), at(int(r, 0, n - 1), n - 1)].filter((i) => g[i] === LAND); if (edge.length) g[edge[0]] = FACTORY; if (hard > 0.6 && edge.length > 1) g[edge[1]] = FACTORY; }
  const free = g.filter((v) => v === LAND || v === FLOOD).length;
  const big = n >= 7;
  const need: Partial<Record<Block, number>> = { s: big ? 2 : 1 };
  if (has('clinic')) need.c = 1;
  if (has('park')) need.p = 1 + (n >= 6 ? 1 : 0);
  if (has('water') || has('dry')) need.w = 1 + (big || has('dry') ? 1 : 0);
  if (has('solar')) need.e = 1 + (big ? 1 : 0);
  if (has('metro')) need.m = 1;
  if (has('worship')) need.t = 1;
  const others = Object.values(need).reduce((a, b) => a + (b ?? 0), 0);
  const share = has('crowd') ? 0.42 : has('more') ? 0.34 : 0.24;
  need.h = Math.max(2, Math.min(free - others - 1, Math.round(free * share)));
  const cats: Goal[] = [{ kind: 'cat', cat: 'travel', n: 0 }, { kind: 'cat', cat: 'happy', n: 0 }, { kind: 'time' }];
  if (need.w) cats.push({ kind: 'cat', cat: 'water', n: 0 });
  if (need.e || g.includes(FACTORY) || need.p) cats.push({ kind: 'cat', cat: 'air', n: 0 });
  const goal = kind === 'boss' || kind === 'finale' ? { kind: 'time' as const } : cats[Math.floor(r() * cats.length)];
  return {
    id: (region - 1) * PLACE_SIZE + local, part: region, seed: seed % 100_000, n, ground: g, need,
    waterRange: has('dry') ? 2 : 3, target: 0, par: 60, goal, kind, look: regionOf(region).look,
  };
}

/** Checks a city and sets its score to beat and goal; null unless the planner's own city gets 3 stars. */
export function checked(l: CityLevel): CityLevel | null {
  const f = fitted(l);
  if (!f) return null;
  const { state } = carefulInputs(f);
  return result(f, state).stars === 3 ? f : null;
}

export function cityAt(region: number, local: number, seedBase = 0): CityLevel {
  for (let off = seedBase; off < seedBase + 12; off++) { const c = checked(makeCity(region, local, off)); if (c) return c; }
  for (let off = seedBase; off < seedBase + 12; off++) { const c = checked(makeCity(region, Math.min(local, 9), off)); if (c) return { ...c, id: (region - 1) * PLACE_SIZE + local, kind: kindOfLocal(local) }; }
  throw new Error(`No city ${region}:${local}`);
}
