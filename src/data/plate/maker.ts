// Copy of skrimfront src/lib/plate (Shaadi Plate Stack rules), kept the same so the server can replay the daily plate. Re-copy when the app rules change.
/**
 * Shaadi Plate Stack — the plate maker. Every plate after the hand-made ones
 * comes from its number and a seed, so the same plate is the same on every
 * phone and on the server. Something new arrives every 10 plates (a dish,
 * a hall obstacle), every 10th plate is a challenge (a longer walk), every
 * 100th is a boss (the mega buffet) and plate 1,000 is the wedding finale.
 */
import { hash, int, pick, rng, sample, type Rand } from './rng.js';
import { dishOf, type DishKind } from './dishes.js';
import type { Bump, Goal, PlateDef } from './sim.js';

export const WEDDING_SIZE = 1_000;

/** The dishes of each wedding, in the order they arrive (a new one every 10 plates). */
export const POOLS: DishKind[][] = [
  // 1. neighbourhood wedding hall
  ['rice', 'dal', 'roti', 'paneer', 'salad', 'puri', 'papad', 'samosa', 'gulab', 'jalebi', 'laddoo', 'raita', 'barfi'],
  // 2. North Indian wedding buffet: naan, paneer and chaat
  ['naan', 'paneer', 'dal', 'rice', 'chaat', 'samosa', 'raita', 'salad', 'jalebi', 'gulab', 'papad', 'biryani', 'barfi'],
  // 3. Gujarati and Rajasthani wedding: thalis with many small bowls
  ['dhokla', 'dal', 'puri', 'rice', 'raita', 'papad', 'barfi', 'samosa', 'laddoo', 'jalebi', 'salad', 'chaat', 'payasam'],
  // 4. Bengali wedding: fish, rice and a dessert table
  ['rice', 'fish', 'dal', 'puri', 'salad', 'rasgulla', 'papad', 'payasam', 'paneer', 'barfi', 'gulab', 'chaat', 'laddoo'],
  // 5. South Indian wedding: banana leaves, dosa, idli and payasam
  ['idli', 'dosa', 'rice', 'dal', 'payasam', 'papad', 'raita', 'salad', 'laddoo', 'puri', 'jalebi', 'chaat', 'barfi'],
  // 6. Kerala sadya: everything on one leaf, nothing over the edge
  ['rice', 'sambar', 'avial', 'papad', 'payasam', 'idli', 'dal', 'salad', 'laddoo', 'puri', 'raita', 'jalebi', 'barfi'],
  // 7. Hyderabadi wedding: biryani that spreads and kebabs that roll
  ['biryani', 'kebab', 'raita', 'naan', 'salad', 'paneer', 'dal', 'chaat', 'gulab', 'samosa', 'papad', 'jalebi', 'barfi'],
  // 8. Goan beach wedding: windy evening, sand underfoot
  ['rice', 'fish', 'bebinca', 'puri', 'salad', 'kebab', 'chaat', 'dal', 'samosa', 'paneer', 'gulab', 'barfi', 'raita'],
  // 9. Hill wedding in the cold: momos and thukpa, slippery floors
  ['momo', 'thukpa', 'rice', 'dal', 'roti', 'samosa', 'salad', 'paneer', 'jalebi', 'gulab', 'laddoo', 'raita', 'barfi'],
  // 10. The big destination wedding: the longest buffet and the busiest hall
  ['biryani', 'naan', 'paneer', 'dosa', 'idli', 'dhokla', 'chaat', 'fish', 'momo', 'rasgulla', 'jalebi', 'gulab', 'payasam'],
];
/** Who walks into you in each wedding's hall (a new one every 30 plates). */
export const BUMPERS: Bump['who'][][] = [
  ['kid', 'waiter', 'aunty', 'photographer', 'dancer'],
  ['kid', 'drummer', 'dancer', 'waiter', 'cousin'],
  ['kid', 'aunty', 'dancer', 'waiter', 'photographer'],
  ['kid', 'cousin', 'waiter', 'aunty', 'drummer'],
  ['kid', 'step', 'waiter', 'aunty', 'cousin'],
  ['kid', 'step', 'aunty', 'waiter', 'cousin'],
  ['kid', 'dancer', 'waiter', 'drummer', 'photographer'],
  ['kid', 'dancer', 'waiter', 'cousin', 'photographer'],
  ['kid', 'waiter', 'aunty', 'cousin', 'step'],
  ['kid', 'dancer', 'drummer', 'photographer', 'cousin'],
];

/**
 * What makes each wedding different, on top of its dishes and its hall:
 * rush = a faster buffet line, bowls = a thali's bowls hold runny food,
 * sweetTable = the end of the line is the dessert table, extra = more dishes,
 * push = harder bumps, edge = nothing may hang over the leaf's edge, wind =
 * a sea breeze that sways the tower, slippery = a cold, slippery floor that
 * makes balancing harder, speed = how fast you walk (sand is slower),
 * crowd = more people in the hall.
 */
export interface WeddingRule { rush: number; bowls: boolean; sweetTable: boolean; extra: number; push: number; edge?: boolean; wind?: number; slippery?: number; speed?: number; crowd?: number }
export const RULES: WeddingRule[] = [
  { rush: 0, bowls: false, sweetTable: false, extra: 0, push: 0 },
  { rush: 6, bowls: false, sweetTable: false, extra: 0, push: 0.05 },
  { rush: 0, bowls: true, sweetTable: false, extra: 2, push: 0 },
  { rush: 2, bowls: false, sweetTable: true, extra: 1, push: 0.03 },
  { rush: 3, bowls: false, sweetTable: false, extra: 1, push: 0.06 },
  { rush: 2, bowls: false, sweetTable: false, extra: 2, push: 0.04, edge: true },
  { rush: 4, bowls: false, sweetTable: false, extra: 1, push: 0.08 },
  { rush: 3, bowls: false, sweetTable: false, extra: 1, push: 0.05, wind: 0.5, speed: 120 },
  { rush: 3, bowls: false, sweetTable: false, extra: 1, push: 0.06, slippery: 0.5 },
  { rush: 6, bowls: false, sweetTable: true, extra: 3, push: 0.08, crowd: 3, wind: 0.2, slippery: 0.2 },
];
export const ruleOf = (w: number): WeddingRule => RULES[Math.min(RULES.length, w) - 1];

export type PlateKindOf = 'normal' | 'challenge' | 'boss' | 'finale';
export function kindOf(local: number): PlateKindOf {
  return local === WEDDING_SIZE ? 'finale' : local % 100 === 0 ? 'boss' : local % 10 === 0 ? 'challenge' : 'normal';
}

/** The dishes that have arrived by this plate of the wedding. */
export function poolAt(w: number, local: number): DishKind[] {
  const pool = POOLS[Math.min(POOLS.length, w) - 1];
  return pool.slice(0, Math.min(pool.length, 4 + Math.floor((local - 1) / 10)));
}
export function bumpersAt(w: number, local: number): Bump['who'][] {
  const b = BUMPERS[Math.min(BUMPERS.length, w) - 1];
  return b.slice(0, Math.min(b.length, 1 + Math.floor(local / 30)));
}

function goalFor(r: Rand, local: number, kinds: DishKind[], kind: PlateKindOf): Goal {
  const n = kinds.length;
  if (kind === 'boss' || kind === 'finale') return { kind: 'count', n: kind === 'finale' ? 9 : 7 + Math.min(2, Math.floor(local / 400)) };
  const choices: Goal['kind'][] = ['count'];
  if (local >= 10) choices.push('set');
  if (local >= 20) choices.push('height');
  if (local >= 30 && kinds.filter((k) => dishOf(k).sweet).length >= 2) choices.push('sweets');
  if (local >= 40) choices.push('exact');
  const g = pick(r, choices);
  const hard = Math.min(1, local / 1000);
  switch (g) {
    case 'count': return { kind: 'count', n: Math.max(2, Math.min(n, Math.round(n * (0.45 + 0.3 * hard)))) };
    case 'set': return { kind: 'set', dishes: sample(r, [...new Set(kinds)], Math.min(3, 2 + Math.floor(hard * 2))) };
    case 'height': return { kind: 'height', cm: 8 + Math.round(hard * 14) + int(r, 0, 4) };
    case 'sweets': return { kind: 'sweets', n: Math.min(kinds.filter((k) => dishOf(k).sweet).length, 2 + Math.floor(hard * 2)) };
    case 'exact': {
      const pickK = sample(r, [...new Set(kinds)], Math.min(4, 2 + Math.floor(hard * 2)));
      const order: Partial<Record<DishKind, number>> = {};
      for (const k of pickK) order[k] = Math.min(kinds.filter((x) => x === k).length, 1 + (r() < hard * 0.5 ? 1 : 0));
      return { kind: 'exact', order };
    }
  }
}

/** Plate `local` (1 … 1,000) of wedding `w`. `offset` picks another seed when the checker turned one down. */
export function makePlate(w: number, local: number, offset = 0): PlateDef {
  const id = (w - 1) * WEDDING_SIZE + local;
  const seed = hash(`plate:${w}:${local}:${offset}`);
  const r = rng(seed);
  const kind = kindOf(local);
  const hard = Math.min(1, local / 1000) + (w - 1) * 0.04;
  const pool = poolAt(w, local);
  const rule = ruleOf(w);
  const count = kind === 'finale' ? 36 : kind === 'boss' ? 30 : 4 + Math.min(6, Math.floor(local / 120)) + int(r, 0, 2) + rule.extra;
  const kinds: DishKind[] = Array.from({ length: count }, () => pick(r, pool));
  // the dessert table: the last third of the line is sweets
  if (rule.sweetTable) {
    const sweets = pool.filter((k) => dishOf(k).sweet);
    if (sweets.length) for (let i = Math.floor(count * 0.67); i < count; i++) kinds[i] = pick(r, sweets);
  }
  // the dish that just arrived shows up on the first plate after it does
  if (local % 10 === 1 && local > 1) kinds[int(r, 0, count - 1)] = pool[pool.length - 1];
  const gap = Math.max(0.72, 1.35 - hard * 0.5) * (kind === 'boss' || kind === 'finale' ? 0.8 : 1) * (rule.rush ? 0.92 : 1);
  const belt = 24 + Math.min(14, hard * 14) + rule.rush;
  const dishes = kinds.map((k, i) => ({ kind: k, at: 1.5 + i * gap }));
  let length = 420 + Math.min(500, local * 0.6) + (w - 1) * 20;
  if (kind === 'challenge') length *= 1.6;
  if (kind === 'boss') length *= 1.3;
  if (kind === 'finale') length *= 1.8;
  const nb = Math.min(8, 1 + Math.floor(local / 90)) + (rule.crowd ?? 0) + (kind === 'challenge' ? 1 : 0) + (kind === 'boss' ? 2 : 0) + (kind === 'finale' ? 3 : 0);
  const who = bumpersAt(w, local);
  const bumps: Bump[] = Array.from({ length: nb }, (_, i) => ({
    at: Math.round(((i + 0.5 + (r() - 0.5) * 0.6) / nb) * (length - 80) + 40),
    push: (r() < 0.5 ? -1 : 1) * (0.3 + Math.min(0.45, hard * 0.45) + r() * 0.15 + rule.push),
    who: pick(r, who),
  })).sort((a, b) => a.at - b.at);
  const goal = goalFor(r, local, kinds, kind);
  return {
    id, wedding: w, seed, plate: 'steel', belt, dishes, walk: { length: Math.round(length), speed: rule.speed ?? 140, bumps }, goal, kind,
    ...(rule.bowls ? { bowls: true } : {}), ...(rule.edge ? { edge: true } : {}), ...(rule.wind ? { wind: rule.wind } : {}), ...(rule.slippery ? { slippery: rule.slippery } : {}),
  };
}
