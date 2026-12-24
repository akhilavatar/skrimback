// Copied from the app (skrimfront src/lib/vanik). Keep the two in step:
// the server runs these same rules for games with friends.
/**
 * Vanik — the season card. Each season has a monsoon (good, late, heavy or
 * dry) and one or two towns whose haat wants extra goods (a fair, a wedding
 * season, a festival order). The cards come from the scenario's seed, so a
 * scenario always has the same seasons.
 *
 * - good monsoon: farm workshops (cotton, jowar) make 1 more each.
 * - late monsoon: farm workshops make 1 less.
 * - heavy monsoon: rivers flood, so river boats can't sail this season.
 * - dry season: farm workshops make 1 less and every haat wants 1 more jowar.
 */
import { ALL_GOODS, GOODS, type GoodId } from './goods.js';
import { hash, rng } from './rng.js';
import type { ScenarioDef } from './sim.js';

export type Monsoon = 'good' | 'late' | 'heavy' | 'dry';
export type BoostWhy = 'fair' | 'wedding' | 'festival';
export interface Boost { town: number; good: GoodId; extra: number; why: BoostWhy }
export interface SeasonCard { monsoon: Monsoon; boosts: Boost[] }

/** Goods grown in fields, which the monsoon changes. */
export const FARM_GOODS: GoodId[] = ALL_GOODS.filter((g) => GOODS[g].farm);

export function cardFor(def: ScenarioDef, turn: number): SeasonCard {
  if (def.cards?.[turn - 1]) return def.cards[turn - 1];
  const r = rng(hash(def.seed, turn, 0xca7d));
  const m = r();
  // the first season is always gentle
  const monsoon: Monsoon = turn === 1 ? 'good' : m < 0.45 ? 'good' : m < 0.7 ? 'late' : m < 0.9 ? 'heavy' : 'dry';
  const boosts: Boost[] = [];
  const goods = [...new Set(def.towns.flatMap((t) => t.makes))];
  const n = turn === 1 ? 1 : 1 + (r() < 0.45 ? 1 : 0);
  for (let i = 0; i < n && goods.length; i++) {
    const town = def.towns[Math.floor(r() * def.towns.length)];
    const good = goods[Math.floor(r() * goods.length)];
    if (boosts.some((b) => b.town === town.id)) continue;
    const why: BoostWhy = (['fair', 'wedding', 'festival'] as const)[Math.floor(r() * 3)];
    boosts.push({ town: town.id, good, extra: 2 + Math.floor(r() * 2), why });
  }
  return { monsoon, boosts };
}

/** How much a farm workshop's season changes with the monsoon. */
export function farmChange(card: SeasonCard): number {
  return card.monsoon === 'good' ? 1 : card.monsoon === 'late' || card.monsoon === 'dry' ? -1 : 0;
}

/** Extra play ₹ a unit fetches at a town with a boost for that good. */
export const BOOST_PRICE = 4;
