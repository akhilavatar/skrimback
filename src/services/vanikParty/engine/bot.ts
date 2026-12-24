// Copied from the app (skrimfront src/lib/vanik). Keep the two in step:
// the server runs these same rules for games with friends.
/**
 * Vanik — how the bot traders choose their moves, and the "good trader" the
 * checker uses to prove every scenario's goal can be reached.
 *
 * Each move is given a value in Pratishtha points (₹10 of trade = 1 point,
 * a new town served = 10, a workshop = 4) and the best one is taken. Easy
 * bots look less far ahead and sometimes waste a move; later rounds add bots
 * with their own styles.
 */
import { GOODS, type GoodId } from './goods.js';
import { MILL_RATE_TIMES, SOLAR_COST, SOLAR_POINTS, WAREHOUSE_COST } from './ages.js';
import { BUILT_POINTS, DIRTY_GOODS, GIFT, GIFT_POINTS, HUNDI_AMOUNT, HUNDI_SEASONS, hundiOwed } from './shreni.js';
import { rng } from './rng.js';
import { act, hops, legalActions, linkOf, marketPrice, millCost, network, onlinePreview, railCost, salePreview, townOf, type Action, type BotLevel, type BotStyle, type State } from './sim.js';

export interface Brain {
  /** how much a future sale counts against a sale now (0 to 1) */
  future: number;
  /** chance of a careless move */
  slip: number;
  /** extra wish to reach new towns */
  explore: number;
  /** how much it likes building workshops, roads and boats, and selling now */
  workshop: number;
  road: number;
  boat: number;
  sell: number;
  /** play ₹ it keeps back and won't spend on building */
  reserve: number;
  /** how much it likes guild works and borrowing hundi */
  guild: number;
  borrow: number;
}

const BASE: Brain = { future: 0.75, slip: 0, explore: 1, workshop: 1, road: 1, boat: 1, sell: 1, reserve: 0, guild: 1, borrow: 1 };

/** The checker's good trader. */
export const GOOD_TRADER: Brain = BASE;

/** What each style changes from a plain trader. */
const STYLE: Record<BotStyle, Partial<Brain>> = {
  careful: { reserve: 40, sell: 1.15, workshop: 0.9, road: 0.85, borrow: 0 },
  builder: { workshop: 1.45, future: 0.85, road: 0.9, borrow: 1.4, guild: 0.7 },
  baron: { road: 1.35, boat: 1.8, explore: 1.3, workshop: 0.9 },
  guild: { explore: 1.6, road: 1.15, sell: 1.05, guild: 1.8 },
};
/** How sharp a rival is at each level. */
const LEVEL: Record<BotLevel, Partial<Brain>> = {
  easy: { future: 0.45, slip: 0.25 },
  medium: { future: 0.6, slip: 0.1 },
  hard: { future: 0.75, slip: 0 },
};

export function brainFor(style: BotStyle, level: BotLevel): Brain {
  const st = STYLE[style], lv = LEVEL[level];
  return { ...BASE, ...st, future: (lv.future ?? BASE.future) * ((st.future ?? 0.75) / 0.75), slip: lv.slip ?? 0 };
}

/** Kept for older callers: the good trader and an easy careful rival. */
export const BRAINS: Record<'good' | 'easy', Brain> = { good: GOOD_TRADER, easy: brainFor('careful', 'easy') };

/** The best price a player could get for a good made in a town, over the towns they reach, and how many units those towns take each season. */
function outlet(s: State, who: number, town: number, good: GoodId, extra: number[] = []): { price: number; units: number } {
  const p = s.players[who];
  const routes = extra.length ? [...p.routes, ...extra] : p.routes;
  const s2 = extra.length ? { ...s, players: s.players.map((x, i) => (i === who ? { ...x, routes } : x)) } : s;
  let price = 0, units = 0;
  for (const [to, steps] of hops(s2, who, town)) {
    const want = (townOf(s.def, to).wants[good] ?? 0) + (s.card.boosts.find((b) => b.town === to && b.good === good)?.extra ?? 0);
    if (want <= 0) continue;
    units += want;
    price = Math.max(price, marketPrice(s, to, good, steps));
  }
  return { price, units };
}

/** Seasons left in which a workshop built now still has goods to sell. */
const sellSeasons = (s: State) => Math.max(0, s.def.turns - s.turn);

export function valueOf(s: State, a: Action, brain: Brain): number {
  const who = s.current;
  const p = s.players[who];
  if (a.kind === 'pass') return 0;
  if (a.kind === 'repay') return 6 + 1;
  if (a.kind === 'hundi') {
    // borrow only when there is something good to build with it, and time to pay it back
    if (brain.borrow <= 0 || s.def.turns - s.turn < HUNDI_SEASONS) return -1;
    const best = legalActions({ ...s, players: s.players.map((x, i) => (i === who ? { ...x, money: x.money + HUNDI_AMOUNT } : x)) })
      .filter((m) => m.kind === 'workshop').reduce((v, m) => Math.max(v, valueOf(s, m, { ...brain, reserve: 0 })), 0);
    const cost = (hundiOwed(p.trust) - HUNDI_AMOUNT) / 10;
    return best > 3 ? (best - cost - 2) * brain.borrow * 0.6 : -1;
  }
  if (a.kind === 'fund') {
    const w = s.works.find((x) => x.id === a.work)!;
    if (p.money - GIFT < brain.reserve) return -1;
    const left = w.cost - (s.funded[w.id] ?? 0);
    // gifts near the end of a work count more, and a clean-water works saves your own dye shops' good name
    const near = left <= GIFT ? BUILT_POINTS : left <= 3 * GIFT ? 3 : 0;
    const mine = w.kind === 'cleanwater' && s.workshops.some((x) => x.owner === who && x.town === w.town && DIRTY_GOODS.includes(x.good)) ? 6 : 0;
    // money kept at the end counts for nothing, so spare money is best given to the guild
    const spare = p.money - GIFT >= 80 ? 0 : 2.5;
    return (GIFT_POINTS + near + mine) * brain.guild - spare;
  }
  if (a.kind === 'online') {
    const pv = onlinePreview(s, a.workshop, a.to)!;
    return (pv.money / 10) * brain.sell + (p.served.includes(a.to) ? 0 : 10 * Math.min(1.3, brain.explore));
  }
  if (a.kind === 'mill') {
    const w = s.workshops.find((x) => x.id === a.workshop)!;
    const o = outlet(s, who, w.town, w.good);
    const extra = Math.min(GOODS[w.good].rate * (MILL_RATE_TIMES - 1), Math.max(0, o.units - GOODS[w.good].rate));
    const dirty = townOf(s.def, w.town).river ? 6 : 0;
    return (4 + (extra * o.price * sellSeasons(s) * brain.future) / 10) * brain.workshop - millCost(w.good) / 10 - dirty;
  }
  if (a.kind === 'rail') {
    const l = linkOf(s.def, a.link);
    const busy = s.workshops.filter((w) => w.owner === who && (w.town === l.a || w.town === l.b) && (w.mill || GOODS[w.good].rate >= 3)).length;
    return (busy * 1.6 * sellSeasons(s) * brain.future) * brain.road - railCost(l) / 10;
  }
  if (a.kind === 'warehouse') {
    const here = s.workshops.filter((w) => w.owner === who && w.town === a.town && w.stock >= 4).length;
    return here * 0.8 * sellSeasons(s) * brain.future - WAREHOUSE_COST / 10;
  }
  if (a.kind === 'solar') {
    if (p.money - SOLAR_COST < Math.max(40, brain.reserve)) return -1;
    return (SOLAR_POINTS + (p.served.includes(a.town) ? 2 : 0)) * brain.guild - (p.money - SOLAR_COST >= 80 ? 0 : 3);
  }
  if (a.kind === 'sell') {
    const pv = salePreview(s, a.workshop, a.to)!;
    return (pv.money / 10) * brain.sell + (p.served.includes(a.to) ? 0 : 10 * Math.min(1.3, brain.explore));
  }
  if (a.kind === 'workshop') {
    const g = GOODS[a.good];
    if (p.money - g.workshopCost < brain.reserve) return -1;
    const o = outlet(s, who, a.town, a.good);
    if (o.units <= 0) return -1;
    const perSeason = Math.min(g.rate, o.units) * o.price;
    const dirty = DIRTY_GOODS.includes(a.good) && townOf(s.def, a.town).river ? 6 : 0;
    const left = sellSeasons(s);
    if (left <= 0) return 4 - g.workshopCost / 10 - 1 - dirty;
    return (4 + (perSeason * left * brain.future) / 10) * brain.workshop - g.workshopCost / 10 - dirty;
  }
  // a route: the new towns it reaches, and what your workshops could sell there
  const l = linkOf(s.def, a.link);
  if (p.money - l.cost < brain.reserve) return -1;
  // keep enough for a first workshop
  if (!s.workshops.some((w) => w.owner === who)) {
    const cheapest = Math.min(...[...network(s, who), l.a, l.b].flatMap((t) => townOf(s.def, t).makes.map((g) => GOODS[g].workshopCost)), Infinity);
    if (p.money - l.cost < cheapest) return -1;
  }
  const net = network(s, who);
  const fresh = net.has(l.a) && net.has(l.b) ? [] : [net.has(l.a) ? l.b : l.a];
  if (!fresh.length) return -2;
  const left = sellSeasons(s) + 1;
  let gain = 0;
  for (const w of s.workshops) {
    if (w.owner !== who) continue;
    const before = outlet(s, who, w.town, w.good);
    const after = outlet(s, who, w.town, w.good, [l.id]);
    gain += (Math.max(0, after.units - before.units) * GOODS[w.good].base + Math.max(0, after.price - before.price) * GOODS[w.good].rate) * left / 10;
  }
  // a town you could also build in, and serve for the first time
  const t = townOf(s.def, fresh[0]);
  const hope = (t.makes.length ? 3 : 0) + (Object.keys(t.wants).length ? 6 : 0);
  const like = l.kind === 'boat' ? brain.boat : brain.road;
  return (gain * brain.future + hope * brain.explore * Math.min(1, left / 3)) * like - l.cost / 10;
}

/** The bot's move for the player whose turn it is. */
export function chooseAction(s: State, brain: Brain, roll: () => number): Action {
  const moves = legalActions(s);
  if (brain.slip > 0 && roll() < brain.slip) {
    // a careless move: the first sale it sees, or a pass
    return moves.find((m) => m.kind === 'sell') ?? { kind: 'pass' };
  }
  let best: Action = { kind: 'pass' }, bestV = 0;
  for (const m of moves) {
    const v = valueOf(s, m, brain);
    if (v > bestV + 1e-9) { best = m; bestV = v; }
  }
  return best;
}

/** A fair bot that plays a friend's turn when they are away. */
export const STAND_IN: Brain = brainFor('guild', 'medium');

/** Plays every bot until a person's turn comes (or the scenario ends). */
export function playBots(s0: State): State {
  let s = s0;
  let guard = 0;
  while (!s.over && s.players[s.current].bot && guard++ < 200) {
    const p = s.players[s.current];
    const roll = rng(s.def.seed * 31 + s.turn * 7 + p.id * 101 + s.actionsLeft);
    s = act(s, chooseAction(s, p.bot ? brainFor(p.bot.style, p.bot.level) : GOOD_TRADER, roll));
  }
  return s;
}

/** The move the bot whose turn it is would make now (null on a person's turn). */
export function botMove(s: State): Action | null {
  if (s.over || !s.players[s.current].bot) return null;
  const p = s.players[s.current];
  const roll = rng(s.def.seed * 31 + s.turn * 7 + p.id * 101 + s.actionsLeft);
  return chooseAction(s, p.bot ? brainFor(p.bot.style, p.bot.level) : GOOD_TRADER, roll);
}

/** One bot move at a time, for showing the bots' turns slowly. */
export function botStep(s: State): State {
  const a = botMove(s);
  return a ? act(s, a) : s;
}
