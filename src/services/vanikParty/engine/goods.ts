// Copied from the app (skrimfront src/lib/vanik). Keep the two in step:
// the server runs these same rules for games with friends.
/**
 * Vanik — the goods. Round 1 has the first three, from the Deccan plateau,
 * and Age 2 adds groundnut oil; later regions add more (about 30 in the whole game).
 * Prices are play ₹ inside the game: never real money.
 */
export type GoodId = 'kapas' | 'jowar' | 'handloom' | 'oil';

export interface GoodDef {
  id: GoodId;
  emoji: string;
  /** what one unit sells for at its own town's haat (play ₹) */
  base: number;
  /** what a workshop for it costs to build (play ₹) */
  workshopCost: number;
  /** units a workshop makes each season */
  rate: number;
  /** the first age it can be made in (1 if not given) */
  age?: 1 | 2 | 3;
}

export const GOODS: Record<GoodId, GoodDef> = {
  kapas: { id: 'kapas', emoji: '☁️', base: 8, workshopCost: 40, rate: 2 },
  jowar: { id: 'jowar', emoji: '🌾', base: 6, workshopCost: 30, rate: 3 },
  handloom: { id: 'handloom', emoji: '🧵', base: 15, workshopCost: 60, rate: 1 },
  // groundnut oil, pressed in Age 2 and later
  oil: { id: 'oil', emoji: '🫙', base: 12, workshopCost: 50, rate: 2, age: 2 },
};

export const goodOf = (id: GoodId) => GOODS[id];
/** The most units one workshop keeps waiting to be sold. */
export const STOCK_CAP = 6;
/** The most units one cart carries in one sale. */
export const CART_LOAD = 3;
/** A town can hold this many workshops in all (yours and rivals'). */
export const TOWN_SLOTS = 2;
/** Each step along a road adds this much to the price, since goods are scarcer far from where they are made. */
export const PRICE_PER_HOP = 3;
