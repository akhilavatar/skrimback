// Copy of skrimfront src/lib/unbound (India Unbound round 19): keep in step with the app.
/**
 * India Unbound — chases, as plain rules. Three lanes, the suspect ahead.
 * Switch lanes round carts and parked autos, jump the low things, duck the
 * high ones, sprint while your breath lasts. Clean running closes the gap;
 * a bump slows you down. Get close enough and you grab him. If he reaches
 * the end of the street, he's away and you go again.
 *
 * On the road (bikes) and the creek (boats), people crossing always get out
 * of the way: nobody can be run over. Coming close to them is a near miss
 * and goes on the daily review score.
 */
import { int, rng } from './rng.js';

export type ChaseKind = 'foot' | 'road' | 'boat';
export type ObstacleKind = 'low' | 'high' | 'block' | 'people';
export interface Obstacle { z: number; lane: number; kind: ObstacleKind; hit: boolean; passed: boolean }
export interface ChaseSpec { length: number; speed: number; gap: number; every: [number, number] }
export const CHASES: Record<ChaseKind, ChaseSpec> = {
  foot: { length: 460, speed: 7.2, gap: 22, every: [9, 15] },
  road: { length: 1100, speed: 19, gap: 40, every: [22, 34] },
  boat: { length: 800, speed: 14, gap: 34, every: [18, 28] },
};
export const LANES = [-1, 0, 1];
export interface Chase {
  kind: ChaseKind; obstacles: Obstacle[]; t: number; over: 'caught' | 'lost' | null; easy: boolean;
  me: { z: number; lane: number; x: number; v: number; jump: number; duck: number; slow: number; breath: number; sprint: boolean };
  him: { z: number; lane: number; x: number; v: number };
  r: () => number;
}
export type ChaseEvent = { t: 'bump'; kind: ObstacleKind } | { t: 'nearMiss' } | { t: 'clear'; kind: ObstacleKind } | { t: 'caught' } | { t: 'lost' };
export type ChaseInput = 'left' | 'right' | 'jump' | 'duck' | 'sprint' | 'walk';

const JUMP = 0.65, DUCK = 0.7, SLOW = 1.1, LANE_SPEED = 7;

export function newChase(kind: ChaseKind, seed: number, opts: { easy?: boolean; spotted?: boolean } = {}): Chase {
  const sp = CHASES[kind], r = rng(seed);
  const obstacles: Obstacle[] = [];
  let z = 30;
  while (z < sp.length - 20) {
    const kinds: ObstacleKind[] = kind === 'foot' ? ['low', 'high', 'block', 'people'] : kind === 'road' ? ['block', 'block', 'people', 'low'] : ['block', 'low', 'people'];
    const k = kinds[int(r, 0, kinds.length - 1)];
    const lane = int(r, 0, 2);
    obstacles.push({ z, lane, kind: k, hit: false, passed: false });
    // sometimes two side by side, always leaving one lane open
    if (k === 'block' && r() < 0.35) obstacles.push({ z, lane: (lane + 1 + int(r, 0, 1)) % 3, kind: 'block', hit: false, passed: false });
    z += int(r, sp.every[0], sp.every[1]) * (opts.easy ? 1.25 : 1);
  }
  return {
    kind, obstacles, t: 0, over: null, easy: !!opts.easy, r,
    me: { z: 0, lane: 1, x: 0, v: sp.speed, jump: 0, duck: 0, slow: 0, breath: 1, sprint: false },
    him: { z: sp.gap * (opts.spotted ? 1.5 : 1), lane: 1, x: 0, v: sp.speed * 0.965 },
  };
}

export function chaseInput(c: Chase, i: ChaseInput) {
  const m = c.me;
  if (c.over) return;
  if (i === 'left') m.lane = Math.max(0, m.lane - 1);
  else if (i === 'right') m.lane = Math.min(2, m.lane + 1);
  else if (i === 'jump' && m.jump <= 0 && m.duck <= 0) m.jump = JUMP;
  else if (i === 'duck' && m.jump <= 0 && m.duck <= 0) m.duck = DUCK;
  else if (i === 'sprint') m.sprint = true;
  else if (i === 'walk') m.sprint = false;
}

/** What gets past an obstacle: a different lane, or a jump over a low one, a duck under a high one. People: a different lane only. */
const clears = (o: Obstacle, lane: number, x: number, jump: number, duck: number) =>
  Math.abs(x - LANES[o.lane]) > 0.55 || (o.kind === 'low' && jump > 0) || (o.kind === 'high' && duck > 0) || lane !== o.lane && Math.abs(x - LANES[o.lane]) > 0.4;

export function chaseStep(c: Chase, dt: number): ChaseEvent[] {
  const ev: ChaseEvent[] = [];
  if (c.over) return ev;
  const sp = CHASES[c.kind], m = c.me, h = c.him;
  c.t += dt;
  m.jump = Math.max(0, m.jump - dt); m.duck = Math.max(0, m.duck - dt); m.slow = Math.max(0, m.slow - dt);
  if (m.sprint && m.breath > 0) m.breath = Math.max(0, m.breath - dt * 0.22); else m.breath = Math.min(1, m.breath + dt * 0.1);
  if (m.breath <= 0) m.sprint = false;
  const target = sp.speed * (m.slow > 0 ? (c.easy ? 0.6 : 0.45) : 1) * (m.sprint && m.breath > 0 ? 1.2 : 1);
  m.v += (target - m.v) * Math.min(1, dt * 4);
  m.z += m.v * dt;
  m.x += Math.sign(LANES[m.lane] - m.x) * Math.min(Math.abs(LANES[m.lane] - m.x), LANE_SPEED * dt);
  // the suspect knows the street: he weaves round everything, a touch slower than a clean run
  const ahead = c.obstacles.find((o) => !o.passed && o.z > h.z && o.z - h.z < 8 && o.lane === h.lane);
  if (ahead) { const free = [0, 1, 2].filter((l) => !c.obstacles.some((o) => o.z === ahead.z && o.lane === l)); if (free.length) h.lane = free[int(c.r, 0, free.length - 1)]; }
  h.x += Math.sign(LANES[h.lane] - h.x) * Math.min(Math.abs(LANES[h.lane] - h.x), 5 * dt);
  h.v = sp.speed * (0.965 + 0.03 * Math.sin(c.t * 0.7)) * (c.easy ? 0.95 : 1);
  h.z += h.v * dt;
  for (const o of c.obstacles) {
    if (o.passed || o.hit) continue;
    if (Math.abs(o.z - m.z) < 0.9) {
      if (clears(o, m.lane, m.x, m.jump, m.duck)) continue;
      o.hit = true;
      if (o.kind === 'people') {
        // they step clear: nobody is run over or knocked down
        if (c.kind !== 'foot') ev.push({ t: 'nearMiss' });
        m.slow = SLOW * 0.6; ev.push({ t: 'bump', kind: o.kind });
      } else { m.slow = SLOW; ev.push({ t: 'bump', kind: o.kind }); }
    } else if (o.z < m.z - 0.9) { o.passed = true; if (!o.hit) ev.push({ t: 'clear', kind: o.kind }); }
  }
  if (h.z - m.z < 2) { c.over = 'caught'; ev.push({ t: 'caught' }); }
  else if (h.z >= sp.length) { c.over = 'lost'; ev.push({ t: 'lost' }); }
  return ev;
}

/** Gap to the suspect, in metres. */
export const gapOf = (c: Chase) => Math.max(0, c.him.z - c.me.z);

/** A good player: picks an open lane early, jumps low things, ducks high ones, sprints with breath to spare. */
export function chaseBot(c: Chase, skill = 1): ChaseInput | null {
  const m = c.me;
  const next = c.obstacles.filter((o) => !o.passed && !o.hit && o.z > m.z && o.z - m.z < (c.kind === 'foot' ? 7 : 16));
  // a weaker player misses some obstacles altogether (decided once each)
  const look = next.filter((o) => skill >= 1 || ((o.z * 7919 + o.lane * 131) % 1000) / 1000 < skill);
  for (const o of look) {
    if (o.lane !== m.lane) continue;
    if (o.kind === 'low' && o.z - m.z < m.v * 0.35) return 'jump';
    if (o.kind === 'high' && o.z - m.z < m.v * 0.35) return 'duck';
    if (o.kind === 'block' || o.kind === 'people') {
      const blocked = new Set(next.filter((x) => Math.abs(x.z - o.z) < 2).map((x) => x.lane));
      const free = [m.lane - 1, m.lane + 1].filter((l) => l >= 0 && l <= 2 && !blocked.has(l));
      if (free.length) return free[0] < m.lane ? 'left' : 'right';
      const far = [0, 1, 2].find((l) => !blocked.has(l));
      if (far !== undefined) return far < m.lane ? 'left' : 'right';
    }
  }
  if (!m.sprint && m.breath > 0.6) return 'sprint';
  if (m.sprint && m.breath < 0.15) return 'walk';
  return null;
}

export function simulateChase(kind: ChaseKind, seed: number, opts: { easy?: boolean; skill?: number; idle?: boolean; spotted?: boolean } = {}) {
  const c = newChase(kind, seed, opts);
  const all: ChaseEvent[] = [];
  const dt = 1 / 30;
  while (!c.over && c.t < 400) {
    const i = opts.idle ? null : chaseBot(c, opts.skill ?? 1);
    if (i) chaseInput(c, i);
    all.push(...chaseStep(c, dt));
  }
  return { c, events: all };
}
