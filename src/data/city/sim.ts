// Copy of skrimfront src/lib/city (Bharat 2047 City Builder's rules), kept the same so the server can replay the daily city. Re-copy when the app rules change.
/**
 * Bharat 2047 City Builder — the rules of one city puzzle. A small square
 * map, some of it river, sea, protected green hills, flood-prone ground, old
 * homes that stay (nobody is ever moved out) or a factory. You get a short
 * list of blocks to place: homes, a school, a clinic, parks, solar roofs, a
 * metro station, a water plant, a place of worship. Every home, old or new,
 * is scored on four things:
 *   travel   — how close its school, clinic and metro are,
 *   air      — far from the factory, near parks or green hills, and on solar power when the city has solar,
 *   water    — in reach of a water plant, and not on flood-prone ground,
 *   happiness — near a park and near a place of worship.
 * Places of worship of every faith are the same block with the same score;
 * the player only picks how it looks. A city can be finished once every
 * block is placed. The best layout found by the planner is the score to
 * beat for 3 stars.
 *
 * Only whole numbers are used, at 60 steps a second, so a city plays the
 * same everywhere and the server can replay it. Every move is a short code:
 * <block><row><col> places a block (h home, s school, c clinic, p park,
 * e solar, m metro, w water plant, t place of worship), x<row><col> picks a
 * placed block back up, y finishes the city.
 */
export const FPS = 60;
export const DT = 1 / FPS;
export const MAX_FRAMES = 30 * 60 * FPS;

export const BLOCKS = ['h', 's', 'c', 'p', 'e', 'm', 'w', 't'] as const;
export type Block = (typeof BLOCKS)[number];
/** the ground: 0 open land, 1 water, 2 protected green hill, 3 flood-prone land, 4 old homes (they stay), 5 factory */
export const LAND = 0, WATER = 1, GREEN = 2, FLOOD = 3, OLD = 4, FACTORY = 5;
export type Goal = { kind: 'cat'; cat: Cat; n: number } | { kind: 'time' };
export type Cat = 'travel' | 'air' | 'water' | 'happy';
export interface CityLevel {
  id: number; part: number; seed: number;
  n: number;
  ground: number[];
  need: Partial<Record<Block, number>>;
  /** how far (steps along the streets) a water plant reaches */
  waterRange: number;
  /** the best city the planner found: the score to beat for 3 stars */
  target: number;
  par: number;
  goal: Goal;
  kind: 'normal' | 'challenge' | 'boss' | 'finale';
  look: string;
}

export interface CityState {
  f: number;
  grid: string[];
  moves: number;
  done: boolean; finished: boolean;
  /** the last move, for sounds and the rising building */
  ev: { cell: number; b: string; up: boolean } | null;
}

export function initState(l: CityLevel): CityState {
  return { f: 0, grid: l.ground.map(() => ''), moves: 0, done: false, finished: false, ev: null };
}

export const okCode = (c: string) => /^[hscpemwtx][0-9][0-9]$/.test(c) || c === 'y';
export const canBuild = (l: CityLevel, i: number) => l.ground[i] === LAND || l.ground[i] === FLOOD;
export function placedCount(l: CityLevel, grid: string[]): Partial<Record<Block, number>> {
  const o: Partial<Record<Block, number>> = {};
  for (const b of grid) if (b) o[b as Block] = (o[b as Block] ?? 0) + 1;
  return o;
}
export const leftOf = (l: CityLevel, grid: string[], b: Block) => (l.need[b] ?? 0) - (placedCount(l, grid)[b] ?? 0);
export const allPlaced = (l: CityLevel, grid: string[]) => BLOCKS.every((b) => leftOf(l, grid, b) === 0);

export function step(l: CityLevel, s: CityState, codes: string[]): void {
  if (s.done) return;
  s.ev = null;
  for (const c of codes) {
    if (!okCode(c)) continue;
    if (c === 'y') { if (allPlaced(l, s.grid)) { s.done = true; s.finished = true; } continue; }
    const r = +c[1], col = +c[2];
    if (r >= l.n || col >= l.n) continue;
    const i = r * l.n + col;
    if (c[0] === 'x') { if (s.grid[i]) { s.ev = { cell: i, b: s.grid[i], up: true }; s.grid[i] = ''; s.moves++; } continue; }
    const b = c[0] as Block;
    if (!canBuild(l, i) || s.grid[i] || leftOf(l, s.grid, b) <= 0) continue;
    s.grid[i] = b; s.moves++; s.ev = { cell: i, b, up: false };
  }
  s.f++;
  if (!s.done && s.f >= MAX_FRAMES) s.done = true;
}

export function replay(l: CityLevel, inputs: { f: number; c: string }[]): CityState {
  const s = initState(l);
  const by = new Map<number, string[]>();
  for (const i of inputs) { const a = by.get(i.f) ?? []; a.push(i.c); by.set(i.f, a); }
  const last = inputs.length ? inputs[inputs.length - 1].f : 0;
  while (!s.done && s.f <= last) step(l, s, by.get(s.f) ?? []);
  if (!s.done) s.done = true;
  return s;
}

// ---------------------------------------------------------------- scoring

export interface Scores { travel: number; air: number; water: number; happy: number; total: number; homes: number }
const man = (n: number, a: number, b: number) => { const ar = (a / n) | 0, br = (b / n) | 0, ac = a % n, bc = b % n; return (ar > br ? ar - br : br - ar) + (ac > bc ? ac - bc : bc - ac); };
const cheb = (n: number, a: number, b: number) => { const ar = (a / n) | 0, br = (b / n) | 0, ac = a % n, bc = b % n; const dr = ar > br ? ar - br : br - ar, dc = ac > bc ? ac - bc : bc - ac; return dr > dc ? dr : dc; };

/** each home's scores; homes are the new homes placed and the old homes already there */
export function homeScores(l: CityLevel, grid: string[]): { cell: number; travel: number; air: number; water: number; happy: number }[] {
  const n = l.n, at: Record<string, number[]> = {};
  grid.forEach((b, i) => { if (b) (at[b] ??= []).push(i); });
  const factories: number[] = [], greens: number[] = [];
  l.ground.forEach((g, i) => { if (g === FACTORY) factories.push(i); if (g === GREEN) greens.push(i); });
  const homes: number[] = [];
  l.ground.forEach((g, i) => { if (g === OLD || grid[i] === 'h') homes.push(i); });
  const near = (list: number[] | undefined, i: number) => { let d = 99; if (list) for (const j of list) { const x = man(n, i, j); if (x < d) d = x; } return d; };
  const out = [];
  for (const i of homes) {
    let travel = 0;
    for (const b of ['s', 'c', 'm'] as const) if (l.need[b]) { const d = near(at[b], i); travel += d < 4 ? 4 - d : 0; }
    let air = 0;
    for (const j of factories) if (cheb(n, i, j) <= 2) air -= 3;
    let green = 0;
    for (const j of at.p ?? []) if (cheb(n, i, j) <= 1) green++;
    for (const j of greens) if (cheb(n, i, j) <= 1) green++;
    air += green > 2 ? 2 : green;
    if (l.need.e && near(at.e, i) > 2) air -= 2;
    let water = 0;
    if (l.need.w) water += near(at.w, i) <= l.waterRange ? 3 : -2;
    if (l.ground[i] === FLOOD) water -= 3;
    let happy = 0;
    if (l.need.p && near(at.p, i) <= 2) happy += 2;
    if (l.need.t && near(at.t, i) <= 3) happy += 2;
    out.push({ cell: i, travel, air, water, happy });
  }
  return out;
}

export function scores(l: CityLevel, grid: string[]): Scores {
  const hs = homeScores(l, grid);
  const o: Scores = { travel: 0, air: 0, water: 0, happy: 0, total: 0, homes: hs.length };
  for (const h of hs) { o.travel += h.travel; o.air += h.air; o.water += h.water; o.happy += h.happy; }
  o.total = o.travel + o.air + o.water + o.happy;
  return o;
}

export interface Result { won: boolean; stars: number; score: number; secs: number; total: number; target: number; cats: Scores; moves: number }

export function goalMet(l: CityLevel, s: CityState): boolean {
  const g = l.goal, sc = scores(l, s.grid);
  return g.kind === 'time' ? s.f / FPS <= l.par : sc[g.cat] >= g.n;
}

export function result(l: CityLevel, s: CityState): Result {
  const sc = scores(l, s.grid), secs = Math.round(s.f / FPS);
  if (!s.finished) return { won: false, stars: 0, score: 0, secs, total: sc.total, target: l.target, cats: sc, moves: s.moves };
  const g = goalMet(l, s);
  const stars = 1 + (g ? 1 : 0) + (g && sc.total >= l.target ? 1 : 0);
  const score = Math.max(100, Math.min(3000, 600 + sc.total * 15 + (sc.total >= l.target ? 400 : 0) + Math.max(0, l.par - secs) * 2));
  return { won: true, stars, score, secs, total: sc.total, target: l.target, cats: sc, moves: s.moves };
}

// ---------------------------------------------------------------- the planner

/** a small, fixed random number maker for the planner, so it finds the same city every time */
function prng(seed: number) { let a = (seed >>> 0) || 1; return () => { a ^= a << 13; a >>>= 0; a ^= a >>> 17; a ^= a << 5; a >>>= 0; return a / 4294967296; }; }

/**
 * Finds a very good layout: a few starts, each improved by moving one block
 * at a time to any better empty spot, and by swapping two different blocks,
 * until nothing improves. The best total becomes the score to beat.
 */
const planCache = new Map<string, string[]>();
export function plan(l: CityLevel, tries = 4): string[] {
  const key = `${l.seed}|${l.n}|${l.ground.join('')}|${BLOCKS.map((b) => l.need[b] ?? 0).join(',')}|${l.waterRange}|${tries}`;
  const hit = planCache.get(key); if (hit) return hit.slice();
  const out = planFresh(l, tries);
  if (planCache.size > 200) planCache.clear();
  planCache.set(key, out.slice());
  return out;
}
function planFresh(l: CityLevel, tries: number): string[] {
  const free: number[] = []; l.ground.forEach((_, i) => { if (canBuild(l, i)) free.push(i); });
  const list: Block[] = []; for (const b of BLOCKS) for (let k = 0; k < (l.need[b] ?? 0); k++) list.push(b);
  let best: string[] = [], bestT = -1e9;
  const rnd = prng(l.seed * 7919 + l.n);
  for (let t = 0; t < tries; t++) {
    const g = l.ground.map(() => '');
    const spots = free.slice();
    for (let k = spots.length - 1; k > 0; k--) { const j = Math.floor(rnd() * (k + 1)); [spots[k], spots[j]] = [spots[j], spots[k]]; }
    list.forEach((b, k) => { g[spots[k]] = b; });
    let cur = scores(l, g).total;
    for (let pass = 0, better = true; better && pass < 30; pass++) {
      better = false;
      for (let a = 0; a < g.length; a++) {
        if (!g[a]) continue;
        for (const b of free) {
          if (a === b || g[a] === g[b]) continue;
          const x = g[a]; g[a] = g[b]; g[b] = x;
          const v = scores(l, g).total;
          if (v > cur) { cur = v; better = true; } else { g[b] = g[a]; g[a] = x; }
        }
      }
    }
    if (cur > bestT) { bestT = cur; best = g.slice(); }
  }
  return best;
}

/**
 * A careful planner: places the best layout it found, one block every half
 * second, and finishes the city. The puzzle maker keeps a city only if this
 * planner gets 3 stars, so every city can be done.
 */
export function carefulInputs(l: CityLevel, layout = plan(l)): { inputs: { f: number; c: string }[]; state: CityState } {
  const inputs: { f: number; c: string }[] = [];
  let f = 20;
  layout.forEach((b, i) => { if (b) { inputs.push({ f, c: `${b}${Math.floor(i / l.n)}${i % l.n}` }); f += 30; } });
  inputs.push({ f, c: 'y' });
  return { inputs, state: replay(l, inputs) };
}

/** Sets a city's score to beat, time to beat and goal from the planner. */
export function fitted(l: CityLevel): CityLevel | null {
  const layout = plan(l);
  const sc = scores(l, layout);
  if (sc.homes === 0) return null;
  const blocks = layout.filter(Boolean).length;
  const par = Math.ceil(blocks * 6) + 20;
  let goal: Goal = l.goal;
  if (goal.kind === 'cat') { const v = sc[goal.cat]; goal = v > 0 ? { kind: 'cat', cat: goal.cat, n: Math.max(1, Math.floor(v * 0.85)) } : { kind: 'time' }; }
  return { ...l, target: sc.total, par, goal };
}
