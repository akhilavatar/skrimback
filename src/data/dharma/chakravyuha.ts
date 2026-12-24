/**
 * Dharmakshetra — Chakravyuha: break into the seven-ring battle formation.
 *
 * THE SAME FILE is kept on the server (skrimback src/data/dharma/chakravyuha.ts),
 * which checks every daily result with it, so the leaderboard is fair. Change
 * both together.
 *
 * The formation is 7 rings of 12 places. A place holds a foot soldier
 * (strength 1), a chariot (2), an elephant (3), or nobody (a gap). After
 * every move each ring turns by its own step, and you turn with the ring you
 * stand in. You start outside the formation and must reach the middle.
 * Moves (one letter each, for the server):
 *   i  step in to the next ring, if the place in front is a gap (1 move);
 *      a foot soldier there is pushed aside (2 moves); a chariot or an
 *      elephant blocks the way
 *   l  step one place to the left in your ring (to a gap; outside: free)
 *   r  step one place to the right
 *   w  wait for the rings to turn
 * Fewer moves is better. Nobody is hurt: soldiers pushed aside step back.
 */
export const RINGS = 7, PLACES = 12, MAX_MOVES = 80;
export type Move = 'i' | 'l' | 'r' | 'w';
export interface Formation { day: string; guards: number[][]; turn: number[] }
export interface Pos { ring: number; at: number; t: number }

function rng(seed: number) { let a = seed >>> 0; return () => { a = (a + 0x6d2b79f5) >>> 0; let t = a; t = Math.imul(t ^ (t >>> 15), t | 1); t ^= t + Math.imul(t ^ (t >>> 7), t | 61); return ((t ^ (t >>> 14)) >>> 0) / 4294967296; }; }
function hash(s: string) { let h = 2166136261; for (let i = 0; i < s.length; i++) h = Math.imul(h ^ s.charCodeAt(i), 16777619); return h >>> 0; }
const mod = (x: number, m: number) => ((x % m) + m) % m;

/** Who stands at an absolute place of a ring after t moves of turning. */
export function guardAt(f: Formation, ring: number, at: number, t: number): number {
  return f.guards[ring][mod(at - f.turn[ring] * t, PLACES)];
}

/** One move; null if the move isn't allowed. */
export function play(f: Formation, p: Pos, m: Move): Pos | null {
  let { ring, at } = p;
  let cost = 1;
  if (ring >= RINGS) return null;
  if (m === 'i') {
    const g = ring + 1 < RINGS ? guardAt(f, ring + 1, at, p.t) : 0;
    if (g >= 2) return null;
    if (g === 1) cost = 2;
    ring++;
  } else if (m === 'l' || m === 'r') {
    const to = mod(at + (m === 'l' ? -1 : 1), PLACES);
    if (ring >= 0 && guardAt(f, ring, to, p.t) !== 0) return null;
    at = to;
  } else if (m !== 'w') return null;
  // the rings turn; you turn with the ring you stand in (not outside, not in the middle)
  if (ring >= 0 && ring < RINGS) at = mod(at + f.turn[ring] * cost, PLACES);
  return { ring, at, t: p.t + cost };
}

/** Plays a whole move string; returns the moves used and whether the middle was reached. */
export function run(f: Formation, moves: string): { ok: boolean; moves: number; pos: Pos } {
  let p: Pos = { ring: -1, at: 0, t: 0 };
  for (const c of moves) {
    const n = play(f, p, c as Move);
    if (!n || n.t > MAX_MOVES) return { ok: false, moves: p.t, pos: p };
    p = n;
    if (p.ring >= RINGS) return { ok: true, moves: p.t, pos: p };
  }
  return { ok: false, moves: p.t, pos: p };
}

/** The fewest moves to the middle (a search over every position and time), with one best path. */
export function solve(f: Formation): { moves: number; path: string } | null {
  const key = (p: Pos) => `${p.ring},${p.at},${p.t}`;
  let layer: { p: Pos; path: string }[] = [{ p: { ring: -1, at: 0, t: 0 }, path: '' }];
  const seen = new Set<string>([key(layer[0].p)]);
  // breadth by moves used (t); costs are 1 or 2, so keep a bucket per t
  const buckets = new Map<number, { p: Pos; path: string }[]>([[0, layer]]);
  for (let t = 0; t <= MAX_MOVES; t++) {
    layer = buckets.get(t) ?? [];
    for (const { p, path } of layer) {
      for (const m of ['i', 'l', 'r', 'w'] as Move[]) {
        const n = play(f, p, m);
        if (!n) continue;
        if (n.ring >= RINGS) return { moves: n.t, path: path + m };
        if (n.t > MAX_MOVES) continue;
        // outside the formation only the place matters for the next step, but time matters for the turning
        const k = key(n);
        if (seen.has(k)) continue;
        seen.add(k);
        const b = buckets.get(n.t) ?? []; b.push({ p: n, path: path + m }); buckets.set(n.t, b);
      }
    }
  }
  return null;
}

/** The formation for an India date: the same for everyone that day, and always possible (18 to 40 moves). */
export function formationFor(day: string): Formation {
  for (let k = 0; k < 50; k++) {
    const r = rng(hash(`chakravyuha-${day}-${k}`));
    const turn = Array.from({ length: RINGS }, (_, i) => { const s = 1 + Math.floor(r() * 2); return (i % 2 ? -1 : 1) * s * (r() < 0.25 ? 0 : 1) || (i % 2 ? -1 : 1); });
    const guards = Array.from({ length: RINGS }, (_, ring) => Array.from({ length: PLACES }, () => {
      const busy = 0.62 + ring * 0.04;
      if (r() > busy) return 0;
      const x = r();
      return x < 0.32 - ring * 0.02 ? 1 : x < 0.78 ? 2 : 3;
    }));
    // every ring keeps at least two gaps
    for (const g of guards) { let gaps = g.filter((x) => x === 0).length; for (let i = 0; gaps < 2 && i < PLACES; i += 5) if (g[i] !== 0) { g[i] = 0; gaps++; } }
    const f: Formation = { day, guards, turn };
    const s = solve(f);
    if (s && s.moves >= 18 && s.moves <= 40) return f;
  }
  // never seen: an easy formation
  return { day, guards: Array.from({ length: RINGS }, () => Array.from({ length: PLACES }, (_, i) => (i % 3 === 0 ? 0 : 1))), turn: [1, -1, 1, -1, 1, -1, 1] };
}

/** Score for a solve: 1,000 for the fewest possible moves, 25 less for each move more, never below 100. */
export function chakraScore(moves: number, best: number): number {
  return Math.max(100, 1000 - 25 * Math.max(0, moves - best));
}
