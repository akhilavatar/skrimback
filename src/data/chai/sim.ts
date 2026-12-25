// Copy of skrimfront src/lib/chai (Chai Tapri Tycoon's rules), kept the same so the server can replay the daily rush. Re-copy when the app rules change.
/**
 * Chai Tapri Tycoon — the rules of one rush hour. Customers come to your
 * tapri, each wanting a drink (cutting chai, masala chai, ginger chai and
 * more, with or without sugar) and sometimes a snack. You start drinks on
 * your stoves, put snacks on the tray, and serve each customer at the
 * counter. A drink is at its best in the short moment just after it's ready
 * (a "perfect cup"); it can still be served after that, a bit strong.
 * Customers who wait too long simply walk on to the next stall: nobody is
 * upset with you, you just don't serve them.
 *
 * Only whole frames are counted (60 a second), so a rush plays the same way
 * everywhere and the server can replay it. Every move is a short code: d<k><s>
 * starts drink k (s = 1 with sugar, 0 without) on the first free stove; s<k>
 * puts snack k on the tray; c<n> serves the customer at counter place n; x<n>
 * empties stove n; y clears the tray.
 */
export const FPS = 60;
export const DT = 1 / FPS;
export const MAX_FRAMES = 300 * FPS;
/** how long a drink stays "perfect" after it's ready, and when it gets strong */
export const PERFECT = 90;
export const COUNTER = 3;
export const TRAY = 2;

export interface Drink { id: string; brew: number; price: number }
export const DRINKS: Drink[] = [
  { id: 'cutting', brew: 180, price: 15 },
  { id: 'masala', brew: 240, price: 25 },
  { id: 'adrak', brew: 230, price: 20 },
  { id: 'elaichi', brew: 230, price: 25 },
  { id: 'kaapi', brew: 210, price: 30 },
  { id: 'nimbu', brew: 150, price: 20 },
  { id: 'tulsi', brew: 200, price: 20 },
  { id: 'kahwa', brew: 260, price: 40 },
];
export const SNACKS = ['', 'bun', 'samosa', 'vadapav', 'biscuit', 'pakoda', 'khari'] as const;
export const SNACK_PRICE = [0, 20, 15, 20, 10, 25, 10];

export interface Order { drink: number; sugar: boolean; snack: number }
export interface Customer { at: number; order: Order; patience: number; look: number }
export type Goal = { kind: 'all' } | { kind: 'perfect'; n: number } | { kind: 'earn'; n: number } | { kind: 'clean' };
export interface ChaiLevel {
  id: number; part: number; seed: number;
  customers: Customer[];
  /** stoves this rush gives (your stall's upgrades can add more) */
  stoves: number;
  /** drinks and snacks on the menu (buttons shown) */
  menu: number[]; snacks: number[];
  need: number;
  goal: Goal;
  kind: 'normal' | 'challenge' | 'boss' | 'finale';
  night: boolean; rain: boolean;
  /** your stall's upgrades (solo rush hours only): a faster kettle brews in this share of the time, and a helper puts snacks on the tray */
  brewPct?: number;
  helper?: boolean;
}

/** frames a drink takes on this rush's kettles */
export const brewOf = (l: ChaiLevel, k: number) => Math.floor((DRINKS[k].brew * (l.brewPct ?? 100)) / 100);

export interface Stove { drink: number; sugar: boolean; t: number }
export interface Guest { i: number; waited: number }
export interface ChaiState {
  f: number;
  stoves: (Stove | null)[];
  tray: number[];
  next: number;
  line: Guest[];
  served: number; left: number; perfect: number; strong: number; misses: number; bins: number;
  points: number; earned: number;
  done: boolean;
  /** what happened on the last frame, for sounds and little pop-ups */
  ev: { kind: 'serve' | 'perfect' | 'leave' | 'miss' | 'ready'; n: number }[];
}

export function initState(l: ChaiLevel): ChaiState {
  return { f: 0, stoves: Array.from({ length: l.stoves }, () => null), tray: [], next: 0, line: [], served: 0, left: 0, perfect: 0, strong: 0, misses: 0, bins: 0, points: 0, earned: 0, done: false, ev: [] };
}

export const okCode = (c: string) => /^d[0-7][01]$/.test(c) || /^s[1-6]$/.test(c) || /^c[0-2]$/.test(c) || /^x[0-5]$/.test(c) || c === 'y';

/** points for one customer: 60 for serving, 25 for a perfect cup, and up to 35 more for a short wait */
function pointsFor(waited: number, patience: number, perfect: boolean): number {
  const quick = waited >= patience ? 0 : Math.floor((35 * (patience - waited)) / patience);
  return 60 + (perfect ? 25 : 0) + quick;
}

export function step(l: ChaiLevel, s: ChaiState, codes: string[]): void {
  if (s.done) return;
  s.ev = [];
  for (const c of codes) {
    if (!okCode(c)) continue;
    const k = c[0];
    if (k === 'd') {
      const at = s.stoves.indexOf(null);
      if (at >= 0) s.stoves[at] = { drink: +c[1], sugar: c[2] === '1', t: 0 };
    } else if (k === 's') {
      if (s.tray.length < TRAY) s.tray.push(+c[1]);
    } else if (k === 'y') {
      s.tray = [];
    } else if (k === 'x') {
      const n = +c[1];
      if (n < s.stoves.length && s.stoves[n]) { s.stoves[n] = null; s.bins++; }
    } else if (k === 'c') {
      const n = +c[1], g = s.line[n];
      if (!g || n >= COUNTER) continue;
      const o = l.customers[g.i].order;
      // the ready drink that has waited longest
      let best = -1;
      for (let j = 0; j < s.stoves.length; j++) {
        const st = s.stoves[j];
        if (st && st.drink === o.drink && st.sugar === o.sugar && st.t >= brewOf(l, st.drink) && (best < 0 || st.t > s.stoves[best]!.t)) best = j;
      }
      const snackAt = o.snack ? s.tray.indexOf(o.snack) : -1;
      if (best < 0 || (o.snack && snackAt < 0)) { s.misses++; s.ev.push({ kind: 'miss', n }); continue; }
      const st = s.stoves[best]!;
      const perfect = st.t < brewOf(l, st.drink) + PERFECT;
      s.stoves[best] = null;
      if (o.snack) s.tray.splice(snackAt, 1);
      const cu = l.customers[g.i];
      const p = pointsFor(g.waited, cu.patience * 2, perfect);
      s.points += p; s.served++;
      if (perfect) s.perfect++; else s.strong++;
      s.earned += DRINKS[o.drink].price + SNACK_PRICE[o.snack] + Math.floor((p - 60) / 7);
      s.line.splice(n, 1);
      s.ev.push({ kind: perfect ? 'perfect' : 'serve', n });
    }
  }
  // customers arrive
  while (s.next < l.customers.length && l.customers[s.next].at <= s.f) { s.line.push({ i: s.next, waited: 0 }); s.next++; }
  // your helper puts a counter customer's snack on the tray just before their drink is ready
  if (l.helper) for (const g of s.line.slice(0, COUNTER)) {
    const o = l.customers[g.i].order;
    if (!o.snack || s.tray.includes(o.snack) || s.tray.length >= TRAY) continue;
    if (s.stoves.some((st) => st && st.drink === o.drink && st.sugar === o.sugar && st.t >= brewOf(l, st.drink) - 40)) s.tray.push(o.snack);
  }
  // brewing
  for (let j = 0; j < s.stoves.length; j++) { const st = s.stoves[j]; if (st) { st.t++; if (st.t === brewOf(l, st.drink)) s.ev.push({ kind: 'ready', n: j }); } }
  // waiting: those still in the queue behind the counter wait at half speed (they're chatting)
  for (let n = s.line.length - 1; n >= 0; n--) {
    const g = s.line[n];
    g.waited += n < COUNTER ? 2 : 1;
    if (g.waited >= l.customers[g.i].patience * 2) { s.line.splice(n, 1); s.left++; s.ev.push({ kind: 'leave', n }); }
  }
  s.f++;
  if ((s.next >= l.customers.length && s.line.length === 0) || s.f >= MAX_FRAMES) s.done = true;
}

export function replay(l: ChaiLevel, inputs: { f: number; c: string }[]): ChaiState {
  const s = initState(l);
  const by = new Map<number, string[]>();
  for (const i of inputs) { const a = by.get(i.f) ?? []; a.push(i.c); by.set(i.f, a); }
  while (!s.done) step(l, s, by.get(s.f) ?? []);
  return s;
}

export interface Result { won: boolean; stars: number; score: number; served: number; total: number; left: number; perfect: number; earned: number; secs: number; misses: number }

export function goalMet(l: ChaiLevel, s: ChaiState): boolean {
  const g = l.goal;
  return g.kind === 'all' ? s.left === 0 : g.kind === 'perfect' ? s.perfect >= g.n : g.kind === 'earn' ? s.earned >= g.n : s.misses === 0 && s.bins === 0;
}

export function result(l: ChaiLevel, s: ChaiState): Result {
  const total = l.customers.length;
  const won = s.done && s.served >= l.need;
  // up to 3,000: each customer is worth up to 120 points
  const score = won ? Math.min(3000, Math.floor((s.points * 3000) / (total * 120))) : 0;
  const allPerfect = s.left === 0 && s.misses === 0 && s.perfect >= Math.ceil(s.served * 0.9);
  const stars = !won ? 0 : 1 + (goalMet(l, s) ? 1 : 0) + (goalMet(l, s) && allPerfect ? 1 : 0);
  return { won, stars, score, served: s.served, total, left: s.left, perfect: s.perfect, earned: s.earned, secs: Math.round(s.f / FPS), misses: s.misses };
}

/**
 * A careful stall keeper: starts each counter customer's drink as soon as a
 * stove is free, puts their snack on the tray just before the drink is ready,
 * and serves the moment it's ready. The checker keeps a rush only if this
 * keeper serves everyone with perfect cups, so every rush can be won with 3
 * stars.
 */
export function carefulInputs(l: ChaiLevel): { inputs: { f: number; c: string }[]; state: ChaiState } {
  const s = initState(l);
  const inputs: { f: number; c: string }[] = [];
  while (!s.done) {
    const codes: string[] = [];
    // drinks already on stoves (or ready) count for the counter customers in order
    const cover = s.stoves.map((st) => (st ? `${st.drink}${st.sugar ? 1 : 0}` : ''));
    const counter = s.line.slice(0, COUNTER);
    const need: string[] = [];
    const left = [...cover];
    for (const g of counter) {
      const o = l.customers[g.i].order, key = `${o.drink}${o.sugar ? 1 : 0}`;
      const at = left.indexOf(key);
      if (at >= 0) left[at] = ''; else need.push(key);
    }
    let free = s.stoves.filter((x) => !x).length;
    for (const key of need) { if (free-- <= 0) break; codes.push(`d${key}`); }
    // serve the counter customer whose drink is ready and snack is at hand; put a snack out first if needed
    const tray = [...s.tray];
    for (let n = 0; n < counter.length; n++) {
      const o = l.customers[counter[n].i].order;
      const ready = s.stoves.some((st) => st && st.drink === o.drink && st.sugar === o.sugar && st.t >= brewOf(l, st.drink));
      const soon = s.stoves.some((st) => st && st.drink === o.drink && st.sugar === o.sugar && st.t >= brewOf(l, st.drink) - 30);
      if (o.snack && soon && !tray.includes(o.snack)) {
        if (tray.length >= TRAY) { codes.push('y'); tray.length = 0; }
        codes.push(`s${o.snack}`); tray.push(o.snack);
        continue;
      }
      if (ready && (!o.snack || tray.includes(o.snack))) { codes.push(`c${n}`); if (o.snack) tray.splice(tray.indexOf(o.snack), 1); break; }
    }
    for (const c of codes) inputs.push({ f: s.f, c });
    step(l, s, codes);
  }
  return { inputs, state: s };
}
