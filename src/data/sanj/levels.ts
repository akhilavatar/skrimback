/**
 * Sanjeevani — the missions. Round 1 has the first missions of region 1,
 * Deccan Nagar, made by hand to teach the lathi and the rescue: walk to a
 * person, they follow you, lead them home to the chai stall. The mission
 * maker comes in round 6. Round 3 adds missions 11-17: crawlers, screamers,
 * bloated and helmeted Khokhle, firecrackers and the engineer's traps. The number of missions is never shown to players.
 */
import type { KhokhlaGroup, LevelDef, Goal, Spot } from './engine.js';
import { makeMap, openSpots, type MapStyle } from './mapgen.js';
import { makeMission } from './maker.js';

export const REGION_SIZE = 1000;

export interface Spec {
  goal: Goal; people?: number; crates?: number;
  /** Khokhle on the map at the start: each group stands somewhere on the far side */
  groups?: KhokhlaGroup[];
  waves?: { groups: KhokhlaGroup[]; every: number };
  time: number; style?: MapStyle; title?: string;
}

/** Builds a mission from a short description: the map, and where people, crates and Khokhle stand, all from the seed. */
export function build(id: number, region: number, seed: number, sp: Spec, o: Partial<LevelDef> = {}): LevelDef {
  const map = makeMap(seed, sp.style);
  const people = openSpots(map, seed + 1, sp.people ?? 0, 7, 2.4);
  const crates = openSpots(map, seed + 2, sp.crates ?? 0, 6, 2.4, people);
  const at = openSpots(map, seed + 3, (sp.groups ?? []).length, 6, 3, [...people, ...crates]);
  const khokhle = (sp.groups ?? []).map((g, i) => ({ ...g, at: at[i] ?? ({ x: map.w - 2, z: map.h / 2 } as Spot) }));
  return {
    id, region, seed, map, goal: sp.goal, people, crates, khokhle, waves: sp.waves,
    team: ['doctor'], weapon: 'lathi', time: sp.time, kind: id % 10 === 0 ? 'challenge' : 'normal', title: sp.title ?? `goal_${sp.goal}`, ...o,
  };
}

const W = (count: number): KhokhlaGroup => ({ kind: 'walker', count });
const R = (count: number): KhokhlaGroup => ({ kind: 'runner', count });
const C = (count: number): KhokhlaGroup => ({ kind: 'crawler', count });
const S = (count: number): KhokhlaGroup => ({ kind: 'screamer', count });
const B = (count: number): KhokhlaGroup => ({ kind: 'bloated', count });
const H = (count: number): KhokhlaGroup => ({ kind: 'helmet', count });

/** The first lanes of Deccan Nagar's old city. */
const SPECS: Spec[] = [
  { goal: 'rescue', people: 1, time: 30 },
  { goal: 'rescue', people: 2, groups: [W(1)], time: 40 },
  { goal: 'supply', crates: 3, groups: [W(1)], time: 30 },
  { goal: 'rescue', people: 2, groups: [W(1), W(1)], time: 45 },
  { goal: 'clear', groups: [W(2), W(1)], time: 35 },
  { goal: 'supply', crates: 4, groups: [W(2)], time: 45 },
  { goal: 'rescue', people: 3, groups: [W(2), R(1)], time: 60 },
  { goal: 'survive', waves: { groups: [W(2), W(2), R(1)], every: 12 }, time: 45 },
  { goal: 'rescue', people: 3, groups: [W(2), W(1), R(1)], time: 70 },
  { goal: 'rescue', people: 4, crates: 2, groups: [W(2), W(2), R(1)], time: 80 },
  // round 3: new kinds of Khokhle, one at a time, and the first things to use
  { goal: 'rescue', people: 2, groups: [C(1), C(1), W(1)], time: 55, style: { w: 22, h: 14, clutter: 14 } },
  { goal: 'clear', groups: [S(1), W(2)], time: 50 },
  { goal: 'supply', crates: 3, groups: [B(1), W(1)], time: 50 },
  { goal: 'clear', groups: [H(1), W(1)], time: 55 },
  { goal: 'rescue', people: 3, groups: [S(1), W(2), C(1)], time: 75 },
  { goal: 'survive', waves: { groups: [W(2), B(1), H(1), R(2)], every: 11 }, time: 50 },
  { goal: 'rescue', people: 4, crates: 1, groups: [H(1), W(2), B(1), C(1)], time: 90 },
];
/** The team grows: the doctor alone, then the farmer joins (mission 4), then the engineer (mission 7). */
const TEAM_AT = (id: number): LevelDef['team'] => (id >= 7 ? ['doctor', 'farmer', 'engineer'] : id >= 4 ? ['doctor', 'farmer'] : ['doctor']);
/** From mission 11 there are firecrackers to throw, and the engineer has bamboo traps to set. */
const ITEMS_AT = (id: number): LevelDef['items'] => (id >= 11 ? { crackers: 2, traps: 2 } : undefined);
export const HAND_MADE: LevelDef[] = SPECS.map((sp, i) => build(i + 1, 1, i + 1, sp, { team: TEAM_AT(i + 1), items: ITEMS_AT(i + 1) }));

/** How many missions exist so far (players never see this number). Region 1 is complete; regions 2-10 come in later rounds. */
export const MADE_REGIONS = 1;
export function levelsAvailable(): number { return MADE_REGIONS * REGION_SIZE; }
const made = new Map<number, LevelDef>();
export function getLevel(n: number): LevelDef {
  if (!Number.isInteger(n) || n < 1 || n > levelsAvailable()) throw new Error(`No mission ${n}`);
  if (n <= HAND_MADE.length) return HAND_MADE[n - 1];
  let l = made.get(n);
  if (!l) { l = makeMission(n); if (made.size > 200) made.clear(); made.set(n, l); }
  return l;
}
export const regionOf = (n: number) => Math.ceil(n / REGION_SIZE);
