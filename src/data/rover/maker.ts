// Copy of skrimfront src/lib/rover (Chandrayaan Rover Run's rules), kept the same so the server can replay the daily drive. Re-copy when the app rules change.
/**
 * Chandrayaan Rover Run — the drive maker. Each drive is made from its
 * region, its number in the region and a seed, so drive 4,321 is the same
 * for everyone and 10,000 drives take no space. Drives get harder as you go:
 * more samples further out, boulders, steep craters, slopes to cross slowly,
 * cold shadow with ice, soft dust, a smaller battery, night coming. Something
 * new arrives every 10 drives. Every 10th is a challenge, every 100th a
 * boss. A drive is kept only if the careful driver (sim.ts) gets home with 3
 * stars; otherwise the next seed is tried. The server keeps a copy of these
 * rules (skrimback src/data/rover/).
 */
import { hash, rng, type Rand } from '../arcade/rng.js';
import { carefulInputs, fitted, goalMet, result, type Goal, type RoverLevel, type Sample, type Zone } from './sim.js';
import { regionOf } from './regions.js';

export const PLACE_SIZE = 1_000;
export type Thing = 'more' | 'far' | 'rocks' | 'craters' | 'slopes' | 'shadow' | 'night' | 'dust' | 'lowbat';
const REGION_THINGS: Thing[][] = [
  ['more', 'rocks', 'far'],
  ['craters', 'more', 'rocks', 'far'],
  ['rocks', 'more', 'craters', 'far'],
  ['slopes', 'rocks', 'more', 'far'],
  ['shadow', 'rocks', 'more', 'craters', 'far'],
  ['shadow', 'craters', 'rocks', 'more', 'far'],
  ['night', 'rocks', 'craters', 'more', 'far'],
  ['dust', 'rocks', 'more', 'slopes', 'far'],
  ['slopes', 'craters', 'rocks', 'more', 'lowbat', 'far'],
  ['shadow', 'craters', 'slopes', 'rocks', 'dust', 'night', 'lowbat', 'more', 'far'],
];
export function thingsAt(region: number, local: number): Thing[] {
  const all = REGION_THINGS[(region - 1) % 10];
  return all.slice(0, Math.min(all.length, Math.floor(Math.max(0, local - 1) / 10)));
}
export function kindOfLocal(local: number): RoverLevel['kind'] {
  return local >= PLACE_SIZE ? 'finale' : local % 100 === 0 ? 'boss' : local % 10 === 0 ? 'challenge' : 'normal';
}

const r1 = (r: Rand, a: number, b: number) => Math.round((a + (b - a) * r()) * 100) / 100;
const d2 = (ax: number, az: number, bx: number, bz: number) => (ax - bx) * (ax - bx) + (az - bz) * (az - bz);

/** a point at a distance from the lander, in a direction picked from the seed (a table of 16 directions, so no trig) */
const DIRS: [number, number][] = [[0, 1], [0.383, 0.924], [0.707, 0.707], [0.924, 0.383], [1, 0], [0.924, -0.383], [0.707, -0.707], [0.383, -0.924], [0, -1], [-0.383, -0.924], [-0.707, -0.707], [-0.924, -0.383], [-1, 0], [-0.924, 0.383], [-0.707, 0.707], [-0.383, 0.924]];
const at = (r: Rand, a: number, b: number, front = false): [number, number] => {
  const [dx, dz] = DIRS[front ? [0, 1, 15, 2, 14][Math.floor(r() * 5)] : Math.floor(r() * 16)];
  const d = r1(r, a, b);
  return [Math.round(dx * d * 100) / 100, Math.round(dz * d * 100) / 100];
};

export function makeDrive(region: number, local: number, seedOff = 0): RoverLevel {
  const seed = hash(`rover:${region}:${local}:${seedOff}`);
  const r = rng(seed ^ 0x2c1b3c6d);
  const kind = kindOfLocal(local);
  const has = (t: Thing) => thingsAt(region, local).includes(t);
  const d = Math.min(1, local / PLACE_SIZE);
  const hard = Math.min(1, d + (kind === 'boss' || kind === 'finale' ? 0.3 : kind === 'challenge' ? 0.1 : 0) + r() * 0.1);
  const reach = 8 + hard * (has('far') ? 22 : 10);
  const count = 1 + (has('more') ? 1 + Math.round(hard * 2) : 0);
  const zones: Zone[] = [];
  const samples: Sample[] = [];
  const clearOf = (x: number, z: number, room: number) => d2(x, z, 0, 0) > (4 + room) * (4 + room)
    && samples.every((p) => d2(x, z, p.x, p.z) > (room + 2) * (room + 2)) && zones.every((zn) => zn.kind !== 'rock' && zn.kind !== 'steep' || d2(x, z, zn.x, zn.z) > (zn.r + room + 1) * (zn.r + room + 1));
  // shadow first, so ice samples can sit inside it
  if (has('shadow')) for (let i = 0; i < 1 + Math.round(hard); i++) {
    const [x, z] = at(r, 9, Math.max(10, reach), true), rr = r1(r, 4, 6 + hard * 3);
    zones.push({ kind: 'shadow', x, z, r: rr });
    samples.push({ x: Math.round((x + r1(r, -1, 1)) * 100) / 100, z: Math.round((z + r1(r, -1, 1)) * 100) / 100, ice: true });
  }
  for (let tries = 0; samples.length < count + (has('shadow') ? 1 : 0) && tries < 40; tries++) {
    const [x, z] = at(r, 6, Math.max(7, reach), samples.length === 0);
    if (samples.every((p) => d2(x, z, p.x, p.z) > 16)) samples.push({ x, z, ice: false });
  }
  if (has('craters')) for (let i = 0, tries = 0; i < 1 + Math.round(hard * 4) && tries < 40; tries++) {
    const [x, z] = at(r, 6, reach + 4), rr = r1(r, 1.2, 2 + hard * 2);
    if (clearOf(x, z, rr)) { zones.push({ kind: 'steep', x, z, r: rr }); i++; }
  }
  if (has('rocks')) for (let i = 0, tries = 0; i < 2 + Math.round(hard * 10) && tries < 80; tries++) {
    const [x, z] = at(r, 5, reach + 4), rr = r1(r, 0.4, 0.9 + hard * 0.8);
    if (clearOf(x, z, rr)) { zones.push({ kind: 'rock', x, z, r: rr }); i++; }
  }
  if (has('slopes')) for (let i = 0; i < 1 + Math.round(hard * 2); i++) {
    const [x, z] = at(r, 6, reach, true);
    zones.push({ kind: 'slope', x, z, r: r1(r, 3, 5 + hard * 3), sv: r1(r, 0.9 - hard * 0.35, 1) });
  }
  if (has('dust')) for (let i = 0; i < 1 + Math.round(hard * 2); i++) {
    const [x, z] = at(r, 5, reach);
    zones.push({ kind: 'dust', x, z, r: r1(r, 3, 4 + hard * 3) });
  }
  const goals: Goal[] = [{ kind: 'battery', n: 0 }, { kind: 'time' }, { kind: 'short', n: 0 }];
  const goal = kind === 'boss' || kind === 'finale' ? { kind: 'time' as const } : goals[Math.floor(r() * 3)];
  return {
    id: (region - 1) * PLACE_SIZE + local, part: region, seed: seed % 100_000, start: { x: 0, z: 2, hx: 0, hz: 1 },
    samples, zones, battery: 100, limit: has('night') ? 1 : 0, par: 120, goal, kind, look: regionOf(region).look,
  };
}

/** Checks a drive and sets its battery, time to beat and goal; null unless the careful driver gets home with 3 stars. */
export function checked(l: RoverLevel, lowBattery = false): RoverLevel | null {
  const f = fitted(l, lowBattery);
  if (!f) return null;
  const { state } = carefulInputs(f);
  return state.outcome === 'home' && result(f, state).stars === 3 && goalMet(f, state) ? f : null;
}

export function driveAt(region: number, local: number, seedBase = 0): RoverLevel {
  const low = thingsAt(region, local).includes('lowbat');
  for (let off = seedBase; off < seedBase + 20; off++) { const c = checked(makeDrive(region, local, off), low); if (c) return c; }
  for (let off = seedBase; off < seedBase + 20; off++) { const c = checked(makeDrive(region, Math.min(local, 9), off)); if (c) return { ...c, id: (region - 1) * PLACE_SIZE + local, kind: kindOfLocal(local) }; }
  throw new Error(`No drive ${region}:${local}`);
}
