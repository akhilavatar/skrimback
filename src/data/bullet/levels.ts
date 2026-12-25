// Copy of skrimfront src/lib/bullet (the game's rules), kept the same so the server can replay the daily level. Re-copy when the app rules change.
/**
 * Bullet Train Sprint — the stations. The first stations of line 1 (the
 * practice line) are made by hand to teach power, coasting, braking to the
 * mark, speed limits and signals; the rest come from the station maker
 * (maker.ts), with a seed from the seed table when the checker turned the
 * first one down. The number of stations is never shown to players.
 */
import { withPar, type Goal, type LineDef, type Zone } from './sim.js';
import { makeStation } from './maker.js';
import { SEEDS } from './seeds.js';

export const LINE_SIZE = 1_000;
export const LINE_COUNT = 10;
/** Lines whose stations are made so far. */
export const LINES_MADE = 10;

const kmh = (k: number) => Math.round((k / 3.6) * 100) / 100;
const lv = (id: number, stops: number[], o: Partial<LineDef> = {}, goal: Goal = { kind: 'stop' }): LineDef => ({
  id, line: 1, seed: id, stops, limits: [], signals: [], grades: [], tunnels: [], rain: false, night: false, top: kmh(250), par: 60, goal,
  kind: id % 10 === 0 ? 'challenge' : 'normal', ...o,
});
const lim = (from: number, to: number, k: number): Zone => ({ from, to, limit: kmh(k) });

/** The first stations of line 1, made by hand. Each station's time to beat is set by the careful driver when it opens. */
export const HAND_MADE: LineDef[] = [
  lv(1, [1_300], { top: kmh(200) }),
  lv(2, [1_600], { top: kmh(230) }),
  lv(3, [1_800], {}, { kind: 'near', m: 2 }),
  lv(4, [2_200], { limits: [lim(900, 1_300, 140)] }),
  lv(5, [2_000], {}, { kind: 'smooth' }),
  lv(6, [2_400], { signals: [{ at: 1_400, redUntil: 26 }] }),
  lv(7, [2_200], { grades: [{ from: 1_200, to: 2_300, g: 0.25 }] }),
  lv(8, [1_200, 2_600], { top: kmh(230) }),
  lv(9, [2_400], { limits: [lim(700, 1_100, 150)], signals: [{ at: 1_800, redUntil: 30 }] }, { kind: 'time' }),
  lv(10, [2_800], { limits: [lim(800, 1_200, 140), lim(1_900, 2_200, 120)] }, { kind: 'near', m: 1.5 }),
  lv(11, [1_500, 3_000], { grades: [{ from: 1_800, to: 3_100, g: -0.2 }] }, { kind: 'smooth' }),
  lv(12, [2_500], { rain: true }),
];

/** How many stations exist so far (players never see this number). */
export function levelsAvailable(): number { return Math.max(HAND_MADE.length, LINES_MADE * LINE_SIZE); }
const cache = new Map<number, LineDef>();
export function getLine(n: number): LineDef {
  if (!Number.isInteger(n) || n < 1 || n > levelsAvailable()) throw new Error(`No station ${n}`);
  const hit = cache.get(n); if (hit) return hit;
  const ln = Math.ceil(n / LINE_SIZE), local = n - (ln - 1) * LINE_SIZE;
  const l = n <= HAND_MADE.length ? withPar(HAND_MADE[n - 1]) : makeStation(ln, local, SEEDS[n] ?? 0);
  if (cache.size > 300) cache.clear();
  cache.set(n, l);
  return l;
}
