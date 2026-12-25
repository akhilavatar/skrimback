/**
 * Sanjeevani — the daily outbreak and the weekly horde.
 *
 * The daily outbreak is one mission for everyone in India, new at 6 AM IST.
 * The app records what the player pressed, step by step, and the server
 * replays it with these same rules to check the result, so the day's board
 * is fair. THE SAME FILE (with dmath, rng, engine, mapgen, levels, maker,
 * skips and solver) is kept on the server in skrimback src/data/sanj/.
 * Change both together.
 *
 * The weekly horde is a hold-the-gate mission with bigger waves, new each
 * Monday at 6 AM IST, scored like a normal mission.
 */
import { DT, newState, scoreFor, starsFor, step, type Input, type LevelDef } from './engine.js';
import { atan2, cos, hypot, sin } from './dmath.js';
import { makeFrom, TEMPLATES } from './maker.js';
import { build } from './levels.js';
import { check } from './solver.js';

const IST_MS = 5.5 * 3_600_000, SIX_MS = 6 * 3_600_000;
/** The outbreak's day (YYYY-MM-DD): it changes at 6 AM India time. */
export function outbreakDay(nowMs: number): string { return new Date(nowMs + IST_MS - SIX_MS).toISOString().slice(0, 10); }
/** The horde's week: the day (YYYY-MM-DD) of the Monday it started. */
export function hordeWeek(nowMs: number): string {
  const d = new Date(nowMs + IST_MS - SIX_MS);
  const back = (d.getUTCDay() + 6) % 7;
  return new Date(Date.UTC(d.getUTCFullYear(), d.getUTCMonth(), d.getUTCDate() - back)).toISOString().slice(0, 10);
}
function hash(s: string) { let h = 2166136261; for (let i = 0; i < s.length; i++) h = Math.imul(h ^ s.charCodeAt(i), 16777619); return h >>> 0; }

/** Templates used for the daily outbreak (no hold-the-gate: those have no route to plan). */
const DAILY_TEMPLATES = TEMPLATES.map((t, i) => ({ t, i })).filter((x) => x.t.goal !== 'survive').map((x) => x.i);

const cache = new Map<string, LevelDef>();
/**
 * The day's outbreak: a mission of medium difficulty in one of the regions
 * made so far, tried seed after seed until the checker bot can win it.
 */
export function outbreakFor(day: string, regions = 1): LevelDef {
  const key = `${day}:${regions}`;
  const hit = cache.get(key); if (hit) return hit;
  const h = hash(`sanj-outbreak:${day}`);
  const region = 1 + (h % regions);
  // a place in the region's middle stretch, never a challenge, boss or finale
  let local = 250 + (h >>> 8) % 600; if (local % 10 === 0) local++;
  const template = DAILY_TEMPLATES[(h >>> 4) % DAILY_TEMPLATES.length];
  let l: LevelDef | null = null;
  for (let k = 0; k < 20 && !l; k++) {
    const c = makeFrom({ n: 0, region, local, seed: (h % 100000) + k * 7919, kind: 'normal', template });
    if (check(c).ok) l = c;
  }
  const out = { ...(l ?? makeFrom({ n: 0, region: 1, local: 251, seed: 1, kind: 'normal', template: 0 })), title: 'daily' };
  if (cache.size > 30) cache.clear();
  cache.set(key, out);
  return out;
}

/** The week's horde: hold the gate against bigger and bigger waves. */
export function hordeFor(week: string, regions = 1): LevelDef {
  const h = hash(`sanj-horde:${week}`);
  const region = 1 + (h % regions);
  const kinds = ['walker', 'runner', 'crawler', 'bloated', 'helmet', 'screamer'] as const;
  const groups = Array.from({ length: 8 }, (_, i) => ({ kind: kinds[(h >>> i) % kinds.length], count: 2 + Math.floor(i / 3) }));
  return build(0, region, h % 100000, { goal: 'survive', waves: { groups, every: 10 }, time: 85, title: 'horde_week' }, { team: ['doctor', 'farmer', 'engineer'], items: { crackers: 3, traps: 3 }, kind: 'challenge' });
}

// ---------------------------------------------------------------- recording what was pressed

/**
 * A press is kept as 13 bits: the stick's direction (32 steps), how far it
 * is pushed (0-3), and the six buttons. The app plays with the same rounded
 * input it records, so the server's replay is exact.
 */
const DIRS = 32;
const BTN = ['attack', 'dodge', 'special', 'swap', 'cracker', 'trap'] as const;
export function quantize(inp: Input): number {
  const m = hypot(inp.mx, inp.mz);
  const lvl = m < 0.15 ? 0 : m < 0.5 ? 1 : m < 0.85 ? 2 : 3;
  let dir = 0;
  if (lvl) { dir = Math.round((atan2(inp.mz, inp.mx) / (2 * Math.PI)) * DIRS); dir = ((dir % DIRS) + DIRS) % DIRS; }
  let code = dir | (lvl << 5);
  BTN.forEach((b, i) => { if (inp[b]) code |= 1 << (7 + i); });
  return code;
}
export function fromCode(code: number): Input {
  const dir = code & 31, lvl = (code >> 5) & 3;
  const a = (dir / DIRS) * 2 * Math.PI, m = lvl / 3;
  const inp: Input = { mx: lvl ? cos(a) * m : 0, mz: lvl ? sin(a) * m : 0, attack: false, dodge: false, special: false, swap: false, cracker: false, trap: false };
  BTN.forEach((b, i) => { inp[b] = ((code >> (7 + i)) & 1) === 1; });
  return inp;
}
/** Runs of the same press: "count.code" in base 36, joined by commas. */
export function encode(codes: number[]): string {
  const out: string[] = [];
  for (let i = 0; i < codes.length;) {
    let j = i; while (j < codes.length && codes[j] === codes[i]) j++;
    out.push(`${(j - i).toString(36)}.${codes[i].toString(36)}`);
    i = j;
  }
  return out.join(',');
}
export const MAX_STEPS = Math.ceil(130 / DT);
export function decode(s: string): number[] | null {
  if (!/^[0-9a-z.,]{1,200000}$/.test(s)) return null;
  const codes: number[] = [];
  for (const part of s.split(',')) {
    const m = /^([0-9a-z]{1,4})\.([0-9a-z]{1,3})$/.exec(part);
    if (!m) return null;
    const count = parseInt(m[1], 36), code = parseInt(m[2], 36);
    if (!(count > 0) || code < 0 || code >= 1 << 13 || codes.length + count > MAX_STEPS) return null;
    for (let i = 0; i < count; i++) codes.push(code);
  }
  return codes;
}

/** Replays recorded presses on a mission. */
export function replay(l: LevelDef, codes: number[]): { won: boolean; score: number; stars: number; rescued: number; steps: number } {
  const s = newState(l);
  let i = 0;
  for (; i < codes.length && s.status === 'playing'; i++) { step(s, l, fromCode(codes[i])); s.events.length = 0; }
  return { won: s.status === 'won', score: scoreFor(s, l), stars: starsFor(s, l), rescued: s.rescued, steps: i };
}
