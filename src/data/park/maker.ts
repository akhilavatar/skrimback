// Copy of skrimfront src/lib/park (Gaadi Park Karo's rules), kept the same so the server can replay the daily spot. Re-copy when the app rules change.
/**
 * Gaadi Park Karo — the spot maker. Each spot is made from its place, its
 * number in the place and a seed, so spot 4,321 is the same for everyone and
 * 10,000 spots take no space. Spots get tighter as you go, and something new
 * arrives every 10 spots (a kind of spot, scooters, people, a cow, pillars, a
 * slope, puddles). Every 10th spot is a challenge, every 100th a boss with a
 * very tight gap. A spot is kept only if the careful driver (sim.ts) parks in
 * it with 3 stars; otherwise the next seed is tried. The server keeps a copy
 * of these rules (skrimback src/data/park/).
 */
import { hash, int, pick, rng, type Rand } from '../arcade/rng.js';
import { carefulInputs, FPS, goalMet, type Goal, type ObKind, type ParkLevel } from './sim.js';
import { buildSpot, type SpotKind } from './spots.js';
import { placeOf } from './places.js';

export const PLACE_SIZE = 1_000;
export type Thing = SpotKind | ObKind | 'slope' | 'tight';
/** what each place brings, in the order it arrives (one more every 10 spots, from spot 11) */
export function placeThings(place: number): Thing[] {
  const p = placeOf(place);
  const out: Thing[] = [];
  for (const k of p.kinds.slice(1)) out.push(k);
  for (const e of p.extras) out.push(e);
  if (p.slope) out.splice(1, 0, 'slope');
  out.push('tight');
  return out;
}
export function thingsAt(place: number, local: number): Thing[] {
  const all = placeThings(place);
  return all.slice(0, Math.min(all.length, Math.floor(Math.max(0, local - 1) / 10)));
}
export function kindOfLocal(local: number): ParkLevel['kind'] {
  return local >= PLACE_SIZE ? 'finale' : local % 100 === 0 ? 'boss' : local % 10 === 0 ? 'challenge' : 'normal';
}

const SLACK: Record<SpotKind, [number, number]> = { bay: [1.7, 0.55], nose: [2.4, 1.45], angled: [2.4, 1.45], parallel: [3.8, 2.55] };

function goalFor(r: Rand, local: number): Goal | 'moves' {
  if (local % 100 === 0) return { kind: 'neat' };
  const k = local % 4;
  return k === 0 ? { kind: 'neat' } : k === 1 ? { kind: 'time' } : k === 2 ? 'moves' : r() < 0.5 ? { kind: 'smooth' } : { kind: 'neat' };
}

/** One spot, before it is checked (null when what was placed is too close to the way in). */
export function makeSpot(place: number, local: number, seedOff = 0): ParkLevel | null {
  const r = rng(hash(`park:${place}:${local}:${seedOff}`));
  const rule = placeOf(place);
  const kind = kindOfLocal(local);
  const things = thingsAt(place, local);
  const has = (t: Thing) => things.includes(t);
  const d = Math.min(1, local / PLACE_SIZE);
  const kinds = rule.kinds.filter((k, i) => i === 0 || has(k));
  const sk = pick(r, kinds);
  // tighter as you go: a boss is as tight as the place allows
  const [easy, tight] = SLACK[sk];
  const squeeze = Math.min(1, d * (has('tight') ? 1.15 : 0.8) + (kind === 'boss' || kind === 'finale' ? 0.35 : kind === 'challenge' ? 0.12 : 0) + r() * 0.1);
  const slack = Math.round((easy - (easy - tight) * squeeze) * 100) / 100;
  const room = Math.round((2.8 - 1.6 * squeeze) * 100) / 100;
  const extras: { kind: ObKind; across: number; along: number }[] = [];
  const n = int(r, 0, Math.min(4, 1 + Math.floor(d * 4)));
  const can = rule.extras.filter((e) => has(e));
  for (let i = 0; i < n && can.length; i++) extras.push({ kind: pick(r, can), across: Math.round((r() < 0.5 ? -1 : 1) * (3.6 + r() * 4) * 10) / 10, along: Math.round((-2 + r() * 8) * 10) / 10 });
  const b = buildSpot({ kind: sk, slack, side: r() < 0.5 ? 1 : -1, lead: Math.round((3 + r() * 5) * 10) / 10, room, extras }, place * 7 + local);
  if (!b) return null;
  const g = goalFor(r, local);
  return {
    id: (place - 1) * PLACE_SIZE + local, part: place, seed: hash(`park-look:${place}:${local}`) % 100_000, ...b,
    slope: has('slope') && sk !== 'angled' ? Math.round(rule.slope * (0.6 + 0.4 * r()) * 100) / 100 : 0,
    wet: rule.wet, night: r() < rule.night, par: 60, parMoves: 1, goal: g === 'moves' ? { kind: 'moves', n: 1 } : g, kind, look: rule.look,
  };
}

/** Checks a spot and sets its time to beat; null unless the careful driver parks in it with 3 stars. */
export function checked(l: ParkLevel): ParkLevel | null {
  const { state } = carefulInputs(l);
  if (state.outcome !== 'won' || state.f > 150 * FPS) return null;
  const out: ParkLevel = { ...l, par: Math.ceil((state.f / FPS) * 1.25) + 3, parMoves: Math.max(1, state.moves) };
  if (out.goal.kind === 'moves') out.goal = { kind: 'moves', n: out.parMoves };
  return goalMet(out, state) && state.hard === 0 ? out : null;
}

export function spotAt(place: number, local: number, seedBase = 0): ParkLevel {
  for (let off = seedBase; off < seedBase + 16; off++) {
    const l = makeSpot(place, local, off);
    const c = l && checked(l);
    if (c) return c;
  }
  // a roomier spot of the same place
  for (let off = seedBase; off < seedBase + 16; off++) { const l = makeSpot(place, Math.min(local, 9), off); const c = l && checked(l); if (c) return { ...c, id: (place - 1) * PLACE_SIZE + local, kind: kindOfLocal(local) }; }
  throw new Error(`No spot ${place}:${local}`);
}
