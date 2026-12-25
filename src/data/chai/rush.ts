// Copy of skrimfront src/lib/chai (Chai Tapri Tycoon's rules), kept the same so the server can replay the daily rush. Re-copy when the app rules change.
/**
 * Chai Tapri Tycoon — builds one rush hour from a short plan: how many
 * customers, how often they come, what's on the menu and how patient they
 * are. The same plan and seed always make the same rush.
 */
import { int, pick, rng, type Rand } from '../arcade/rng.js';
import { DRINKS, FPS, type ChaiLevel, type Customer, type Goal } from './sim.js';

export interface RushPlan {
  n: number;
  stoves: number;
  menu: number[];
  snacks: number[];
  /** about how many seconds between customers */
  gap: number;
  /** seconds a customer will wait at the counter */
  patience: number;
  /** share of orders without sugar, and with a snack */
  fika: number;
  snack: number;
  /** a few customers come together, like a bus arriving */
  bunch?: number;
}

export function makeCustomers(r: Rand, p: RushPlan): Customer[] {
  const out: Customer[] = [];
  let f = 60;
  for (let i = 0; i < p.n; i++) {
    const drink = pick(r, p.menu);
    const snack = p.snacks.length && r() < p.snack ? pick(r, p.snacks) : 0;
    out.push({ at: f, order: { drink, sugar: !(r() < p.fika), snack }, patience: Math.round(p.patience * FPS + DRINKS[drink].brew * 0.5), look: int(r, 0, 11) });
    const together = p.bunch && r() < p.bunch;
    f += together ? int(r, 15, 40) : Math.round(p.gap * FPS * (0.6 + r() * 0.8));
  }
  return out;
}

export function rush(id: number, part: number, seed: number, p: RushPlan, goal: Goal, o: Partial<ChaiLevel> = {}): ChaiLevel {
  const r = rng(seed);
  const customers = makeCustomers(r, p);
  return { id, part, seed, customers, stoves: p.stoves, menu: p.menu, snacks: p.snacks, need: Math.ceil(customers.length * 0.7), goal, kind: 'normal', night: false, rain: false, ...o };
}
