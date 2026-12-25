// Copy of skrimfront src/lib/train (Local Train Rush rules), kept the same so the server can replay the daily rush. Re-copy when the app rules change.
/**
 * Local Train Rush — the station maker. Every station after the hand-made
 * ones comes from its number and a seed, so the same station is the same on
 * every phone and on the server. Something new arrives every 10 stations (a
 * new kind of crowd, or a new thing on the platform), every 10th station is
 * a challenge (the doors close sooner), every 100th is a boss (a festival-day
 * crowd) and station 1,000 is the line finale.
 */
import { hash, int, pick, rng, type Rand } from './rng.js';
import { crowd, person, type Crowd } from './levels.js';
import type { Goal, Kind, Obstacle, StationDef } from './sim.js';

export const LINE_SIZE = 1_000;
export type StationKind = StationDef['kind'];
export function kindOf(local: number): StationKind {
  return local === LINE_SIZE ? 'finale' : local % 100 === 0 ? 'boss' : local % 10 === 0 ? 'challenge' : 'normal';
}

/**
 * What each line adds: door time change (s), more boarders, more people
 * inside, more people getting off, the priority passengers that turn up, its
 * platform things (in the order they arrive), the share of boarders with a
 * bag, faster boarders, bigger people (umbrellas, kit bags), and how many
 * platform things a station can have.
 */
export interface LineRule { door: number; boarders: number; inside: number; alight?: number; priority: Kind[]; things: Obstacle['kind'][]; bags: number; quick?: number; wide?: number; manyThings?: number; slope?: number }
export const RULES: LineRule[] = [
  // 1. morning office rush
  { door: 0, boarders: 0, inside: 0, priority: ['elder', 'parent', 'load'], things: ['pillar', 'tea', 'puddle'], bags: 0.33 },
  // 2. afternoon college crowd: students with backpacks, quick on their feet, fewer people inside
  { door: 0, boarders: 1, inside: -1, priority: ['elder', 'parent'], things: ['pillar', 'tea', 'puddle'], bags: 0.7, quick: 0.25 },
  // 3. monsoon line: puddles everywhere, umbrellas make everyone wider
  { door: 1, boarders: 0, inside: 0, priority: ['elder', 'parent', 'load'], things: ['puddle', 'pillar', 'tea'], bags: 0.3, wide: 0.02, manyThings: 2 },
  // 4. festival crowd: gifts, sweets boxes and decorations, many with big loads
  { door: 0, boarders: 3, inside: 1, priority: ['load', 'load', 'elder', 'parent'], things: ['tea', 'pillar', 'puddle'], bags: 0.4 },
  // 5. cricket match day: kit bags and flags, and a crowd of fans getting off
  { door: 0.5, boarders: 1, inside: 0, alight: 2, priority: ['elder', 'parent', 'load'], things: ['pillar', 'tea', 'puddle'], bags: 0.8 },
  // 6. AC local: the doors close faster, but fewer people stand inside
  { door: -2, boarders: 0, inside: -1, priority: ['elder', 'parent'], things: ['pillar', 'tea', 'puddle'], bags: 0.4 },
  // 7. hill toy train: a slow train (more door time), a steep platform, and goats
  { door: 2, boarders: -1, inside: 0, priority: ['elder', 'load', 'parent'], things: ['goat', 'pillar', 'tea'], bags: 0.3, slope: 0.12, manyThings: 2 },
  // 8. new metro line: a very polite crowd that moves calmly
  { door: 0.5, boarders: 1, inside: 0, priority: ['elder', 'parent', 'load'], things: ['pillar', 'pillar', 'tea'], bags: 0.4, quick: -0.2 },
  // 9. last train at night: the most people and the least time
  { door: -1, boarders: 3, inside: 2, priority: ['elder', 'parent', 'load'], things: ['pillar', 'tea', 'puddle'], bags: 0.4 },
  // 10. The Big Rush: everything at once
  { door: -1, boarders: 3, inside: 1, alight: 2, priority: ['elder', 'parent', 'load'], things: ['puddle', 'goat', 'pillar', 'tea'], bags: 0.6, wide: 0.01, manyThings: 2, slope: 0.05 },
];
export const ruleOf = (l: number): LineRule => RULES[Math.min(RULES.length, l) - 1];

/** The platform things that have arrived by this station (a new one every 30 stations). */
export function thingsAt(l: number, local: number): Obstacle['kind'][] { const t = ruleOf(l).things; return t.slice(0, Math.min(t.length, Math.floor(local / 30))); }
/** The goals that have arrived by this station. */
export function goalsAt(local: number): Goal['kind'][] {
  const g: Goal['kind'][] = ['in'];
  if (local >= 10) g.push('timeLeft');
  if (local >= 20) g.push('kind');
  if (local >= 40) g.push('tiffin');
  if (local >= 60) g.push('window');
  if (local >= 90) g.push('seat');
  return g;
}

function goalFor(r: Rand, local: number, hasPriority: boolean, kind: StationKind): Goal {
  if (kind === 'boss' || kind === 'finale') return { kind: 'in' };
  const choices = goalsAt(local).filter((k) => k !== 'kind' || hasPriority);
  const k = pick(r, choices);
  if (k === 'timeLeft') return { kind: 'timeLeft', s: 1 + Math.round(r() * 2 * 10) / 10 };
  return { kind: k } as Goal;
}

/** Station `local` (1 … 1,000) of line `l`. `offset` picks another seed when the checker turned one down. */
export function makeStation(l: number, local: number, offset = 0): StationDef {
  const id = (l - 1) * LINE_SIZE + local;
  const seed = hash(`train:${l}:${local}:${offset}`);
  const r = rng(seed);
  const kind = kindOf(local);
  const rule = ruleOf(l);
  const hard = Math.min(1, local / 1000) + (l - 1) * 0.03;
  let door = Math.round((12 - hard * 3.2 + rule.door + int(r, 0, 10) / 10) * 10) / 10;
  if (kind === 'challenge') door = Math.round(door * 0.82 * 10) / 10;
  const c: Crowd = {
    boarders: 3 + Math.round(hard * 8) + int(r, 0, 3) + rule.boarders + (kind === 'boss' ? 8 : kind === 'finale' ? 10 : 0),
    alighters: 2 + Math.round(hard * 5) + int(r, 0, 2) + (kind === 'boss' || kind === 'finale' ? 4 : 0) + (rule.alight ?? 0),
    inside: Math.max(1, 2 + Math.round(hard * 6) + int(r, 0, 2) + rule.inside),
    spread: 1.6 + hard,
  };
  const pri: Kind[] = [];
  if (local >= 20 && r() < 0.3) pri.push(pick(r, rule.priority));
  if (local >= 200 && r() < 0.15) pri.push(pick(r, rule.priority));
  c.priority = pri;
  const people = crowd(seed, c);
  // bags: a line's share of boarders carry one
  const br = rng(seed ^ 0x5bd1e995);
  for (const p of people) {
    if (p.kind === 'boarder') { if (br() < rule.bags) p.bag = true; else delete p.bag; }
    if (rule.quick && (p.kind === 'boarder' || p.kind === 'alighter')) p.speed = Math.round((p.speed + rule.quick) * 100) / 100;
    if (rule.wide && p.kind !== 'inside') p.r = Math.round((p.r + rule.wide) * 100) / 100;
  }
  // platform things, away from the door
  const things = thingsAt(l, local);
  const obstacles: Obstacle[] = [];
  for (let n = 0; n < (rule.manyThings ?? 1); n++) {
    if (!things.length || r() >= 0.6) continue;
    const k = pick(r, things);
    const side = (r() < 0.5 ? -1 : 1) * (n % 2 ? -1 : 1);
    obstacles.push({ kind: k, x: side * (1.4 + Math.round(r() * 15) / 10), y: k === 'puddle' ? 0.9 + Math.round(r() * 6) / 10 : 1.2 + Math.round(r() * 8) / 10, r: k === 'puddle' ? 0.7 : k === 'tea' ? 0.45 : k === 'goat' ? 0.35 : 0.3 });
  }
  const you = { x: Math.round((r() - 0.5) * 3 * 100) / 100, y: 2.2 + Math.round(r() * 8) / 10 };
  const goal = goalFor(r, local, pri.length > 0, kind);
  return { id, line: l, seed, door, people, you, goal, kind, ...(obstacles.length ? { obstacles } : {}), ...(rule.slope ? { slope: rule.slope } : {}) };
}
export { person };
