// Copy of skrimfront src/lib/park (Gaadi Park Karo's rules), kept the same so the server can replay the daily spot. Re-copy when the app rules change.
/**
 * Gaadi Park Karo — building a parking spot. Each kind of spot (between two
 * cars at the kerb, reversing into a bay, nosing into a bay, an angled bay)
 * is made the same way: start with the car parked, drive it OUT along a few
 * plain moves (back a little, full lock one way, full lock the other …),
 * and where it ends up is where the level starts. The way in is those moves
 * played backwards, so every spot can be parked in. Everything around (the
 * cars either side, the kerb, walls, pillars, scooters, a cow) is kept a
 * little way clear of the way in, and the careful driver (sim.ts) proves it.
 */
import { carBox, fromCentre, gap, move, WHEEL_STEPS, type Pose } from '../road/car.js';
import type { Leg, Obstacle, ObKind, Spot } from './sim.js';

export type SpotKind = 'parallel' | 'bay' | 'nose' | 'angled';
export interface SpotPlan {
  kind: SpotKind;
  /** spare room around the car in the spot (metres): the gap's extra length, or the bay's extra width */
  slack: number;
  /** the way out, before it is reversed: turn right (+1) or left (−1) first */
  side: 1 | -1;
  /** how far the car drives on from the spot before the level starts */
  lead: number;
  /** how much room to leave between the way in and the far side of the lane */
  room: number;
  /** extra things on the ground: their kind and where (metres from the spot's centre: across, along) */
  extras?: { kind: ObKind; across: number; along: number }[];
}

const box = (kind: ObKind, x: number, z: number, hx: number, hz: number, hl: number, hw: number, tint = 0): Obstacle => ({ kind, x, z, hx, hz, hl, hw, tint });
const SIZE: Record<ObKind, [number, number]> = { car: [1.95, 0.85], scooter: [0.9, 0.35], kerb: [20, 0.15], wall: [20, 0.2], pillar: [0.35, 0.35], cow: [1.0, 0.4], person: [0.25, 0.25], cart: [1.0, 0.6], plant: [0.4, 0.4], puddle: [1.2, 0.9] };

/** Drives a pose along legs in small steps, keeping every pose on the way (for clearance). */
function drive(p: Pose, legs: Leg[], keep: Pose[]): Pose {
  let q = p;
  for (const leg of legs) {
    const n = Math.max(1, Math.ceil(leg.dist / 0.02));
    for (let i = 0; i < n; i++) { q = move(q, leg.wheel, (leg.gear * leg.dist) / n); if (i % 8 === 0) keep.push(q); }
    keep.push(q);
  }
  return q;
}
const arc = (deg: number) => Math.round(((4.8 * 3.14159 * deg) / 180) * 100) / 100;

export interface Built { start: Pose; spot: Spot; obstacles: Obstacle[]; plan: Leg[]; clear: number }

/** One spot, or null if what is around it would be too close to the way in. */
export function buildSpot(p: SpotPlan, tintSeed: number): Built | null {
  let parked: Pose = fromCentre(0, 0, 0, -1);
  const W = WHEEL_STEPS, s = p.side;
  let out: Leg[], spot: Spot;
  const obs: Obstacle[] = [];
  const t = (i: number) => (tintSeed + i * 3) % 8;
  if (p.kind === 'parallel') {
    // kerb on the left; cars in front and behind; the way out: back up a little, full right, full left
    const len = 3.9 + p.slack;
    spot = { x: 0, z: 0, hx: 0, hz: -1, hl: len / 2, hw: 1.0, face: 1 };
    obs.push(box('car', 0, -(len / 2 + 1.95), 0, -1, 1.95, 0.85, t(1)), box('car', 0, len / 2 + 1.95, 0, -1, 1.95, 0.85, t(2)));
    obs.push(box('kerb', -1.3, 0, 0, -1, 30, 0.15));
    // back up to 25 cm from the car behind, then full right, a little straight, full left
    const back = Math.max(0, p.slack / 2 - 0.25);
    out = [{ gear: -1, wheel: 0, dist: back }, { gear: 1, wheel: W, dist: arc(40) }, { gear: 1, wheel: 0, dist: 1 }, { gear: 1, wheel: -W, dist: arc(40) }, { gear: 1, wheel: 0, dist: p.lead }];
  } else {
    // a bay between two cars with a wall at the back (+z); the lane is towards −z.
    // bay: reverse in (the car ends facing the lane); nose: drive in nose first; angled: nose first at 45 degrees
    const wid = 1.7 + p.slack;
    const facesLane = p.kind === 'bay';
    parked = fromCentre(0, 0, 0, facesLane ? -1 : 1);
    spot = { x: 0, z: 0, hx: 0, hz: -1, hl: 2.4, hw: wid / 2, face: facesLane ? 1 : -1 };
    obs.push(box('car', -(wid / 2 + 0.95), 0, 0, parked.hz, 1.95, 0.85, t(1)), box('car', wid / 2 + 0.95, 0, 0, parked.hz, 1.95, 0.85, t(2)));
    obs.push(box('wall', 0, 2.55, 1, 0, 30, 0.2));
    const g = facesLane ? 1 : -1, deg = p.kind === 'angled' ? 45 : 90;
    out = [{ gear: g as 1 | -1, wheel: 0, dist: 2.6 }, { gear: g as 1 | -1, wheel: s * W, dist: arc(deg) }, { gear: g as 1 | -1, wheel: 0, dist: p.lead }];
  }
  const sweep: Pose[] = [parked];
  const start = drive(parked, out, sweep);
  // the far side of the lane: parked cars or a wall, `room` metres beyond the furthest the car goes
  const far = sweep.reduce((m, q) => { const b = carBox(q); return Math.max(m, p.kind === 'parallel' ? b.x + 1.95 : -b.z + 1.95); }, 0);
  if (p.kind === 'parallel') obs.push(box('kerb', far + p.room + 0.15, 0, 0, -1, 40, 0.15));
  else obs.push(box('wall', 0, -(far + p.room + 0.2), 1, 0, 40, 0.2));
  for (const e of p.extras ?? []) {
    const [hl, hw] = SIZE[e.kind];
    obs.push(box(e.kind, e.across, e.along, 0, -1, hl, hw, t(obs.length)));
  }
  // nothing may sit closer than 20 cm to the way in
  let clear = Infinity;
  for (const o of obs) for (const q of sweep) { const g = gap(carBox(q), o); if (g < clear) clear = g; }
  if (clear < 0.2) return null;
  const plan: Leg[] = out.slice().reverse().filter((l) => l.dist > 0).map((l) => ({ gear: (l.gear === 1 ? -1 : 1) as 1 | -1, wheel: l.wheel, dist: l.dist }));
  return { start, spot, obstacles: obs, plan, clear };
}
