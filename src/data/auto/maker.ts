// Copy of skrimfront src/lib/auto (Auto Wala's rules), kept the same so the server can replay the daily shift. Re-copy when the app rules change.
/**
 * Auto Wala — the trip maker. Each shift is made from its city, its number
 * in the city and a seed, so shift 4,321 is the same for everyone and 10,000
 * shifts take no space. Something new arrives every 10 shifts (signals,
 * zebra crossings, cows, slow carts, potholes, buses, rain, night); shifts
 * grow from one trip to three (four for a city's finale). Every 10th shift
 * is a challenge, every 100th a boss. A shift is kept only if a careful
 * driver (lib/auto/sim.ts) takes the fair way every trip, gets everyone there
 * on time with no jolts and meets the shift's goal, and only if every longer
 * way can be driven too; otherwise the next seed is tried. The server keeps
 * a copy of these rules (skrimback src/data/auto/).
 */
import { hash, int, pick, rng, type Rand } from '../arcade/rng.js';
import { carefulInputs as roadCareful, FPS, type Ahead, type Bump, type Standing } from '../road/sim.js';
import type { Seg } from '../road/track.js';
import { corner, kmh, makeWay, st, type WayPlan } from './ways.js';
import { carefulInputs, goalMet, type AutoGoal, type AutoLevel, type Trip, type Who } from './sim.js';
import { cityOf } from './routes.js';

export const CITY_SIZE = 1_000;
export type Thing = 'signal' | 'zebra' | 'cow' | 'cart' | 'pothole' | 'bus' | 'rain' | 'night';
export const CITY_THINGS: Thing[][] = [
  ['signal', 'zebra', 'pothole', 'cow', 'cart', 'bus'],
  ['zebra', 'cow', 'cart', 'signal', 'pothole', 'bus'],
  ['signal', 'zebra', 'bus', 'pothole', 'cow', 'cart'],
  ['cart', 'zebra', 'pothole', 'cow', 'signal', 'bus'],
  ['bus', 'signal', 'pothole', 'zebra', 'cart', 'cow'],
  ['rain', 'pothole', 'signal', 'zebra', 'bus', 'cow', 'cart'],
  ['signal', 'pothole', 'zebra', 'cow', 'cart', 'bus'],
  ['signal', 'bus', 'zebra', 'pothole', 'cart', 'cow', 'night'],
  ['night', 'signal', 'zebra', 'bus', 'pothole', 'cow', 'cart'],
  ['signal', 'zebra', 'bus', 'pothole', 'cart', 'cow', 'rain', 'night'],
];
export function thingsAt(city: number, local: number): Thing[] {
  const all = CITY_THINGS[city - 1];
  return all.slice(0, Math.min(all.length, Math.floor(Math.max(0, local - 1) / 10)));
}
export function kindOfLocal(local: number): AutoLevel['kind'] {
  return local >= CITY_SIZE ? 'finale' : local % 100 === 0 ? 'boss' : local % 10 === 0 ? 'challenge' : 'normal';
}
const WHO: Who[] = ['student', 'aunty', 'tourist', 'family', 'grandpa', 'office', 'nurse', 'vendor'];

/** One way: straights joined by corners, with things on the straights. */
function plan(r: Rand, city: number, has: (t: Thing) => boolean, corners: number, stretch: number, wet: boolean, night: boolean, quiet: boolean): WayPlan {
  const c = cityOf(city);
  const segs: Seg[] = [];
  const straights: [number, number][] = [];
  let at = 0;
  for (let i = 0; i <= corners; i++) {
    const len = Math.round((70 + r() * 130) * stretch) + (i === 0 ? 60 : 0) + (i === corners ? 40 : 0);
    const g = city === 7 && i > 0 ? Math.round((r() < 0.5 ? -1 : 1) * (0.3 + r() * 0.3) * 100) / 100 : 0;
    segs.push(st(len, g)); straights.push([at, at + len]); at += len;
    if (i < corners) { const cs = corner(r() < 0.5 ? 1 : -1, int(r, 12, 18)); segs.push(cs); at += cs.len; }
  }
  const total = at;
  const taken: number[] = [70];
  const spot = (gap: number, near?: 'end'): number | null => {
    for (let k = 0; k < 10; k++) {
      const [a, b] = pick(r, straights);
      if (b - a < 60) continue;
      const x = near === 'end' ? Math.round(b - 18) : Math.round(a + 20 + r() * (b - a - 40));
      if (x > 75 && x < total - 50 && taken.every((y) => Math.abs(y - x) > gap)) { taken.push(x); return x; }
    }
    return null;
  };
  const p: WayPlan = { segs, signals: [], zebras: [], standing: [], bumps: [], ahead: [], oncoming: [], wet, night };
  if (has('signal') && !quiet) for (let i = 0; i < corners + 1; i++) if (r() < c.signals) { const x = spot(40, 'end'); if (x !== null) p.signals!.push({ x, red: r() < 0.6 }); }
  if (has('zebra')) for (let i = 0; i < 2; i++) if (r() < c.zebras) { const x = spot(45); if (x !== null) p.zebras!.push({ x, wait: int(r, 2, 4) }); }
  if (has('cow') && r() < c.cows) { const x = spot(45); if (x !== null) p.standing!.push({ x, d: pick(r, [-1.8, -2.7]), kind: 'cow' } as Standing); }
  if (has('pothole')) for (let i = 0; i < 3; i++) if (r() < c.potholes) { const x = spot(30); if (x !== null) p.bumps!.push({ x, d: pick(r, [-1.75, -1.2, -2.3]), kind: wet ? 'puddle' : 'pothole' } as Bump); }
  if (has('cart') && r() < c.carts) {
    const [a, b] = straights[0];
    if (b - a > 160) p.ahead!.push({ p0: 85, v: Math.round((3.5 + r() * 1.5) * 10) / 10, end: Math.min(b - 20, 85 + int(r, 90, 160)), kind: 'cart' } as Ahead);
  }
  if (has('bus') && r() < c.buses) { const x = spot(30); if (x !== null) p.oncoming!.push({ x, v: Math.round((8 + r() * 3) * 10) / 10, kind: 'bus' }); }
  // a cow or a pothole never sits where a slow cart is crawling
  if (p.ahead!.length) { const a = p.ahead![0]; p.standing = p.standing!.filter((x) => x.x > a.end + 30); }
  return p;
}

function goalFor(r: Rand, local: number, potholes: boolean): AutoGoal {
  if (local % 100 === 0) return { kind: 'happy' };
  const k = local % 4;
  return k === 0 ? { kind: 'fair' } : k === 1 ? { kind: 'time' } : k === 2 && potholes ? { kind: 'gentle' } : r() < 0.5 ? { kind: 'happy' } : { kind: 'fair' };
}

/** One shift, before it is checked. */
export function makeShift(city: number, local: number, seedOff = 0): AutoLevel {
  const r = rng(hash(`auto:${city}:${local}:${seedOff}`));
  const c = cityOf(city);
  const kind = kindOfLocal(local);
  const things = thingsAt(city, local);
  const has = (t: Thing) => things.includes(t);
  const d = Math.min(1, local / CITY_SIZE);
  const wet = c.wet || (has('rain') && r() < 0.4);
  const night = r() < c.night || (has('night') && r() < 0.4);
  let n = local < 21 ? 1 : local < 101 ? 2 : 2 + (r() < 0.3 + d * 0.4 ? 1 : 0);
  if (kind === 'boss') n = 3; else if (kind === 'finale') n = 4; else if (kind === 'challenge') n = Math.min(3, n + 1);
  const trips: Trip[] = [];
  let potholes = false;
  const id = (city - 1) * CITY_SIZE + local;
  for (let i = 0; i < n; i++) {
    const corners = int(r, 1, 2 + Math.floor(d * 2));
    // the longer way: more corners and more street, but sometimes no signals at all
    const fairP = plan(r, city, has, corners, 1, wet, night, false);
    const longP = plan(r, city, has, corners + int(r, 1, 2), 1.25 + r() * 0.35, wet, night, r() < 0.5);
    const top = kmh(c.top);
    const a = { ...makeWay(id * 10 + i, city, fairP), top }, b = { ...makeWay(id * 10 + i + 5, city, longP), top };
    if (fairP.bumps!.length) potholes = true;
    const secs = roadCareful(a).state.f / FPS;
    const fairFirst = r() < 0.5;
    trips.push({ who: pick(r, WHO), ways: fairFirst ? [a, b] : [b, a], fair: fairFirst ? 0 : 1, patience: Math.ceil(secs * (1.4 - d * 0.15)) + 3 });
  }
  return { id, part: city, seed: hash(`auto-look:${city}:${local}`) % 100_000, trips, par: 60, goal: goalFor(r, local, potholes), kind, wet, night };
}

/** Checks a shift and sets its time to beat; null if a careful driver can't do it perfectly, or a longer way can't be driven. */
export function checked(l: AutoLevel): AutoLevel | null {
  const { state } = carefulInputs(l);
  if (state.outcome !== 'won' || state.f > (l.kind === 'finale' ? 420 : 330) * FPS) return null;
  if (!state.trips.every((x) => x.onTime && x.fair && x.jolts === 0)) return null;
  for (const t of l.trips) if (roadCareful(t.ways[1 - t.fair]).state.outcome !== 'won') return null;
  const out = { ...l, par: Math.ceil((state.f / FPS) * 1.1) + 3 };
  return goalMet(out, state) ? out : null;
}

export function shiftAt(city: number, local: number, seedBase = 0): AutoLevel {
  for (let off = seedBase; off < seedBase + 12; off++) {
    const l = checked(makeShift(city, local, off));
    if (l) return l;
  }
  // a plainer shift: one quiet trip
  const plain = makeShift(city, Math.min(local, 9), seedBase);
  return checked(plain) ?? { ...plain, par: 300 };
}
