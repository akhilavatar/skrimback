/**
 * Sanjeevani — the mission maker. Every mission after the hand-made ones is
 * made from its number: the kind of mission (about 30 kinds), the street,
 * the people, crates and Khokhle, all from a seed, so a mission is the same
 * on every phone. Missions get a little harder through each district and
 * each region. Every 10th mission is a challenge, every 100th a district
 * boss (Bhaari), and every 1,000th the region's finale.
 *
 * Each mission was played through by the checker bot with only the lathi;
 * the few it couldn't pass use another seed (SEED_SKIPS).
 */
import type { Block, Goal, KhokhlaGroup, KhokhlaKind, LevelDef, LevelKind, VehicleKind } from './engine.js';
import { build, type Spec } from './levels.js';
import { openSpots, type Look, type MapStyle } from './mapgen.js';
import { rng } from './rng.js';
import { SEED_SKIPS } from './skips.js';
import { check } from './solver.js';

export const REGION_SIZE = 1000;

/** The Khokhle a region's missions may use, from the local mission where each first appears. */
const KINDS_FROM: [KhokhlaKind, number][] = [['walker', 1], ['runner', 7], ['crawler', 11], ['screamer', 12], ['bloated', 13], ['helmet', 14]];

interface Template {
  key: string; goal: Goal;
  people?: [number, number]; crates?: [number, number];
  /** extra weight for some Khokhle in this kind */
  favour?: Partial<Record<KhokhlaKind, number>>;
  /** how many groups at the start (before the difficulty is added) */
  groups?: number;
  waves?: boolean;
  style?: Partial<MapStyle>;
}
/** The kinds of mission. The key names the mission's title. */
export const TEMPLATES: Template[] = [
  { key: 'street_rescue', goal: 'rescue', people: [1, 2], groups: 1 },
  { key: 'family', goal: 'rescue', people: [3, 4], groups: 1 },
  { key: 'doctor_call', goal: 'rescue', people: [1, 1], groups: 3 },
  { key: 'crowd', goal: 'rescue', people: [4, 5], groups: 2 },
  { key: 'rooftops', goal: 'rescue', people: [2, 3], groups: 2, style: { clutter: 14 } },
  { key: 'school_bus', goal: 'rescue', people: [3, 4], groups: 1, waves: true },
  { key: 'night_search', goal: 'rescue', people: [2, 3], groups: 2, favour: { crawler: 4 } },
  { key: 'market', goal: 'rescue', people: [2, 3], groups: 2, style: { clutter: 16 } },
  { key: 'bus_stand', goal: 'rescue', people: [3, 4], groups: 2, favour: { runner: 3 } },
  { key: 'well', goal: 'rescue', people: [1, 2], groups: 2, style: { water: true } },
  { key: 'mill', goal: 'rescue', people: [2, 3], groups: 2, favour: { helmet: 3 } },
  { key: 'medicine_run', goal: 'supply', crates: [2, 3], groups: 1 },
  { key: 'ration_run', goal: 'supply', crates: [3, 4], groups: 2 },
  { key: 'fuel_run', goal: 'supply', crates: [2, 3], groups: 2, favour: { bloated: 3 } },
  { key: 'water_cans', goal: 'supply', crates: [3, 5], groups: 1, style: { water: true } },
  { key: 'tool_crates', goal: 'supply', crates: [3, 4], groups: 2, favour: { helmet: 2 } },
  { key: 'radio_parts', goal: 'supply', crates: [2, 4], groups: 2, favour: { screamer: 3 } },
  { key: 'herb_crates', goal: 'supply', crates: [3, 4], groups: 2, favour: { crawler: 2 } },
  { key: 'clear_lane', goal: 'clear', groups: 2 },
  { key: 'helmet_patrol', goal: 'clear', groups: 2, favour: { helmet: 4 } },
  { key: 'screamer_nest', goal: 'clear', groups: 2, favour: { screamer: 4 } },
  { key: 'bloated_alley', goal: 'clear', groups: 2, favour: { bloated: 4 } },
  { key: 'runner_pack', goal: 'clear', groups: 2, favour: { runner: 4 } },
  { key: 'clear_bridge', goal: 'clear', groups: 2, style: { water: true } },
  { key: 'hold_gate', goal: 'survive', waves: true },
  { key: 'long_night', goal: 'survive', waves: true, favour: { crawler: 3 } },
  { key: 'horde', goal: 'survive', waves: true, favour: { runner: 2 } },
  { key: 'rescue_supply', goal: 'rescue', people: [2, 3], crates: [1, 2], groups: 2 },
  { key: 'chai_break', goal: 'supply', crates: [4, 5], groups: 1 },
  { key: 'last_bus', goal: 'rescue', people: [4, 5], groups: 1, waves: true, favour: { runner: 2 } },
];

/** How each region's streets look. */
export const REGION_LOOK: Look[] = ['city', 'village', 'delta', 'delta', 'ghat', 'desert', 'farm', 'delta', 'tea', 'himalaya'];
/** Which Khokhle can appear at a local mission (1..1000) of a region. The water ones rise in the delta regions. */
export function kindsAt(local: number, region: number): KhokhlaKind[] {
  const ks = KINDS_FROM.filter(([, at]) => region > 1 || local >= at).map(([k]) => k);
  if (region >= 3 && REGION_LOOK[region - 1] === 'delta' && local >= 5) ks.push('jal');
  return ks;
}

const pick = <T,>(r: () => number, xs: T[]) => xs[Math.floor(r() * xs.length)];
const between = (r: () => number, [a, b]: [number, number]) => a + Math.floor(r() * (b - a + 1));

/** How hard a mission is, 0..1: up through each district (100 missions) and through the region, and a little more for each region. */
export function difficulty(local: number, region: number): number {
  const inDistrict = ((local - 1) % 100) / 99, district = Math.floor((local - 1) / 100) / 9;
  return Math.min(1, 0.15 + district * 0.45 + inDistrict * 0.2 + (region - 1) * 0.04);
}

export function makeMission(n: number, skip = SEED_SKIPS[n] ?? 0): LevelDef {
  const region = Math.ceil(n / REGION_SIZE), local = n - (region - 1) * REGION_SIZE;
  return makeFrom({ n, region, local, seed: region * 20000 + local * 13 + skip * 7 });
}

/** Makes a mission for a region and a place in it (which sets how hard it is), from a seed. `kind` forces the kind (the daily outbreak is always a normal mission). */
export function makeFrom(o: { n: number; region: number; local: number; seed: number; kind?: LevelKind; template?: number }): LevelDef {
  const { n, region, local, seed } = o;
  const r = rng(seed * 7 + 3);
  const d = difficulty(local, region);
  const kinds = kindsAt(local, region);
  const kind: LevelKind = o.kind ?? (local % 1000 === 0 ? 'finale' : local % 100 === 0 ? 'boss' : local % 10 === 0 ? 'challenge' : 'normal');
  const tpl = kind === 'boss' || kind === 'finale' ? null : TEMPLATES[o.template ?? (local * 7 + Math.floor(r() * 5)) % TEMPLATES.length];
  const choose = (favour: Partial<Record<KhokhlaKind, number>> = {}): KhokhlaKind => {
    const bag: KhokhlaKind[] = [];
    for (const k of kinds) { const w = (k === 'walker' ? 3 : 2) + (favour[k] ?? 0); for (let i = 0; i < w; i++) bag.push(k); }
    return pick(r, bag);
  };
  const group = (favour?: Partial<Record<KhokhlaKind, number>>): KhokhlaGroup => {
    const k = choose(favour);
    const most = k === 'helmet' || k === 'bloated' ? 1 : k === 'runner' ? 2 : 3;
    return { kind: k, count: 1 + Math.floor(r() * Math.min(most, 1 + d * 2.5)) };
  };
  let sp: Spec;
  if (!tpl) {
    // a district boss: Bhaari with a few Khokhle around; the finale adds more that keep coming
    // the very last mission, at the top of the Himalaya: Mahakhokhla, the great hollow one
    const last = region === 10 && kind === 'finale';
    const groups: KhokhlaGroup[] = [{ kind: last ? 'mahakhokhla' : 'bhaari', count: 1 }, group(), group()];
    const style: MapStyle = { w: 22, h: 14, clutter: 10, look: REGION_LOOK[region - 1] ?? 'city' };
    sp = kind === 'finale'
      ? { goal: 'clear', groups: [...groups, group()], waves: { groups: [group(), group(), group()], every: 14 }, time: 120, title: 'finale', style }
      : { goal: 'clear', groups, time: 80, title: 'boss', style };
  } else {
    const extra = Math.floor(d * 3 + (kind === 'challenge' ? 1 : 0));
    const groups = tpl.goal === 'survive' ? [] : Array.from({ length: (tpl.groups ?? 1) + extra }, () => group(tpl.favour));
    const people = tpl.people ? between(r, tpl.people) : 0;
    const crates = tpl.crates ? between(r, tpl.crates) : 0;
    const waveCount = tpl.goal === 'survive' ? 3 + Math.floor(d * 3) + (kind === 'challenge' ? 1 : 0) : tpl.waves ? 1 + Math.floor(d * 2) : 0;
    const waves = waveCount ? { groups: Array.from({ length: waveCount }, () => group(tpl.favour)), every: tpl.goal === 'survive' ? 11 : 15 } : undefined;
    const style: MapStyle = { w: 22, h: 14, clutter: 10, look: REGION_LOOK[region - 1] ?? 'city', ...tpl.style };
    // time: enough to walk to everyone and back, with room to fight
    const time = tpl.goal === 'survive' ? Math.max(40, waveCount * 11 + 6)
      : Math.round(30 + people * 9 + crates * 6 + groups.reduce((a, g) => a + g.count, 0) * 4 + (waves ? 15 : 0));
    sp = { goal: tpl.goal, people, crates, groups, waves, style, time, title: `mk_${tpl.key}` };
  }
  const l = build(n, region, seed, sp, {
    team: ['doctor', 'farmer', 'engineer'],
    // the last district of the Himalaya: the team carries the Sanjeevani mist
    items: region === 10 && local > 900 ? { crackers: 2, traps: 2, mist: 2 } : { crackers: 2, traps: 2 },
    kind,
  });
  return addConditions(l, local, region, seed);
}

/**
 * Endless outbreaks, after mission 10,000: missions from any region at full
 * difficulty, one after another. They pay no coins and go on no board.
 */
export function endlessMission(n: number): LevelDef {
  const region = 1 + (n * 7) % 10;
  for (let k = 0; k < 10; k++) {
    const l = makeFrom({ n: 0, region, local: 950 + (n % 49), seed: 900000 + n * 31 + k * 7, kind: 'normal' });
    if (check(l).ok) return { ...l, title: 'endless' };
  }
  return { ...makeFrom({ n: 0, region: 1, local: 951, seed: 900001, kind: 'normal', template: 0 }), title: 'endless' };
}

/** The vehicle each region has most (more come with later regions). */
export const REGION_VEHICLE: VehicleKind[] = ['auto', 'tractor', 'boat', 'boat', 'auto', 'cart', 'tractor', 'boat', 'boat', 'cart'];
/**
 * Weather, night, monsoon floods and vehicles, from their own seed so the
 * street, people and Khokhle stay as they were:
 * - from mission 120: rain (1 in 5) or fog (1 in 7);
 * - from mission 200: night (1 in 5, never on a boss);
 * - streets by water: monsoon flood water from mission 150 (1 in 2);
 * - from mission 150: a vehicle to ride on rescue and supply missions (1 in 3).
 */
export function addConditions(l: LevelDef, local: number, region: number, seed: number): LevelDef {
  const r = rng(seed * 11 + 5);
  const out: LevelDef = { ...l };
  const later = region > 1;
  const w = r();
  // the desert has sandstorms in place of fog; the mountains snow in place of rain
  if (later || local >= 120) out.weather = w < 0.2 ? (region === 10 ? 'snow' : 'rain') : w < 0.34 ? (region === 6 ? 'sand' : 'fog') : undefined;
  if ((later || local >= 200) && l.kind !== 'boss' && l.kind !== 'finale' && r() < 0.2) {
    out.night = true;
    // from region 2 the night ones come out on night missions
    if (later) {
      const at = openSpots(l.map, seed + 11, 1, 6, 3, [...l.people, ...l.crates]);
      if (at.length) out.khokhle = [...l.khokhle, { kind: 'raat', count: 1 + Math.floor(r() * 2), at: at[0] }];
    }
  }
  const watery = l.map.blocks.some((b) => b.kind === 'water');
  if (watery && (later || local >= 150) && r() < 0.5) {
    const at = openSpots(l.map, seed + 9, 2, 3, 4, [...l.people, ...l.crates]);
    out.puddles = at.map((p): Block => ({ x0: p.x - 1.2, z0: p.z - 0.7, x1: p.x + 1.2, z1: p.z + 0.7, kind: 'water' }));
    out.weather = 'rain';
  }
  if ((later || local >= 150) && (l.goal === 'rescue' || l.goal === 'supply') && r() < 0.34) {
    const at = openSpots(l.map, seed + 10, 1, 3, 2, [...l.people, ...l.crates]);
    if (at.length) out.vehicles = [{ kind: REGION_VEHICLE[region - 1] ?? 'auto', x: at[0].x, z: at[0].z }];
  }
  return out;
}
