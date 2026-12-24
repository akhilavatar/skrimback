// Copied from the app (skrimfront src/lib/vanik). Keep the two in step:
// the server runs these same rules for games with friends.
/**
 * Vanik — the rules of one scenario. Everything here is plain data and pure
 * functions (no drawing, no React), so the same rules run on the phone, in
 * the checker and in the tests.
 *
 * A turn: you take 2 actions (build a workshop, build a route, sell, or
 * pass). Then each bot trader takes 2. When everyone has played, the season
 * ends: every workshop makes its goods and every town's haat wants goods
 * again. After the last season the scenario ends and Pratishtha (good name)
 * is counted.
 *
 * Money is play ₹ inside the game. It is never real money.
 */
import { CART_LOAD, GOODS, PRICE_PER_HOP, STOCK_CAP, TOWN_SLOTS, type GoodId } from './goods.js';
import { BOOST_PRICE, cardFor, FARM_GOODS, farmChange, type SeasonCard } from './seasons.js';
import { MILL_COST_TIMES, MILL_RATE_TIMES, ONLINE_BONUS, ONLINE_LOAD, RAIL_COST_TIMES, SOLAR_COST, SOLAR_POINTS, TRAIN_LOAD, WAREHOUSE_CAP, WAREHOUSE_COST, type Age } from './ages.js';
import { BOATMAN_SAVES, MUNIM_PER_SEASON, STATIONMASTER_TIMES } from './kit.js';
import { regionOf } from './regions.js';
import { BUILT_POINTS, DIRTY_GOODS, GIFT, GIFT_POINTS, HUNDI_AMOUNT, HUNDI_SEASONS, hundiOwed, TRUST_MAX, worksFor, type WorkDef } from './shreni.js';

export interface Town {
  id: number;
  /** a key for the town's name in i18n (towns are fictional) */
  name: string;
  /** position on the map, about 0 to 10 each way */
  x: number;
  y: number;
  /** goods that workshops can make here */
  makes: GoodId[];
  /** units of each good this town's haat buys each season */
  wants: Partial<Record<GoodId, number>>;
  /** on a river: dye from handloom workshops dirties its water */
  river?: boolean;
}

export type RouteKind = 'cart' | 'boat';
export interface Link { id: number; a: number; b: number; kind: RouteKind; cost: number }

/**
 * The kinds of goal a scenario can have (24). The scenario maker picks one
 * that fits the age, and never the same kind twice in a row on a map.
 */
export const GOAL_KINDS = [
  'money', 'towns', 'pratishtha', 'workshops', 'beat', 'trade', 'guild', 'gifts', 'happy', 'clean', 'debtfree', 'units',
  'sell_kapas', 'sell_jowar', 'sell_handloom', 'sell_oil', 'mills', 'rails', 'solar', 'online', 'festival', 'network', 'roads', 'reach',
] as const;
/** Any good can be a "sell this many" goal in the regions that make it. */
export type GoalKind = (typeof GOAL_KINDS)[number] | `sell_${GoodId}`;
/** town: for "reach" goals, the town to serve */
export interface Goal { kind: GoalKind; target: number; town?: number }

/**
 * Rival traders' styles: the careful one who keeps money back, the fast
 * builder, the river baron who loves roads and boats, and the guild leader
 * who wants to serve every town.
 */
export type BotStyle = 'careful' | 'builder' | 'baron' | 'guild';
export type BotLevel = 'easy' | 'medium' | 'hard';
export interface BotDef { name: string; style: BotStyle; level: BotLevel; start: number; money: number }

export interface ScenarioDef {
  /** overall scenario number (1 to 10,000), or 0 for a practice map */
  level: number;
  region: number;
  seed: number;
  towns: Town[];
  links: Link[];
  /** seasons in the scenario */
  turns: number;
  actions: number;
  start: { town: number; money: number };
  bots: BotDef[];
  goal: Goal;
  /** fixed season cards (hand-made scenarios and tests); otherwise they come from the seed */
  cards?: SeasonCard[];
  /** guild works (otherwise chosen from the seed) */
  works?: WorkDef[];
  /** the age the scenario is set in (1 if not given) */
  age?: Age;
  /**
   * Games with friends: the people playing, in seat order (player 0, 1, …),
   * each with a start town and money. Bots fill the seats after them.
   * Solo scenarios leave this out: you are player 0.
   */
  humans?: { name: string; start: number; money: number }[];
}

export interface Workshop { id: number; owner: number; town: number; good: GoodId; stock: number; /** a mill (Age 2) makes twice as much */ mill?: boolean }
export interface Player {
  id: number;
  name: string;
  bot: { style: BotStyle; level: BotLevel } | null;
  start: number;
  money: number;
  /** ids of the links this player has built */
  routes: number[];
  /** towns this player has sold to at least once */
  served: number[];
  /** all play ₹ earned from sales */
  earned: number;
  /** all play ₹ spent on building */
  spent: number;
  /** trust with the sahukars, 0 to 5: a higher trust makes hundi cheaper */
  trust: number;
  /** the hundi you owe now, if any: what to pay and the last season to pay it */
  hundi: { owed: number; due: number } | null;
  /** hundis paid back on time (promises kept) and missed */
  kept: number;
  broken: number;
  /** play ₹ given to each guild work (work id -> ₹) */
  gifts: Record<number, number>;
  /** your routes turned into railways (Age 2) */
  rails: number[];
  /** units sold of each good, by digital order, and to towns with a fair or festival order */
  units: Partial<Record<GoodId, number>>;
  onlineUnits: number;
  festivalUnits: number;
  /** helpers that travel with you (your munim, boatman and so on) */
  helpers: string[];
  /** towns where you have a warehouse (Age 3) */
  warehouses: number[];
}

export type Action =
  | { kind: 'sell'; workshop: number; to: number }
  | { kind: 'workshop'; town: number; good: GoodId }
  | { kind: 'route'; link: number }
  | { kind: 'hundi' }
  | { kind: 'repay' }
  | { kind: 'fund'; work: number }
  | { kind: 'mill'; workshop: number }
  | { kind: 'rail'; link: number }
  | { kind: 'warehouse'; town: number }
  | { kind: 'solar'; town: number }
  | { kind: 'online'; workshop: number; to: number }
  | { kind: 'pass' };

export interface LogLine { turn: number; who: number; k: string; p: Record<string, string | number> }
/** A sale, for the cart animation: goods went from one town to another. */
export interface Trip { who: number; from: number; to: number; good: GoodId; units: number; path: number[] }

export interface State {
  def: ScenarioDef;
  /** the season being played, 1 to def.turns */
  turn: number;
  /** the player whose turn it is (0 = you) */
  current: number;
  actionsLeft: number;
  players: Player[];
  workshops: Workshop[];
  /** town id -> good -> units its haat still buys this season */
  demand: Record<number, Partial<Record<GoodId, number>>>;
  /** units of each good each town has bought this season (prices fall as a haat fills) */
  bought: Record<number, Partial<Record<GoodId, number>>>;
  /** this season's card: the monsoon and the towns that want extra */
  card: SeasonCard;
  over: boolean;
  log: LogLine[];
  trips: Trip[];
  nextId: number;
  /** guild works and the play ₹ given to each so far */
  works: WorkDef[];
  funded: Record<number, number>;
  /** town -> the player who built its solar park (Age 3) */
  solar: Record<number, number>;
}

export const ageOf = (def: ScenarioDef): Age => def.age ?? 1;

// ---------------------------------------------------------------- setup

export function newGame(def: ScenarioDef, opts: { helpers?: string[] } = {}): State {
  const fresh = { routes: [], served: [], earned: 0, spent: 0, trust: 1, hundi: null, kept: 0, broken: 0, gifts: {}, rails: [], warehouses: [], units: {}, onlineUnits: 0, festivalUnits: 0, helpers: [] };
  const people = def.humans ?? [{ name: 'you', start: def.start.town, money: def.start.money }];
  const humans: Player[] = people.map((h, i) => ({ id: i, name: h.name, bot: null, start: h.start, money: h.money, ...fresh, routes: [], served: [], gifts: {}, rails: [], warehouses: [], units: {}, helpers: i === 0 && !def.humans ? [...(opts.helpers ?? [])] : [] }));
  const bots: Player[] = def.bots.map((b, i) => ({ id: people.length + i, name: b.name, bot: { style: b.style, level: b.level }, start: b.start, money: b.money, ...fresh, routes: [], served: [], gifts: {}, rails: [], warehouses: [], units: {}, helpers: [] }));
  const card = cardFor(def, 1);
  return {
    def, turn: 1, current: 0, actionsLeft: def.actions, players: [...humans, ...bots], workshops: [],
    demand: freshDemand(def, card), bought: {}, card, over: false, log: [], trips: [], nextId: 1,
    works: worksFor(def), funded: {}, solar: {},
  };
}

function freshDemand(def: ScenarioDef, card: SeasonCard): State['demand'] {
  const d: State['demand'] = {};
  for (const t of def.towns) d[t.id] = { ...t.wants };
  // in a dry season every haat that eats the region's staple food (and every market town) wants one more
  const food = regionOf(def.region).staple;
  if (card.monsoon === 'dry') for (const t of def.towns) if (d[t.id][food] !== undefined || t.makes.length === 0) d[t.id][food] = (d[t.id][food] ?? 0) + 1;
  for (const b of card.boosts) d[b.town][b.good] = (d[b.town][b.good] ?? 0) + b.extra;
  return d;
}

/** Hill cart roads this long or longer close in a heavy monsoon, in hill regions. */
export const HILL_ROAD_COST = 30;
/** A link that can't be used this season: river boats in a heavy monsoon, and in hill regions the long hill roads too (landslides). */
export function closed(s: State, linkId: number): boolean {
  if (s.card.monsoon !== 'heavy') return false;
  const l = linkOf(s.def, linkId);
  return l.kind === 'boat' || (!!regionOf(s.def.region).hillRoads && l.cost >= HILL_ROAD_COST);
}

export function clone(s: State): State {
  return {
    ...s,
    players: s.players.map((p) => ({ ...p, routes: [...p.routes], served: [...p.served], gifts: { ...p.gifts }, hundi: p.hundi ? { ...p.hundi } : null, rails: [...p.rails], warehouses: [...p.warehouses], units: { ...p.units }, helpers: [...p.helpers] })),
    funded: { ...s.funded },
    solar: { ...s.solar },
    workshops: s.workshops.map((w) => ({ ...w })),
    demand: Object.fromEntries(Object.entries(s.demand).map(([k, v]) => [k, { ...v }])),
    bought: Object.fromEntries(Object.entries(s.bought).map(([k, v]) => [k, { ...v }])),
    log: s.log.slice(-40),
    trips: [],
  };
}

// ---------------------------------------------------------------- the map

export const townOf = (def: ScenarioDef, id: number) => def.towns.find((t) => t.id === id)!;
export const linkOf = (def: ScenarioDef, id: number) => def.links.find((l) => l.id === id)!;

/** Towns a player can reach: their start town and every town joined to it by their own routes. */
export function network(s: State, who: number): Set<number> {
  const p = s.players[who];
  const seen = new Set<number>([p.start]);
  let grew = true;
  while (grew) {
    grew = false;
    for (const id of p.routes) {
      const l = linkOf(s.def, id);
      if (seen.has(l.a) && !seen.has(l.b)) { seen.add(l.b); grew = true; }
      if (seen.has(l.b) && !seen.has(l.a)) { seen.add(l.a); grew = true; }
    }
  }
  return seen;
}

/** Steps along a player's own routes from one town to every town they reach (0 for the town itself). */
export function hops(s: State, who: number, from: number): Map<number, number> {
  const p = s.players[who];
  const dist = new Map<number, number>([[from, 0]]);
  const queue = [from];
  while (queue.length) {
    const at = queue.shift()!;
    for (const id of p.routes) {
      if (closed(s, id)) continue;
      const l = linkOf(s.def, id);
      const next = l.a === at ? l.b : l.b === at ? l.a : -1;
      if (next >= 0 && !dist.has(next)) { dist.set(next, dist.get(at)! + 1); queue.push(next); }
    }
  }
  return dist;
}

/** The towns a cart passes through on the shortest way along a player's routes. */
export function pathOf(s: State, who: number, from: number, to: number): number[] {
  const p = s.players[who];
  const prev = new Map<number, number>([[from, -1]]);
  const queue = [from];
  while (queue.length) {
    const at = queue.shift()!;
    if (at === to) break;
    for (const id of p.routes) {
      if (closed(s, id)) continue;
      const l = linkOf(s.def, id);
      const next = l.a === at ? l.b : l.b === at ? l.a : -1;
      if (next >= 0 && !prev.has(next)) { prev.set(next, at); queue.push(next); }
    }
  }
  if (!prev.has(to)) return [from];
  const path: number[] = [];
  for (let at = to; at !== -1; at = prev.get(at)!) path.unshift(at);
  return path;
}

export const workshopsIn = (s: State, town: number) => s.workshops.filter((w) => w.town === town);
export const freeSlots = (s: State, town: number) => TOWN_SLOTS - workshopsIn(s, town).length;

/** What one unit of a good sells for in a town some steps away from where it was made (before the haat's mood). */
export function unitPrice(good: GoodId, steps: number): number {
  return GOODS[good].base + PRICE_PER_HOP * steps;
}

/**
 * The price at a town this season: the base price and the distance, plus a
 * bonus where the season card says the town wants extra, less ₹1 for every
 * 2 units the haat has already bought this season (prices fall as it fills).
 */
export function marketPrice(s: State, town: number, good: GoodId, steps: number): number {
  const boost = s.card.boosts.some((b) => b.town === town && b.good === good) ? BOOST_PRICE : 0;
  const fill = Math.floor((s.bought[town]?.[good] ?? 0) / 2);
  return Math.max(1, unitPrice(good, steps) + boost - fill);
}

// ---------------------------------------------------------------- actions

/** Every action the player whose turn it is can take now. */
export function legalActions(s: State): Action[] {
  if (s.over) return [];
  const who = s.current;
  const p = s.players[who];
  const net = network(s, who);
  const out: Action[] = [];
  // sell: any of your workshops with goods, to any town you reach that wants them
  for (const w of s.workshops) {
    if (w.owner !== who || w.stock <= 0) continue;
    for (const [to] of hops(s, who, w.town)) {
      if ((s.demand[to]?.[w.good] ?? 0) > 0) out.push({ kind: 'sell', workshop: w.id, to });
    }
  }
  // build a workshop in a town you reach, if it has room and you have the money
  for (const tid of net) {
    if (freeSlots(s, tid) <= 0) continue;
    const t = townOf(s.def, tid);
    for (const g of t.makes) {
      if ((GOODS[g].age ?? 1) > ageOf(s.def)) continue;
      if (p.money >= GOODS[g].workshopCost && !s.workshops.some((w) => w.owner === who && w.town === tid && w.good === g)) out.push({ kind: 'workshop', town: tid, good: g });
    }
  }
  // build a route that starts in your network
  for (const l of s.def.links) {
    if (p.routes.includes(l.id) || p.money < routeCost(l, p)) continue;
    if (net.has(l.a) || net.has(l.b)) out.push({ kind: 'route', link: l.id });
  }
  const age = ageOf(s.def);
  if (age >= 2) {
    // mills from your own workshops, railways from your own cart roads
    for (const w of s.workshops) if (w.owner === who && !w.mill && p.money >= millCost(w.good)) out.push({ kind: 'mill', workshop: w.id });
    for (const id of p.routes) { const l = linkOf(s.def, id); if (l.kind === 'cart' && !p.rails.includes(id) && p.money >= railCost(l, p)) out.push({ kind: 'rail', link: id }); }
  }
  if (age >= 3) {
    for (const tid of net) {
      if (!p.warehouses.includes(tid) && p.money >= WAREHOUSE_COST && s.workshops.some((w) => w.owner === who && w.town === tid)) out.push({ kind: 'warehouse', town: tid });
      if (s.solar[tid] === undefined && p.money >= SOLAR_COST) out.push({ kind: 'solar', town: tid });
    }
    // digital orders: a little, to any town that wants it, no road needed
    for (const w of s.workshops) {
      if (w.owner !== who || w.stock <= 0) continue;
      for (const t of s.def.towns) if (t.id !== w.town && (s.demand[t.id]?.[w.good] ?? 0) > 0) out.push({ kind: 'online', workshop: w.id, to: t.id });
    }
  }
  // hundi: borrow when you owe none; pay back any time before it is due
  if (!p.hundi) out.push({ kind: 'hundi' });
  else if (p.money >= p.hundi.owed) out.push({ kind: 'repay' });
  // give to a guild work in a town you reach that isn't built yet
  for (const w of s.works) {
    if (net.has(w.town) && !workBuilt(s, w.id) && p.money >= GIFT) out.push({ kind: 'fund', work: w.id });
  }
  out.push({ kind: 'pass' });
  return out;
}

export const millCost = (g: GoodId) => Math.round(GOODS[g].workshopCost * MILL_COST_TIMES);
export const railCost = (l: Link, p?: Player) => Math.round(l.cost * (p?.helpers.includes('stationmaster') ? STATIONMASTER_TIMES : RAIL_COST_TIMES));
/** What a route costs a player (the boatman saves on river boats). */
export const routeCost = (l: Link, p?: Player) => Math.max(5, l.cost - (l.kind === 'boat' && p?.helpers.includes('boatman') ? BOATMAN_SAVES : 0));
export const stockCap = (s: State, w: Workshop) => (s.players[w.owner].warehouses.includes(w.town) || w.mill ? WAREHOUSE_CAP : STOCK_CAP);

export const workBuilt = (s: State, id: number) => (s.funded[id] ?? 0) >= (s.works.find((w) => w.id === id)?.cost ?? Infinity);

export function sameAction(a: Action, b: Action): boolean {
  if (a.kind !== b.kind) return false;
  if (a.kind === 'sell' && b.kind === 'sell') return a.workshop === b.workshop && a.to === b.to;
  if (a.kind === 'workshop' && b.kind === 'workshop') return a.town === b.town && a.good === b.good;
  if (a.kind === 'route' && b.kind === 'route') return a.link === b.link;
  if (a.kind === 'fund' && b.kind === 'fund') return a.work === b.work;
  if (a.kind === 'mill' && b.kind === 'mill') return a.workshop === b.workshop;
  if (a.kind === 'rail' && b.kind === 'rail') return a.link === b.link;
  if ((a.kind === 'warehouse' && b.kind === 'warehouse') || (a.kind === 'solar' && b.kind === 'solar')) return a.town === b.town;
  if (a.kind === 'online' && b.kind === 'online') return a.workshop === b.workshop && a.to === b.to;
  return true;
}

export function isLegal(s: State, a: Action): boolean { return legalActions(s).some((x) => sameAction(x, a)); }

/** How a sale would go, without making it: units, price each, money in. */
export function salePreview(s: State, workshop: number, to: number): { units: number; price: number; money: number; steps: number } | null {
  const w = s.workshops.find((x) => x.id === workshop);
  if (!w) return null;
  const steps = hops(s, w.owner, w.town).get(to);
  if (steps === undefined) return null;
  const units = Math.min(loadFor(s, w.owner, w.town, to), w.stock, s.demand[to]?.[w.good] ?? 0);
  const price = marketPrice(s, to, w.good, steps) + (s.players[w.owner].helpers.includes('dalal') && steps > 0 ? 1 : 0);
  return { units, price, money: units * price, steps };
}

/** A cart carries 3 units; a train carries 6 when every step of the way is your railway. */
export function loadFor(s: State, who: number, from: number, to: number): number {
  if (from === to) return CART_LOAD;
  const p = s.players[who];
  const path = pathOf(s, who, from, to);
  for (let i = 1; i < path.length; i++) {
    const l = s.def.links.find((x) => p.routes.includes(x.id) && ((x.a === path[i - 1] && x.b === path[i]) || (x.b === path[i - 1] && x.a === path[i])));
    if (!l || !p.rails.includes(l.id)) return CART_LOAD;
  }
  return TRAIN_LOAD;
}

/** How a digital order would go: units, price each, money in. */
export function onlinePreview(s: State, workshop: number, to: number): { units: number; price: number; money: number } | null {
  const w = s.workshops.find((x) => x.id === workshop);
  if (!w) return null;
  const units = Math.min(ONLINE_LOAD, w.stock, s.demand[to]?.[w.good] ?? 0);
  const price = Math.max(1, GOODS[w.good].base + ONLINE_BONUS - Math.floor((s.bought[to]?.[w.good] ?? 0) / 2));
  return { units, price, money: units * price };
}

/** Takes one action for the player whose turn it is and returns the new state. Unknown or illegal actions throw. */
export function act(s0: State, a: Action): State {
  if (!isLegal(s0, a)) throw new Error('That move is not allowed now.');
  const s = clone(s0);
  const who = s.current;
  const p = s.players[who];
  const line = (k: string, pp: Record<string, string | number> = {}) => s.log.push({ turn: s.turn, who, k, p: pp });
  if (a.kind === 'sell') {
    const w = s.workshops.find((x) => x.id === a.workshop)!;
    const pv = salePreview(s, a.workshop, a.to)!;
    w.stock -= pv.units;
    s.demand[a.to][w.good] = (s.demand[a.to][w.good] ?? 0) - pv.units;
    s.bought[a.to] = { ...(s.bought[a.to] ?? {}), [w.good]: (s.bought[a.to]?.[w.good] ?? 0) + pv.units };
    p.money += pv.money; p.earned += pv.money;
    p.units[w.good] = (p.units[w.good] ?? 0) + pv.units;
    if (s.card.boosts.some((b) => b.town === a.to && b.good === w.good)) p.festivalUnits += pv.units;
    if (!p.served.includes(a.to)) p.served.push(a.to);
    s.trips.push({ who, from: w.town, to: a.to, good: w.good, units: pv.units, path: pathOf(s, who, w.town, a.to) });
    line('logSold', { n: pv.units, good: w.good, town: townOf(s.def, a.to).name, money: pv.money });
  } else if (a.kind === 'workshop') {
    const cost = GOODS[a.good].workshopCost;
    p.money -= cost; p.spent += cost;
    s.workshops.push({ id: s.nextId++, owner: who, town: a.town, good: a.good, stock: 0 });
    line('logWorkshop', { good: a.good, town: townOf(s.def, a.town).name, money: cost });
  } else if (a.kind === 'route') {
    const l = linkOf(s.def, a.link);
    const cost = routeCost(l, p);
    p.money -= cost; p.spent += cost;
    p.routes.push(l.id);
    line(l.kind === 'boat' ? 'logBoat' : 'logRoad', { a: townOf(s.def, l.a).name, b: townOf(s.def, l.b).name, money: cost });
  } else if (a.kind === 'mill') {
    const w = s.workshops.find((x) => x.id === a.workshop)!;
    const cost = millCost(w.good);
    p.money -= cost; p.spent += cost; w.mill = true;
    line('logMill', { good: w.good, town: townOf(s.def, w.town).name, money: cost });
  } else if (a.kind === 'rail') {
    const l = linkOf(s.def, a.link);
    const cost = railCost(l, p);
    p.money -= cost; p.spent += cost; p.rails.push(l.id);
    line('logRail', { a: townOf(s.def, l.a).name, b: townOf(s.def, l.b).name, money: cost });
  } else if (a.kind === 'warehouse') {
    p.money -= WAREHOUSE_COST; p.spent += WAREHOUSE_COST; p.warehouses.push(a.town);
    line('logWarehouse', { town: townOf(s.def, a.town).name, money: WAREHOUSE_COST });
  } else if (a.kind === 'solar') {
    p.money -= SOLAR_COST; p.spent += SOLAR_COST; s.solar[a.town] = who;
    line('logSolar', { town: townOf(s.def, a.town).name, money: SOLAR_COST });
  } else if (a.kind === 'online') {
    const w = s.workshops.find((x) => x.id === a.workshop)!;
    const pv = onlinePreview(s, a.workshop, a.to)!;
    w.stock -= pv.units;
    s.demand[a.to][w.good] = (s.demand[a.to][w.good] ?? 0) - pv.units;
    s.bought[a.to] = { ...(s.bought[a.to] ?? {}), [w.good]: (s.bought[a.to]?.[w.good] ?? 0) + pv.units };
    p.money += pv.money; p.earned += pv.money;
    p.units[w.good] = (p.units[w.good] ?? 0) + pv.units; p.onlineUnits += pv.units;
    if (!p.served.includes(a.to)) p.served.push(a.to);
    line('logOnline', { n: pv.units, good: w.good, town: townOf(s.def, a.to).name, money: pv.money });
  } else if (a.kind === 'hundi') {
    const owed = hundiOwed(p.trust + (p.helpers.includes('sahukar') ? 1 : 0));
    p.money += HUNDI_AMOUNT;
    p.hundi = { owed, due: Math.min(s.def.turns, s.turn + HUNDI_SEASONS - 1) };
    line('logHundi', { money: HUNDI_AMOUNT, owed, due: p.hundi.due });
  } else if (a.kind === 'repay') {
    const owed = p.hundi!.owed;
    p.money -= owed; p.hundi = null; p.kept += 1; p.trust = Math.min(TRUST_MAX, p.trust + 1);
    line('logRepay', { money: owed });
  } else if (a.kind === 'fund') {
    const w = s.works.find((x) => x.id === a.work)!;
    p.money -= GIFT; p.gifts[w.id] = (p.gifts[w.id] ?? 0) + GIFT;
    s.funded[w.id] = (s.funded[w.id] ?? 0) + GIFT;
    line(workBuilt(s, w.id) ? 'logWorkDone' : 'logFund', { work: w.kind, town: townOf(s.def, w.town).name, money: GIFT });
  } else {
    line('logPass');
  }
  s.actionsLeft -= 1;
  if (s.actionsLeft <= 0) nextPlayer(s);
  return s;
}

function nextPlayer(s: State) {
  s.current += 1;
  s.actionsLeft = s.def.actions;
  if (s.current >= s.players.length) endSeason(s);
}

/** The season ends: workshops make goods, haats want goods again, and the next season starts (or the scenario ends). */
function endSeason(s: State) {
  for (const p of s.players) if (p.helpers.includes('munim')) { p.money += MUNIM_PER_SEASON; }
  for (const w of s.workshops) w.stock = Math.min(stockCap(s, w), w.stock + rateOf(s, w.good) * (w.mill ? MILL_RATE_TIMES : 1));
  // a hundi that falls due is paid from your money if you can; otherwise it is broken
  for (const p of s.players) {
    // (at the end of the scenario every hundi falls due)
    if (!p.hundi || (p.hundi.due > s.turn && s.turn < s.def.turns)) continue;
    if (p.money >= p.hundi.owed) { p.money -= p.hundi.owed; p.kept += 1; p.trust = Math.min(TRUST_MAX, p.trust + 1); s.log.push({ turn: s.turn, who: p.id, k: 'logRepay', p: { money: p.hundi.owed } }); }
    else { p.money = 0; p.broken += 1; p.trust = Math.max(0, p.trust - 2); s.log.push({ turn: s.turn, who: p.id, k: 'logBroken', p: {} }); }
    p.hundi = null;
  }
  s.current = 0;
  if (s.turn >= s.def.turns) { s.over = true; return; }
  s.turn += 1;
  s.card = cardFor(s.def, s.turn);
  s.demand = freshDemand(s.def, s.card);
  s.bought = {};
}

/** Units a workshop of this good makes at the end of this season (the monsoon changes farm goods). */
export function rateOf(s: State, good: GoodId): number {
  const r = GOODS[good].rate + (FARM_GOODS.includes(good) ? farmChange(s.card) : 0);
  return Math.max(0, r);
}

// ---------------------------------------------------------------- score

export interface Pratishtha {
  towns: number; jobs: number; trade: number;
  /** guild gifts, finished works you helped, and solar parks you built */
  guild: number;
  /** hundis paid on time, less hundis missed */
  promises: number;
  /** towns you serve that are happy */
  happy: number;
  /** dirty rivers from your dye workshops (a minus) */
  rivers: number;
  total: number;
}

/** A dye workshop or any mill dirties a river town's water. */
export const dirties = (w: Workshop) => !!w.mill || DIRTY_GOODS.includes(w.good);

/** True when a river town's water is dirty: a dye workshop there and no clean-water works built. */
export function dirtyRiver(s: State, town: number): boolean {
  const t = townOf(s.def, town);
  if (!t.river) return false;
  const clean = s.works.some((w) => w.town === town && w.kind === 'cleanwater' && workBuilt(s, w.id));
  return !clean && s.workshops.some((w) => w.town === town && dirties(w));
}

/** A town's happiness: jobs, finished guild works, and minus 2 for dirty water. */
export function happiness(s: State, town: number): number {
  const jobs = s.workshops.filter((w) => w.town === town).length;
  const works = s.works.filter((w) => w.town === town && workBuilt(s, w.id)).length * 2;
  const sun = s.solar[town] !== undefined ? 2 : 0;
  return jobs + works + sun - (dirtyRiver(s, town) ? 2 : 0);
}

/**
 * Pratishtha (good name): towns you served, the work your workshops give,
 * your trade, your guild works, promises kept, happy towns you serve, and
 * minus dirty rivers and broken hundis.
 */
export function pratishtha(s: State, who: number): Pratishtha {
  const p = s.players[who];
  const towns = p.served.length * 10;
  // a mill gives twice the jobs of a workshop
  const jobs = s.workshops.filter((w) => w.owner === who).reduce((n, w) => n + (w.mill ? 8 : 4), 0);
  const trade = Math.floor(p.earned / 10);
  let guild = Object.values(s.solar).filter((o) => o === who).length * SOLAR_POINTS;
  for (const [id, gave] of Object.entries(p.gifts)) {
    guild += Math.floor(gave / GIFT) * GIFT_POINTS;
    if (gave > 0 && workBuilt(s, Number(id))) guild += BUILT_POINTS;
  }
  const promises = p.kept * 6 - p.broken * 15;
  const happy = p.served.filter((t) => happiness(s, t) >= 2).length * 2;
  const dirty = s.workshops.filter((w) => w.owner === who && dirties(w) && dirtyRiver(s, w.town)).length;
  const rivers = dirty ? -6 * dirty : 0;
  return { towns, jobs, trade, guild, promises, happy, rivers, total: towns + jobs + trade + guild + promises + happy + rivers };
}

/** How far you got toward the goal (the same number the goal's target counts). */
export function goalValue(s: State, goal: Goal, who = 0): number {
  const p = s.players[who];
  const P = () => pratishtha(s, who).total;
  const count = (xs: Record<string, number> | Partial<Record<string, number>>) => Object.values(xs).reduce((t: number, v) => t + (v ?? 0), 0);
  if (goal.kind.startsWith('sell_')) return p.units[goal.kind.slice(5) as GoodId] ?? 0;
  switch (goal.kind) {
    case 'money': return p.money;
    case 'towns': return p.served.length;
    case 'pratishtha': return P();
    case 'workshops': return s.workshops.filter((w) => w.owner === who).length;
    case 'beat': {
      // the target is a lead over the best rival, in Pratishtha
      const best = Math.max(0, ...s.players.filter((x) => x.id !== who).map((x) => pratishtha(s, x.id).total));
      return P() - best;
    }
    case 'trade': return p.earned;
    case 'guild': return Object.entries(p.gifts).filter(([id, g]) => g > 0 && workBuilt(s, Number(id))).length;
    case 'gifts': return count(p.gifts);
    case 'happy': return p.served.filter((t) => happiness(s, t) >= 2).length;
    case 'clean': return s.workshops.some((w) => w.owner === who && dirties(w) && dirtyRiver(s, w.town)) ? 0 : P();
    case 'debtfree': return p.hundi || p.broken ? 0 : P();
    case 'units': return count(p.units);
    case 'mills': return s.workshops.filter((w) => w.owner === who && w.mill).length;
    case 'rails': return p.rails.length;
    case 'solar': return Object.values(s.solar).filter((o) => o === who).length;
    case 'online': return p.onlineUnits;
    case 'festival': return p.festivalUnits;
    case 'network': return network(s, who).size;
    case 'roads': return p.routes.length;
    case 'reach': return goal.town !== undefined && p.served.includes(goal.town) ? P() : 0;
  }
  return 0;
}

export function goalMet(s: State, who = 0): boolean { return goalValue(s, s.def.goal, who) >= s.def.goal.target; }

/** 1 star for meeting the goal, 2 or 3 for beating it well. */
export function starsFor(s: State): 0 | 1 | 2 | 3 {
  if (!s.over || !goalMet(s)) return 0;
  const g = s.def.goal;
  const v = goalValue(s, g);
  const extra = g.kind === 'beat' ? v - g.target : g.target > 0 ? v / g.target : 1;
  if (g.kind === 'beat') return extra >= 30 ? 3 : extra >= 12 ? 2 : 1;
  return extra >= 1.35 ? 3 : extra >= 1.15 ? 2 : 1;
}

/** The score sent to the leaderboard: Pratishtha, plus 200 for meeting the goal, plus 50 a star. */
export function scoreFor(s: State): number {
  const stars = starsFor(s);
  return Math.min(10_000, pratishtha(s, 0).total + (stars > 0 ? 200 + 50 * stars : 0));
}
