// Copy of skrimfront src/lib/ghat (Ghat Road Rider's rules), kept the same so the server can replay the daily ride. Re-copy when the app rules change.
/**
 * Ghat Road Rider — the road maker. Each ride is made from its route, its
 * number in the route and a seed, so ride 4,321 is the same for everyone and
 * 10,000 rides take no space. Something new arrives every 10 rides (a blind
 * bend, a bus coming down, potholes, a slow tractor, a cow, goats crossing,
 * hairpins …); every 10th ride is a challenge, every 100th a boss (longer,
 * with more of everything) and ride 1,000 is the route's finale. A ride is
 * kept only if the careful rider (lib/road/sim.ts) gets through it keeping
 * left, with no jolts and nothing risky; otherwise the next seed is tried.
 * The server keeps a copy of these rules (skrimback src/data/ride/).
 */
import { hash, int, pick, rng, type Rand } from '../arcade/rng.js';
import { carefulInputs, FPS, goalMet, leftPct, type Ahead, type Bump, type Goal, type RoadLevel, type Standing } from '../road/sim.js';
import { timed, type TimedPlan } from '../road/place.js';
import type { Seg } from '../road/track.js';
import { routeOf } from './routes.js';

export const ROUTE_SIZE = 1_000;
export type Thing = 'blind' | 'bus' | 'bump' | 'slow' | 'cow' | 'cross' | 'hairpin' | 'mist' | 'night';
/** what each route brings, in the order it arrives (one more every 10 rides, from ride 11) */
export const ROUTE_THINGS: Thing[][] = [
  ['blind', 'bus', 'bump', 'slow', 'cow', 'cross'],
  ['cow', 'slow', 'blind', 'bus', 'bump', 'cross', 'hairpin'],
  ['blind', 'bus', 'hairpin', 'bump', 'slow', 'cross', 'cow'],
  ['cross', 'cow', 'blind', 'bus', 'night', 'bump', 'slow'],
  ['bump', 'slow', 'cow', 'blind', 'bus', 'cross', 'night'],
  ['bump', 'blind', 'bus', 'mist', 'cow', 'slow', 'cross', 'hairpin'],
  ['slow', 'cross', 'bump', 'blind', 'bus', 'night', 'cow', 'hairpin'],
  ['bump', 'blind', 'cow', 'bus', 'slow', 'cross', 'night', 'hairpin'],
  ['bump', 'blind', 'bus', 'mist', 'cow', 'slow', 'cross', 'hairpin'],
  ['blind', 'bus', 'hairpin', 'bump', 'mist', 'slow', 'cow', 'cross', 'night'],
];

export function thingsAt(route: number, local: number): Thing[] {
  const all = ROUTE_THINGS[route - 1];
  const n = Math.min(all.length, Math.floor(Math.max(0, local - 1) / 10));
  return all.slice(0, n);
}

export function kindOfLocal(local: number): RoadLevel['kind'] {
  return local >= ROUTE_SIZE ? 'finale' : local % 100 === 0 ? 'boss' : local % 10 === 0 ? 'challenge' : 'normal';
}

const kmh = (k: number) => Math.round((k / 3.6) * 100) / 100;
const round3 = (x: number) => Math.round(x * 1000) / 1000;

function goalFor(r: Rand, local: number, d: number, bumps: number): Goal {
  if (local % 100 === 0) return { kind: 'left', pct: 95 };
  const k = local % 4;
  if (k === 0) return { kind: 'left', pct: 90 + Math.floor(d * 6) };
  if (k === 1) return { kind: 'time' };
  if (k === 2 && bumps) return { kind: 'smooth' };
  return r() < 0.7 ? { kind: 'safe' } : { kind: 'left', pct: 92 };
}

/** One ride, before it is checked. */
export function makeRide(route: number, local: number, seedOff = 0): RoadLevel {
  const r = rng(hash(`ride:${route}:${local}:${seedOff}`));
  const rule = routeOf(route);
  const d = Math.min(1, local / ROUTE_SIZE);
  const kind = kindOfLocal(local);
  const things = thingsAt(route, local);
  const has = (t: Thing) => things.includes(t);
  // slippery and twisty routes are slower, so their rides are shorter
  let len = (600 + Math.min(1_400, local * 2.2)) * Math.sqrt(rule.grip / 6) * (1 - rule.hair);
  if (kind === 'challenge') len *= 1.1; else if (kind === 'boss') len *= 1.3; else if (kind === 'finale') len *= 1.45;
  const rLo = rule.rMin + (1 - d) * 35 * (route === 1 ? 1 : 0.5);
  const slope = rule.climb * Math.min(1, local / 30);

  // the road: straights and bends, uphill first and then down
  const segs: Seg[] = [{ len: 60, k: 0, g: 0 }];
  const straights: [number, number][] = [];
  const blinds: [number, number][] = [];
  let at = 60, dir = r() < 0.5 ? 1 : -1;
  while (at < len - 80) {
    const u = at / len;
    const g = round3(u < 0.65 ? -slope * (0.4 + 0.6 * r()) : slope * (0.3 + 0.5 * r()));
    if (r() < 0.42) {
      const sl = int(r, 40, 160);
      segs.push({ len: sl, k: 0, g }); straights.push([at, at + sl]); at += sl;
      continue;
    }
    let rad: number, deg: number;
    if (has('hairpin') && r() < rule.hair) { rad = int(r, 15, 20); deg = int(r, 150, 175); }
    else { rad = Math.round(rLo + r() * (130 - rLo)); deg = 25 + Math.floor(r() * (rad < 40 ? 95 : 60)); }
    if (r() < 0.7) dir = -dir;
    const bl = Math.round((rad * deg * 3.14159) / 180);
    const blind = has('blind') && rad < 75 && r() < rule.blind;
    segs.push({ len: bl, k: Math.round((dir * 1_000_000) / rad) / 1_000_000, g: rad < 25 ? 0 : g, blind });
    if (blind) blinds.push([at, at + bl]);
    at += bl;
  }
  segs.push({ len: 80, k: 0, g: 0 }); straights.push([at, at + 80]);
  const total = at + 80;

  // things on the road, kept apart from each other
  const taken: number[] = [];
  const free = (x: number, gap: number) => x > 40 && x < total - 30 && taken.every((y) => Math.abs(y - x) > gap);
  const spot = (minLen: number, gap: number): number | null => {
    for (let tries = 0; tries < 12; tries++) {
      const [a, b] = pick(r, straights);
      if (b - a < minLen) continue;
      const x = Math.round(a + 15 + r() * (b - a - 30));
      if (free(x, gap)) { taken.push(x); return x; }
    }
    return null;
  };
  const bumps: Bump[] = [];
  if (has('bump')) for (let i = 0, n = int(r, 1, 2 + Math.floor(d * 6)); i < n; i++) {
    const x = spot(40, 35); if (x !== null) bumps.push({ x, d: pick(r, [-1.75, -1.2, -2.3]), kind: rule.bump });
  }
  const ahead: Ahead[] = [];
  if (has('slow') && r() < 0.6) {
    const p0 = Math.round(80 + r() * Math.max(10, total * 0.35));
    const end = Math.min(total - 60, p0 + int(r, 180, 380));
    if (end > p0 + 100) ahead.push({ p0, v: Math.round((5.5 + r() * 2) * 10) / 10, end, kind: pick(r, rule.ahead) });
  }
  const standing: Standing[] = [];
  if (has('cow')) for (let i = 0, n = int(r, 1, 1 + Math.floor(d * 3)); i < n; i++) {
    const x = spot(60, 45);
    if (x !== null && !ahead.some((a) => x > a.p0 - 20 && x < a.end + 30)) standing.push({ x, d: pick(r, [-1.8, -2.7]), kind: pick(r, rule.standing) });
  }
  const plan: TimedPlan = { crossing: [], oncoming: [] };
  if (has('cross')) for (let i = 0, n = 1 + (d > 0.5 && r() < 0.4 ? 1 : 0); i < n; i++) {
    const x = spot(50, 60);
    if (x !== null && !ahead.some((a) => x > a.p0 - 20 && x < a.end + 60)) plan.crossing!.push({ x, wait: int(r, 2, 5), kind: pick(r, rule.crossing) });
  }
  if (has('bus')) {
    for (const [a, b] of blinds) if (r() < 0.7) plan.oncoming!.push({ x: Math.round((a + b) / 2), v: Math.round((9 + r() * 4) * 10) / 10, kind: pick(r, rule.oncoming) });
    if (r() < 0.5) { const [a, b] = pick(r, straights); plan.oncoming!.push({ x: Math.round((a + b) / 2), v: 12, kind: pick(r, rule.oncoming) }); }
  }

  const base: RoadLevel = {
    id: (route - 1) * ROUTE_SIZE + local, part: route, seed: hash(`ride-look:${route}:${local}`) % 100_000,
    segs, oncoming: [], ahead, standing, crossing: [], bumps,
    top: kmh(rule.top), grip: rule.grip, wet: rule.wet, mist: rule.mist && has('mist'), night: has('night') && r() < rule.night * 2,
    snow: rule.snow, par: 60, goal: goalFor(r, local, d, bumps.length), kind,
  };
  return timed(base, plan);
}

/**
 * Checks a ride and sets its time to beat: the careful rider must get
 * through keeping left at least 90% of the time, with no jolts, no sliding,
 * never on the right at a blind bend, in under 3 minutes and 40 seconds
 * (4 minutes 40 for a finale), meeting the ride's goal. null if not.
 */
export function checked(l: RoadLevel): RoadLevel | null {
  const { state } = carefulInputs(l);
  if (state.outcome !== 'won' || state.blind || state.jolts || state.slideF || leftPct(state) < 90 || state.f > (l.kind === 'finale' ? 280 : 220) * FPS) return null;
  const out = { ...l, par: Math.ceil((state.f / FPS) * 1.1) + 2 };
  return goalMet(out, state) ? out : null;
}

/** A ride that passes the check: the first seed that works (or a plainer ride if none do). */
export function rideAt(route: number, local: number, seedBase = 0): RoadLevel {
  for (let off = seedBase; off < seedBase + 12; off++) {
    const l = checked(makeRide(route, local, off));
    if (l) return l;
  }
  const plain = makeRide(route, local, seedBase);
  return checked({ ...plain, oncoming: [], crossing: [], ahead: [], standing: [], bumps: [] }) ?? { ...plain, oncoming: [], crossing: [], ahead: [], standing: [], bumps: [], par: 240 };
}
