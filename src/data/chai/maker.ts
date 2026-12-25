// Copy of skrimfront src/lib/chai (Chai Tapri Tycoon's rules), kept the same so the server can replay the daily rush. Re-copy when the app rules change.
/**
 * Chai Tapri Tycoon — the rush maker. Each rush hour is made from its place,
 * its number in the place and a seed, so rush 4,321 is the same for everyone
 * and 10,000 rushes take no space. Rushes get busier as you go: more
 * customers, closer together, more "no sugar" orders and snacks, buses
 * arriving all at once. Something new arrives every 10 rushes (a drink, a
 * snack, a busy bus, rain). Every 10th rush is a challenge, every 100th a
 * boss rush. A rush is kept only if the careful stall keeper (sim.ts) clears
 * it with 3 stars and nobody walking away; otherwise the next seed is tried.
 * The server keeps a copy of these rules (skrimback src/data/chai/).
 */
import { hash, int, rng } from '../arcade/rng.js';
import { carefulInputs, FPS, goalMet, type ChaiLevel, type Goal } from './sim.js';
import { rush, type RushPlan } from './rush.js';
import { placeOf } from './places.js';

export const PLACE_SIZE = 1_000;
export type Thing = { drink: number } | { snack: number } | 'bunch' | 'fika' | 'rain' | 'busy';
/** what each place brings, in the order it arrives (one more every 10 rushes, from rush 11) */
export function placeThings(place: number): Thing[] {
  const p = placeOf(place);
  const out: Thing[] = [];
  const drinks = p.menu.slice(2), snacks = p.snacks.slice(1);
  out.push('fika');
  for (let i = 0; i < Math.max(drinks.length, snacks.length); i++) {
    if (drinks[i] !== undefined) out.push({ drink: drinks[i] });
    if (snacks[i] !== undefined) out.push({ snack: snacks[i] });
  }
  if (p.bunch >= 0.3) out.push('bunch');
  if (p.rain) out.push('rain');
  out.push('busy');
  return out;
}
export function thingsAt(place: number, local: number): Thing[] {
  const all = placeThings(place);
  return all.slice(0, Math.min(all.length, Math.floor(Math.max(0, local - 1) / 10)));
}
export const thingName = (x: Thing) => (typeof x === 'string' ? x : 'drink' in x ? `drink${x.drink}` : `snack${x.snack}`);
export function kindOfLocal(local: number): ChaiLevel['kind'] {
  return local >= PLACE_SIZE ? 'finale' : local % 100 === 0 ? 'boss' : local % 10 === 0 ? 'challenge' : 'normal';
}

export function makeRush(place: number, local: number, seedOff = 0): ChaiLevel {
  const seed = hash(`chai:${place}:${local}:${seedOff}`);
  const r = rng(seed ^ 0x5bd1e995);
  const rule = placeOf(place);
  const kind = kindOfLocal(local);
  const things = thingsAt(place, local);
  const has = (t: string) => things.some((x) => x === t);
  const menu = [...rule.menu.slice(0, 2), ...things.flatMap((x) => (typeof x === 'object' && 'drink' in x ? [x.drink] : []))];
  const snacks = [...rule.snacks.slice(0, 1), ...things.flatMap((x) => (typeof x === 'object' && 'snack' in x ? [x.snack] : []))];
  const d = Math.min(1, local / PLACE_SIZE);
  const squeeze = Math.min(1, d * (has('busy') ? 1.1 : 0.8) + (kind === 'boss' || kind === 'finale' ? 0.3 : kind === 'challenge' ? 0.12 : 0) + r() * 0.08);
  const stoves = Math.min(3, rule.stoves + (squeeze > 0.6 ? 1 : 0));
  const n = Math.round(6 + squeeze * 14 + (kind === 'boss' || kind === 'finale' ? 6 : 0));
  // one customer per stove every few seconds, closer together as you go
  const gap = Math.round(((5.6 - 2.4 * squeeze) / stoves) * 2 * 10) / 10;
  const plan: RushPlan = {
    n, stoves, menu, snacks, gap, patience: Math.round((16 - 4 * squeeze) * 10) / 10,
    fika: has('fika') ? 0.15 + 0.25 * r() : 0, snack: snacks.length ? 0.3 + 0.3 * squeeze : 0,
    bunch: has('bunch') ? rule.bunch * (0.5 + squeeze) : 0,
  };
  const goals: Goal[] = [{ kind: 'all' }, { kind: 'perfect', n: Math.ceil(n * 0.8) }, { kind: 'clean' }, { kind: 'earn', n: 0 }];
  const goal = kind === 'boss' || kind === 'finale' ? { kind: 'all' as const } : goals[int(r, 0, 3)];
  return rush((place - 1) * PLACE_SIZE + local, place, seed % 100_000, plan, goal, {
    kind, night: r() < rule.night, rain: has('rain') && r() < 0.5,
  });
}

/** Checks a rush and sets its money goal; null unless the careful keeper clears it with 3 stars and nobody walking away. */
export function checked(l: ChaiLevel): ChaiLevel | null {
  const { state } = carefulInputs(l);
  if (!state.done || state.left > 0 || state.f > 240 * FPS) return null;
  const out: ChaiLevel = l.goal.kind === 'earn' ? { ...l, goal: { kind: 'earn', n: Math.floor((state.earned * 0.75) / 10) * 10 } } : l;
  return goalMet(out, state) && state.misses === 0 ? out : null;
}

export function rushAt(place: number, local: number, seedBase = 0): ChaiLevel {
  for (let off = seedBase; off < seedBase + 16; off++) { const c = checked(makeRush(place, local, off)); if (c) return c; }
  // a calmer rush of the same place
  for (let off = seedBase; off < seedBase + 16; off++) { const c = checked(makeRush(place, Math.min(local, 9), off)); if (c) return { ...c, id: (place - 1) * PLACE_SIZE + local, kind: kindOfLocal(local) }; }
  throw new Error(`No rush ${place}:${local}`);
}
