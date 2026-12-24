// Copied from the app (skrimfront src/lib/vanik). Keep the two in step:
// the server runs these same rules for games with friends.
/**
 * Vanik — hundi credit, Shreni guild works and rivers.
 *
 * Hundi: borrow play ₹ from the town's sahukar and pay it back within 3
 * seasons. Paying on time raises your trust, so the next hundi costs less.
 * Missing it lowers your trust and your Pratishtha.
 *
 * Shreni: traders give money to shared works (a stepwell, a dharamshala, a
 * school, a bridge, a clinic, a clean-water works). Everyone who helped gains
 * Pratishtha, and the town is happier once the work is built.
 *
 * Rivers: a handloom workshop dyes cloth, and in a river town the dye makes
 * the water dirty and the town unhappy, unless a clean-water works is built.
 */
import { hash, rng } from './rng.js';
import { ALL_GOODS, GOODS, type GoodId } from './goods.js';
import type { ScenarioDef, Town } from './sim.js';

export const HUNDI_AMOUNT = 60;
export const HUNDI_SEASONS = 3;
export const TRUST_MAX = 5;
/** What a hundi costs to pay back: 25% at trust 0, 5% less for each trust level (never under 5%). */
export function hundiOwed(trust: number): number {
  const rate = Math.max(0.05, 0.25 - 0.05 * trust);
  return Math.round(HUNDI_AMOUNT * (1 + rate));
}

export type WorkKind = 'stepwell' | 'dharamshala' | 'school' | 'bridge' | 'clinic' | 'cleanwater';
export interface WorkDef { id: number; town: number; kind: WorkKind; cost: number }
export const WORK_EMOJI: Record<WorkKind, string> = { stepwell: '🪜', dharamshala: '🏠', school: '🏫', bridge: '🌉', clinic: '🏥', cleanwater: '💧' };
/** Each gift to a guild work is this much play ₹. */
export const GIFT = 20;
/** Pratishtha for each gift, and for each finished work you helped. */
export const GIFT_POINTS = 4;
export const BUILT_POINTS = 8;

/** Goods whose workshops dirty a river town's water. */
export const DIRTY_GOODS: GoodId[] = ALL_GOODS.filter((g) => GOODS[g].dirty);

/** The guild works of a scenario: the map's own list, or two chosen from the seed. Every river town gets a clean-water works. */
export function worksFor(def: ScenarioDef): WorkDef[] {
  if (def.works) return def.works;
  const r = rng(hash(def.seed, 0x5e1));
  const kinds: WorkKind[] = ['stepwell', 'dharamshala', 'school', 'bridge', 'clinic'];
  const out: WorkDef[] = [];
  const towns = [...def.towns];
  for (let i = 0; i < 2 && towns.length; i++) {
    const t = towns.splice(Math.floor(r() * towns.length), 1)[0];
    const kind = kinds[Math.floor(r() * kinds.length)];
    out.push({ id: out.length, town: t.id, kind, cost: 80 + 20 * Math.floor(r() * 3) });
  }
  for (const t of def.towns) if (t.river) out.push({ id: out.length, town: t.id, kind: 'cleanwater', cost: 80 });
  return out;
}

export const isRiverTown = (t: Town) => !!t.river;
