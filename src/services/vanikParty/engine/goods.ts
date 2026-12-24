// Copied from the app (skrimfront src/lib/vanik). Keep the two in step:
// the server runs these same rules for games with friends.
/**
 * Vanik — the goods. Round 1 has the first three, from the Deccan plateau,
 * and Age 2 adds groundnut oil; each later region adds its own (34 in the whole game).
 * Prices are play ₹ inside the game: never real money.
 */
/** Every good in the game, in a fixed order (the Deccan plateau's first). */
export const ALL_GOODS = [
  'kapas', 'jowar', 'handloom', 'oil',
  // region 2 Konkan coast
  'cashew', 'fish', 'salt', 'kokum',
  // region 3 Gangetic plain
  'sugarcane', 'wheat', 'carpet', 'brass',
  // region 4 Malabar spice coast
  'pepper', 'coconut', 'coir', 'cardamom',
  // region 5 Rann and desert edge
  'wool', 'bajra', 'blockprint',
  // region 6 Bengal delta
  'jute', 'rice', 'terracotta',
  // region 7 Northeast hills
  'tea', 'ginger', 'silk', 'bamboo',
  // region 8 Himalayan foothills
  'apples', 'herbs', 'timber',
  // region 9 Kaveri delta and Coromandel coast
  'bronze',
  // region 10 Central India mineral belt
  'lac', 'forest', 'iron', 'coal',
] as const;
export type GoodId = (typeof ALL_GOODS)[number];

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
  /** grown in fields or orchards, so the monsoon changes how much is made */
  farm?: boolean;
  /** its workshop dirties a river town's water (dyeing, retting, smelting) */
  dirty?: boolean;
}

// four kinds of good, priced alike so every region plays fair:
// a field crop, a staple food, a craft, and a good made from Age 2 on
const crop = (id: GoodId, emoji: string, farm = true): GoodDef => ({ id, emoji, base: 8, workshopCost: 40, rate: 2, farm: farm || undefined });
const staple = (id: GoodId, emoji: string, farm = true): GoodDef => ({ id, emoji, base: 6, workshopCost: 30, rate: 3, farm: farm || undefined });
const craft = (id: GoodId, emoji: string, dirty = false): GoodDef => ({ id, emoji, base: 15, workshopCost: 60, rate: 1, dirty: dirty || undefined });
const late = (id: GoodId, emoji: string, dirty = false): GoodDef => ({ id, emoji, base: 12, workshopCost: 50, rate: 2, age: 2, dirty: dirty || undefined });

export const GOODS: Record<GoodId, GoodDef> = {
  kapas: crop('kapas', '☁️'),
  jowar: staple('jowar', '🌾'),
  handloom: craft('handloom', '🧵', true),
  // groundnut oil, pressed in Age 2 and later
  oil: late('oil', '🫙'),
  cashew: crop('cashew', '🥜'),
  fish: staple('fish', '🐟', false),
  salt: craft('salt', '🧂'),
  kokum: late('kokum', '🍷'),
  sugarcane: crop('sugarcane', '🎋'),
  wheat: staple('wheat', '🌾'),
  carpet: craft('carpet', '🧶', true),
  brass: late('brass', '🏺', true),
  pepper: crop('pepper', '🌶️'),
  coconut: staple('coconut', '🥥'),
  coir: craft('coir', '🪢', true),
  cardamom: late('cardamom', '🫛'),
  wool: crop('wool', '🐑', false),
  bajra: staple('bajra', '🌾'),
  blockprint: late('blockprint', '🎨', true),
  jute: crop('jute', '🌿'),
  rice: staple('rice', '🍚'),
  terracotta: late('terracotta', '🏺'),
  tea: crop('tea', '🍵'),
  ginger: staple('ginger', '🫚'),
  silk: craft('silk', '🧣', true),
  bamboo: late('bamboo', '🎍'),
  apples: crop('apples', '🍎'),
  herbs: staple('herbs', '🌿'),
  timber: late('timber', '🪵'),
  bronze: late('bronze', '🔔', true),
  lac: crop('lac', '🟤', false),
  forest: staple('forest', '🍃'),
  iron: craft('iron', '⚒️', true),
  coal: late('coal', '⛏️', true),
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
