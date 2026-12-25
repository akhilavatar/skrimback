// Copy of skrimfront src/lib/plate (Shaadi Plate Stack rules), kept the same so the server can replay the daily plate. Re-copy when the app rules change.
/**
 * Shaadi Plate Stack — the rules of one plate. Pure: no screen, no clock,
 * no random numbers. The game steps it 60 times a second, and the server
 * (round 3) replays the same steps from the recorded taps, so the same
 * plate and the same taps always give the same tower.
 *
 * Two parts:
 * 1. The buffet: dishes slide past on the buffet line, one after another.
 *    A tap drops the dish that is over your plate; it lands where it was.
 * 2. The walk: you carry the tower across the hall to your table. Running
 *    kids, the dance floor and the photographer bump it; you tilt the plate
 *    (drag, tilt the phone or the arrow keys) to keep it standing.
 *
 * The tower is one leaning stack: `lean` is how far it leans (radians).
 * A short stack stands up by itself; a tall one falls unless you balance it.
 * When it leans too far the top dish falls off (a spill).
 */
import { dishOf, PLATES, ruleKind, type DishKind, type PlateKind } from './dishes.js';

export const FPS = 60;
export const DT = 1 / FPS;
/** How close (cm, along the line) a dish must be to your plate for a tap to drop it. */
export const REACH = 9;
/** Seconds a dropped dish takes to land. */
export const FALL = 0.3;
/** The pause between the last dish and the walk. */
export const WALK_PAUSE = 0.8;

export type Goal =
  | { kind: 'count'; n: number }
  | { kind: 'height'; cm: number }
  | { kind: 'set'; dishes: DishKind[] }
  | { kind: 'sweets'; n: number }
  | { kind: 'exact'; order: Partial<Record<DishKind, number>> };

export interface Bump {
  /** where in the walk (cm from the buffet) */
  at: number;
  /** which way and how hard: -1 … 1 */
  push: number;
  /** what bumps you, for the pictures (a step is the mandapam's step, not a person) */
  who: 'kid' | 'dancer' | 'photographer' | 'waiter' | 'aunty' | 'drummer' | 'cousin' | 'step';
}

export interface PlateDef {
  /** the overall plate number (1 … 10,000) */
  id: number;
  wedding: number;
  seed: number;
  plate: PlateKind;
  /** cm a second the buffet line moves */
  belt: number;
  /** the dishes, in order, with the second each one is over your plate */
  dishes: { kind: DishKind; at: number }[];
  walk: { length: number; speed: number; bumps: Bump[] };
  goal: Goal;
  kind: 'normal' | 'challenge' | 'boss' | 'finale';
  /** the wedding's thali bowls hold runny food (wedding 3) */
  bowls?: boolean;
  /** a sadya leaf: nothing may hang over the edge of the leaf (wedding 6) */
  edge?: boolean;
  /** a sea breeze that sways the tower on the walk (wedding 8) */
  wind?: number;
  /** a cold, slippery floor: your tilt does less (wedding 9) */
  slippery?: number;
}

/** One dish on the plate, from the bottom up. */
export interface Item { kind: DishKind; o: number; w: number; h: number; mass: number; grip: number; slide: number; dish: number; /** round food keeps rolling while it's on top */ roll: number }

export type DishState =
  | { s: 'belt' }
  | { s: 'falling'; o: number; land: number }
  | { s: 'on' }
  | { s: 'spilt'; o: number; f: number }
  | { s: 'missed' };

export type Phase = 'buffet' | 'pause' | 'walk' | 'done';

export interface PlateState {
  f: number;
  phase: Phase;
  dishes: DishState[];
  stack: Item[];
  lean: number;
  leanV: number;
  /** the player's tilt: -1 … 1, in steps of 0.05 */
  tilt: number;
  /** cm walked */
  s: number;
  bumpsDone: number;
  spilled: number;
  missed: number;
  /** frame the pause started */
  pauseAt: number;
  done: boolean;
  won: boolean;
  /** what the last landing did, for the sounds and pictures */
  last?: PlateEvent;
  /** everything that happened, in order (sounds, pictures and clips read it) */
  log: PlateEvent[];
  /** the last frame the tower was close to falling (over 3/4 of the way), for "just made it" */
  closeAt: number;
}

export interface PlateEvent { f: number; what: 'land' | 'spill' | 'miss' | 'bump' | 'table' | 'crack' | 'roll'; dish?: number; n?: number }

export type Input = { f: number; a: 'd' } | { f: number; a: 't'; v: number };

export const quantTilt = (v: number) => Math.max(-1, Math.min(1, Math.round(v * 20) / 20));

export function initState(p: PlateDef): PlateState {
  return { f: 0, phase: 'buffet', dishes: p.dishes.map(() => ({ s: 'belt' })), stack: [], lean: 0, leanV: 0, tilt: 0, s: 0, bumpsDone: 0, spilled: 0, missed: 0, pauseAt: 0, done: false, won: false, log: [], closeAt: -999 };
}

/** Where dish i is along the line (cm from your plate; negative = still coming). */
export const dishX = (p: PlateDef, i: number, f: number) => (f * DT - p.dishes[i].at) * p.belt;

/** The dish a tap would drop now, or -1. */
export function inReach(p: PlateDef, st: PlateState): number {
  let best = -1, bd = Infinity;
  st.dishes.forEach((d, i) => {
    if (d.s !== 'belt') return;
    const x = dishX(p, i, st.f);
    if (Math.abs(x) <= REACH && Math.abs(x) < bd) { best = i; bd = Math.abs(x); }
  });
  return best;
}

export const towerHeight = (st: PlateState) => st.stack.reduce((t, it) => t + it.h, 0);
/** Where the weight of the stack sits across the plate (cm from the middle). */
export function towerCom(st: PlateState): number {
  let m = 0, x = 0;
  for (const it of st.stack) { m += it.mass; x += it.mass * it.o; }
  return m ? x / m : 0;
}
/** How far the tower can lean before the top dish falls. Tall towers fall sooner; sticky food holds. */
export function maxLean(st: PlateState): number {
  const h = towerHeight(st);
  const grip = st.stack.length ? st.stack.reduce((t, it) => t + it.grip, 0) / st.stack.length : 0.4;
  return (0.55 / (1 + h / 25)) * (0.8 + grip * 0.5);
}

function emit(st: PlateState, e: PlateEvent) { st.last = e; st.log.push(e); }

/** Round 2: each dish's own behaviour when something lands on it. */
function onLanded(st: PlateState, top: Item, mass: number) {
  const below = st.stack[st.stack.length - 2];
  if (!below) return;
  // papad cracks under anything heavy: flatter and less able to hold
  if (below.kind === 'papad' && mass >= 0.7 && below.h > 0.35) {
    below.h *= 0.5; below.grip = Math.max(0.1, below.grip - 0.15);
    st.leanV += (top.o >= below.o ? 1 : -1) * 0.08;
    emit(st, { f: st.f, what: 'crack', dish: below.dish });
  }
  // sticky jalebi underneath stops round food rolling
  if (below.kind === 'jalebi') top.roll = 0;
}

function land(p: PlateDef, st: PlateState, i: number, o: number) {
  const k = ruleKind(p.dishes[i].kind), dish = dishOf(k);
  const plate = PLATES[p.plate];
  const below = st.stack[st.stack.length - 1];
  const baseW = below ? below.w : plate.w;
  const baseO = below ? below.o : 0;
  // a slippery dish underneath (raita, syrup) slides the new one outwards; a thali's bowls hold it
  const slide = below ? below.slide * (plate.bowls || p.bowls ? 0.5 : 1) : 0;
  let off = o + Math.sign(o - baseO || 1) * slide * 2;
  // round food rolls towards the way the tower leans
  off += dish.roll * st.lean * 12;
  const hang = Math.abs(off - baseO) - baseW / 2;
  const hold = dish.w * (0.2 + 0.25 * (below ? below.grip : plate.grip));
  // on a sadya leaf, food put straight on the leaf may not reach past its edge
  const overEdge = !!p.edge && !below && Math.abs(off) + dish.w / 2 > plate.w / 2;
  if (hang > hold || overEdge) {
    st.dishes[i] = { s: 'spilt', o: off, f: st.f };
    st.spilled++;
    emit(st, { f: st.f, what: 'spill', dish: i, n: 1 });
    return;
  }
  const w = dish.w * (1 + dish.spread * 0.4);
  // bouncy food (idli, puri) hops a little before it settles
  if (dish.bounce) off += (st.f % 2 ? 1 : -1) * dish.bounce * 3;
  const item: Item = { kind: k, o: off, w, h: dish.h, mass: dish.mass, grip: dish.grip, slide: dish.slide, dish: i, roll: dish.roll };
  st.stack.push(item);
  st.dishes[i] = { s: 'on' };
  // landing off centre pushes the tower; bouncy food jolts it
  st.leanV += (off - baseO) * 0.012 * dish.mass + (dish.bounce * (st.f % 2 ? 0.05 : -0.05));
  emit(st, { f: st.f, what: 'land', dish: i });
  onLanded(st, item, dish.mass);
}

function spillTop(st: PlateState) {
  const it = st.stack.pop();
  if (!it) return;
  st.dishes[it.dish] = { s: 'spilt', o: it.o + Math.sign(st.lean) * 10, f: st.f };
  st.spilled++;
  st.lean *= 0.55;
  st.leanV *= 0.3;
  emit(st, { f: st.f, what: 'spill', dish: it.dish, n: 1 });
}

/** One step (1/60 s). The inputs given are the ones for this frame. */
export function step(p: PlateDef, st: PlateState, inputs: Input[] = []): PlateState {
  if (st.done) return st;
  for (const inp of inputs) {
    if (inp.a === 't') st.tilt = quantTilt(inp.v);
    else if (inp.a === 'd' && st.phase === 'buffet') {
      const i = inReach(p, st);
      if (i >= 0) st.dishes[i] = { s: 'falling', o: dishX(p, i, st.f), land: st.f + Math.round(FALL * FPS) };
    }
  }
  // the buffet line
  st.dishes.forEach((d, i) => {
    if (d.s === 'falling' && st.f >= d.land) land(p, st, i, d.o);
    else if (d.s === 'belt' && dishX(p, i, st.f) > REACH) { st.dishes[i] = { s: 'missed' }; st.missed++; emit(st, { f: st.f, what: 'miss', dish: i }); }
  });
  if (st.phase === 'buffet' && st.dishes.every((d) => d.s !== 'belt' && d.s !== 'falling')) { st.phase = 'pause'; st.pauseAt = st.f; }
  if (st.phase === 'pause' && st.f - st.pauseAt >= WALK_PAUSE * FPS) st.phase = 'walk';
  if (st.phase === 'walk') {
    st.s += p.walk.speed * DT;
    while (st.bumpsDone < p.walk.bumps.length && p.walk.bumps[st.bumpsDone].at <= st.s) {
      const b = p.walk.bumps[st.bumpsDone++];
      // long food (dosa, kebab, fish) sticks out and catches every bump
      const long = st.stack.some((it) => dishOf(it.kind).shape === 'long') ? 1.2 : 1;
      if (st.stack.length) st.leanV += b.push * 0.9 * long;
      emit(st, { f: st.f, what: 'bump' });
    }
  }
  // the tower: a short stack stands up by itself, a tall one tips over
  const h = towerHeight(st);
  if (st.stack.length) {
    const tip = tipOf(p, h);
    const com = towerCom(st);
    const walking = st.phase === 'walk' ? 1 : 0.35;
    const acc = tip * st.lean + (com / (h + 6)) * 2.5 - 2.6 * st.leanV - 3.2 * st.tilt * walking * control(p) + windAt(p, st);
    st.leanV += acc * DT;
    st.lean += st.leanV * DT;
    // round food on top keeps rolling the way the tower leans (gulab jamun, laddoo)
    const top = st.stack[st.stack.length - 1];
    if (top.roll > 0 && Math.abs(st.lean) > 0.04) {
      const below = st.stack[st.stack.length - 2];
      top.o += top.roll * st.lean * 30 * DT;
      const baseW = below ? below.w : PLATES[p.plate].w, baseO = below ? below.o : 0;
      if (Math.abs(top.o - baseO) - baseW / 2 > top.w * 0.25) {
        st.stack.pop();
        st.dishes[top.dish] = { s: 'spilt', o: top.o, f: st.f };
        st.spilled++;
        emit(st, { f: st.f, what: 'roll', dish: top.dish, n: 1 });
      }
    }
    const lim = maxLean(st);
    if (st.stack.length && Math.abs(st.lean) > lim * 0.75) st.closeAt = st.f;
    if (st.stack.length && Math.abs(st.lean) > lim) spillTop(st);
  } else { st.lean = 0; st.leanV = 0; }
  if (st.phase === 'walk' && st.s >= p.walk.length) {
    st.phase = 'done'; st.done = true;
    st.won = goalMet(p, st);
    emit(st, { f: st.f, what: 'table' });
  }
  st.f++;
  return st;
}

/** How strongly the tower tips over (below 0 it stands up by itself). A paper plate bends and tips sooner. */
export function tipOf(p: PlateDef, h: number): number {
  return 6 * (h / 30) - 5 * (14 / (h + 10)) + PLATES[p.plate].flex * (h / 30);
}

export function counts(st: PlateState): Partial<Record<DishKind, number>> {
  const c: Partial<Record<DishKind, number>> = {};
  for (const it of st.stack) c[it.kind] = (c[it.kind] ?? 0) + 1;
  return c;
}

export function goalMet(p: PlateDef, st: PlateState): boolean {
  const g = p.goal, c = counts(st);
  if (!st.stack.length) return false;
  switch (g.kind) {
    case 'count': return st.stack.length >= g.n;
    case 'height': return towerHeight(st) >= g.cm;
    case 'set': return g.dishes.every((k) => (c[k] ?? 0) >= 1);
    case 'sweets': return st.stack.filter((it) => dishOf(it.kind).sweet).length >= g.n;
    case 'exact': {
      const want = g.order;
      const keys = new Set([...Object.keys(want), ...Object.keys(c)]) as Set<DishKind>;
      for (const k of keys) if ((want[k] ?? 0) !== (c[k] ?? 0)) return false;
      return true;
    }
  }
}

/** How far towards the goal (0 … 1), for the bar on screen. */
export function goalProgress(p: PlateDef, st: PlateState): number {
  const g = p.goal, c = counts(st);
  switch (g.kind) {
    case 'count': return Math.min(1, st.stack.length / g.n);
    case 'height': return Math.min(1, towerHeight(st) / g.cm);
    case 'set': return g.dishes.filter((k) => (c[k] ?? 0) >= 1).length / g.dishes.length;
    case 'sweets': return Math.min(1, st.stack.filter((it) => dishOf(it.kind).sweet).length / g.n);
    case 'exact': {
      const total = Object.values(g.order).reduce((t, n) => t + (n ?? 0), 0);
      let got = 0;
      for (const [k, n] of Object.entries(g.order)) got += Math.min(n ?? 0, c[k as DishKind] ?? 0);
      return total ? got / total : 0;
    }
  }
}

/** You reached the table with the tower nearly falling in the last second. */
export const justMadeIt = (st: PlateState) => st.done && st.won && st.f - st.closeAt <= FPS;

export interface Result { won: boolean; stars: 0 | 1 | 2 | 3; score: number; onPlate: number; height: number; spilled: number; missed: number }

/**
 * Stars: 1 for reaching the table with the goal met, +1 for spilling nothing,
 * +1 for missing no dish (for a guest's exact order, skipping what they
 * didn't ask for is the point, so it never costs that star).
 */
export function result(p: PlateDef, st: PlateState): Result {
  const won = st.done && st.won;
  const noMiss = st.missed === 0 || p.goal.kind === 'exact';
  const stars = (won ? 1 + (st.spilled === 0 ? 1 : 0) + (noMiss ? 1 : 0) : 0) as 0 | 1 | 2 | 3;
  const height = Math.round(towerHeight(st));
  const plate = PLATES[p.plate];
  const bonus = plate.sweetBonus * st.stack.filter((it) => dishOf(it.kind).sweet).length + (plate.flex ? 100 : 0);
  const score = won ? Math.min(3_000, st.stack.length * 60 + height * 8 + 600 + (st.spilled === 0 ? 400 : 0) + (noMiss ? 300 : 0) + bonus) : Math.min(500, st.stack.length * 20);
  return { won, stars, score, onPlate: st.stack.length, height, spilled: st.spilled, missed: st.missed };
}

/** Plays a whole plate from recorded inputs (the server does the same in round 3). */
export function replay(p: PlateDef, inputs: Input[], maxSeconds = 300): PlateState {
  const st = initState(p);
  const by = new Map<number, Input[]>();
  for (const i of inputs) { const a = by.get(i.f) ?? []; a.push(i); by.set(i.f, a); }
  while (!st.done && st.f < maxSeconds * FPS) step(p, st, by.get(st.f) ?? []);
  return st;
}

/**
 * A careful player, for tests and the checker: drops a dish when it is right
 * over the plate and it helps the goal (it stops once the goal is met with a
 * little to spare, so a mega buffet doesn't become a wobbly skyscraper), and
 * balances by tilting against the lean.
 */
export function carefulInputs(p: PlateDef, maxSeconds = 300): { inputs: Input[]; state: PlateState } {
  const st = initState(p);
  const inputs: Input[] = [];
  const g = p.goal;
  const want = g.kind === 'exact' ? { ...g.order } : null;
  const wants = (k: DishKind): boolean => {
    const c = counts(st);
    switch (g.kind) {
      case 'exact': return (want![k] ?? 0) > 0;
      case 'count': return st.stack.length < g.n + 1;
      case 'height': return towerHeight(st) < g.cm + 4;
      case 'set': return (g.dishes.includes(k) && !(c[k] ?? 0)) || st.stack.length < 2;
      case 'sweets': return (dishOf(k).sweet && st.stack.filter((it) => dishOf(it.kind).sweet).length < g.n + 1) || st.stack.length < 2;
    }
  };
  let lastTilt = 0;
  while (!st.done && st.f < maxSeconds * FPS) {
    const now: Input[] = [];
    if (st.phase === 'buffet') {
      const i = inReach(p, st);
      if (i >= 0 && Math.abs(dishX(p, i, st.f)) <= p.belt * DT) {
        const k = p.dishes[i].kind;
        if (wants(k)) { now.push({ f: st.f, a: 'd' }); if (want) want[k] = (want[k] ?? 0) - 1; }
      }
    }
    const tilt = quantTilt(balanceTilt(p, st));
    if (tilt !== lastTilt) { now.push({ f: st.f, a: 't', v: tilt }); lastTilt = tilt; }
    inputs.push(...now);
    step(p, st, now);
  }
  return { inputs, state: st };
}

/** The tilt that steadies the tower now (what the careful player does). */
export function balanceTilt(p: PlateDef, st: PlateState): number {
  const h = towerHeight(st);
  const walking = st.phase === 'walk' ? 1 : 0.35;
  const tip = tipOf(p, h);
  const com = towerCom(st);
  return ((tip + 4) * st.lean + 1.6 * st.leanV + (com / (h + 6)) * 2.5 + windAt(p, st)) / (3.2 * walking * control(p));
}

/** How much your tilt does: less on a slippery floor. */
export const control = (p: PlateDef) => 1 - (p.slippery ?? 0) * 0.35;
/**
 * The sea breeze on the walk: it rises and falls (wedding 8). Made from plain
 * sums, not Math.sin, because phones' browsers can round Math.sin differently
 * and the server must replay the daily plate exactly.
 */
export function windAt(p: PlateDef, st: PlateState): number {
  if (!p.wind || st.phase !== 'walk' || !st.stack.length) return 0;
  return p.wind * wave(st.f / 180) * 1.5;
}
/** A smooth wave between -1 and 1 that repeats every 1 (a stand-in for sine). */
export function wave(x: number): number {
  const u = x - Math.floor(x);
  const tri = u < 0.25 ? 4 * u : u < 0.75 ? 2 - 4 * u : 4 * u - 4;
  return tri * (1.5 - 0.5 * tri * tri);
}
