// Copy of skrimfront src/lib/train (Local Train Rush rules), kept the same so the server can replay the daily rush. Re-copy when the app rules change.
/**
 * Local Train Rush — the stations. The first stations of line 1 (the morning
 * office rush) are made by hand to teach moving, waiting for people to get
 * off, and squeezing in; the rest come from the station maker (maker.ts),
 * with a seed from the seed table when the checker turned the first one
 * down. The number of stations is never shown to players.
 */
import { rng, type Rand } from './rng.js';
import type { Goal, Kind, Person, StationDef } from './sim.js';
import { makeStation } from './maker.js';
import { SEEDS } from './seeds.js';

export const LINE_SIZE = 1_000;
export const LINE_COUNT = 10;
/** Lines whose stations are made so far. */
export const LINES_MADE = 10;

/** People: where they stand, how big and heavy they are, how fast they move. */
export function person(r: Rand, kind: Kind, x: number, y: number): Person {
  const big = kind === 'load' ? 0.36 : kind === 'parent' ? 0.32 : 0.24 + r() * 0.05;
  return {
    kind, x, y, r: Math.round(big * 100) / 100,
    mass: kind === 'load' ? 1.6 : kind === 'elder' ? 0.9 : 1 + Math.round(r() * 3) / 10,
    speed: kind === 'elder' ? 0.7 : kind === 'load' ? 0.9 : kind === 'alighter' ? 1.3 : 1.1 + Math.round(r() * 3) / 10,
    side: x < 0 ? -1 : 1,
    wait: kind === 'alighter' ? 1.5 + Math.round(r() * 5) / 10 : 1.5 + Math.round(r() * 8) / 10,
    // about one boarder in three carries a bag that can snag on the door post
    ...(kind === 'boarder' && r() < 0.33 ? { bag: true } : {}),
  };
}

export interface Crowd { boarders: number; alighters: number; inside: number; priority?: Kind[]; spread?: number }

/** A station's crowd, placed by its seed so it's the same for everyone. */
export function crowd(seed: number, c: Crowd): Person[] {
  const r = rng(seed);
  const out: Person[] = [];
  const spread = c.spread ?? 1.8;
  for (let i = 0; i < c.alighters; i++) out.push(person(r, 'alighter', Math.round((r() - 0.5) * 1.0 * 100) / 100, -0.45 - Math.round(r() * 80) / 100));
  for (let i = 0; i < c.inside; i++) out.push(person(r, 'inside', Math.round((r() - 0.5) * 6 * 100) / 100, -1.3 - Math.round(r() * 100) / 100));
  for (let i = 0; i < c.boarders; i++) {
    const side = i % 2 ? 1 : -1;
    out.push(person(r, 'boarder', side * (0.5 + Math.round(r() * spread * 100) / 100), 0.45 + Math.round(r() * 120) / 100));
  }
  (c.priority ?? []).forEach((k, i) => out.push(person(r, k, (i % 2 ? 1 : -1) * (0.7 + i * 0.3), 0.55 + i * 0.25)));
  return out;
}

const st = (id: number, door: number, c: Crowd, goal: Goal = { kind: 'in' }, you = { x: 0.3, y: 2.2 }): StationDef => ({
  id, line: 1, seed: id, door, people: crowd(1000 + id, c), you, goal, kind: id % 10 === 0 ? 'challenge' : 'normal',
});

/** The first stations of line 1, made by hand. */
export const HAND_MADE: StationDef[] = [
  st(1, 12, { boarders: 2, alighters: 2, inside: 2 }),
  st(2, 12, { boarders: 4, alighters: 3, inside: 3 }),
  st(3, 11, { boarders: 5, alighters: 4, inside: 4 }, { kind: 'timeLeft', s: 2 }),
  st(4, 11, { boarders: 5, alighters: 3, inside: 4, priority: ['elder'] }, { kind: 'kind' }),
  st(5, 11, { boarders: 6, alighters: 5, inside: 5 }),
  st(6, 10, { boarders: 6, alighters: 4, inside: 6, priority: ['parent'] }, { kind: 'kind' }),
  st(7, 10, { boarders: 7, alighters: 5, inside: 6 }, { kind: 'timeLeft', s: 2 }),
  st(8, 10, { boarders: 7, alighters: 6, inside: 6, priority: ['load'] }, { kind: 'kind' }),
  st(9, 10, { boarders: 8, alighters: 6, inside: 7 }),
  st(10, 8, { boarders: 8, alighters: 5, inside: 7 }, { kind: 'in' }, { x: -0.8, y: 2.6 }),
  st(11, 12, { boarders: 8, alighters: 6, inside: 8, priority: ['elder', 'parent'] }, { kind: 'kind' }),
  st(12, 9, { boarders: 10, alighters: 7, inside: 8 }, { kind: 'timeLeft', s: 1.5 }),
];

/** How many stations exist so far: 1,000 for each line that is made (players never see this number). */
export function stationsAvailable(): number { return LINES_MADE * LINE_SIZE; }
const cache = new Map<number, StationDef>();
export function getStation(n: number): StationDef {
  if (!Number.isInteger(n) || n < 1 || n > stationsAvailable()) throw new Error(`No station ${n}`);
  const hit = cache.get(n); if (hit) return hit;
  const l = Math.ceil(n / LINE_SIZE), local = n - (l - 1) * LINE_SIZE;
  const s = n <= HAND_MADE.length ? HAND_MADE[n - 1] : makeStation(l, local, SEEDS[n] ?? 0);
  if (cache.size > 300) cache.clear();
  cache.set(n, s);
  return s;
}
export const lineOf = (n: number) => Math.ceil(n / LINE_SIZE);
