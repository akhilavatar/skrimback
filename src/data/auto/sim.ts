// Copy of skrimfront src/lib/auto (Auto Wala's rules), kept the same so the server can replay the daily shift. Re-copy when the app rules change.
/**
 * Auto Wala — the rules. A shift is a few trips. For each trip a passenger
 * waits at the kerb; you pick a way to their stop (the fair, shorter way, or
 * a longer one that may dodge signals but costs them more on the meter),
 * pull up at the passenger, drive, and stop at their drop. The meter is always
 * on and you never overcharge: the fair way earns more. Signals, zebra
 * crossings and keeping left count; no one is ever hit: a mistake stops the
 * auto safely. In the first cities a small number of mistakes are forgiven
 * (the trip starts again from the kerb and the score drops); after that a
 * mistake ends the shift with a tip.
 *
 * Each trip is driven on the shared road engine (lib/road/sim.ts) on the way
 * you chose, so the same plain-sums rules decide everything and the server
 * can replay a shift from its recorded moves.
 */
import { carefulInputs as roadCareful, FPS, initState as roadInit, lengthOf, MAX_FRAMES as ROAD_MAX, step as roadStep, type RoadLevel, type RoadState, type Outcome as RoadOutcome } from '../road/sim.js';

export { FPS };
export const DT = 1 / FPS;
/** the longest a shift may run (8 minutes) */
export const MAX_FRAMES = 480 * FPS;
void ROAD_MAX;

export type Who = 'student' | 'aunty' | 'tourist' | 'family' | 'grandpa' | 'office' | 'nurse' | 'vendor';
export interface Trip {
  who: Who;
  /** two ways to the same stop: index `fair` is the shorter, fair one */
  ways: [RoadLevel, RoadLevel];
  fair: 0 | 1;
  /** seconds the passenger hopes to arrive within (from when you choose the way) */
  patience: number;
}
export type AutoGoal = { kind: 'fair' } | { kind: 'time' } | { kind: 'gentle' } | { kind: 'happy' };
export interface AutoLevel {
  id: number;
  part: number;
  seed: number;
  trips: Trip[];
  /** seconds a careful driver needs for the whole shift, with some room */
  par: number;
  goal: AutoGoal;
  kind: 'normal' | 'challenge' | 'boss' | 'finale';
  wet: boolean;
  night: boolean;
}

export type Outcome = 'run' | 'won' | RoadOutcome;
export interface TripDone { fair: boolean; onTime: boolean; secs: number; fare: number; fairFare: number; jolts: number; left: number }
export interface AutoState {
  f: number;
  trip: number;
  /** the way chosen for this trip (−1 while the passenger is telling you where to go) */
  way: number;
  /** the frame the way was chosen */
  from: number;
  road: RoadState | null;
  done: boolean;
  outcome: Outcome;
  trips: TripDone[];
  /** the outcome of the trip that ended the shift, if it went wrong */
  failWho: Who | null;
  /** forgiven mistakes so far, and the last one (the trip started again) */
  slips: number;
  lastSlip: RoadOutcome | null;
}

/** how many mistakes a shift forgives: two in the first city, one in the next two, none after (and none on a boss or finale) */
export function slipsAllowed(l: AutoLevel): number {
  if (l.kind === 'boss' || l.kind === 'finale') return 0;
  return l.part <= 1 ? 2 : l.part <= 3 ? 1 : 0;
}
/** points taken off for each forgiven mistake */
export const SLIP_COST = 300;

/** the meter (play money): ₹25 to start, ₹13 a kilometre */
export const fareFor = (metres: number) => 25 + Math.round((metres / 1_000) * 13);
export const tripLength = (r: RoadLevel) => (r.stops ? r.stops[r.stops.length - 1] - r.stops[0] : lengthOf(r));

export function initState(_l: AutoLevel): AutoState {
  return { f: 0, trip: 0, way: -1, from: 0, road: null, done: false, outcome: 'run', trips: [], failWho: null, slips: 0, lastSlip: null };
}

/** One frame: the moves (w0 or w1 picks a way; then gas, brake and steering), then the auto moves. */
export function step(l: AutoLevel, s: AutoState, codes: string[]) {
  if (s.done) return;
  const t = l.trips[s.trip];
  if (s.way < 0) {
    for (const c of codes) if (c === 'w0' || c === 'w1') { s.way = c === 'w0' ? 0 : 1; s.from = s.f; s.road = roadInit(t.ways[s.way]); }
  }
  if (s.way < 0 || !s.road) { s.f++; if (s.f >= MAX_FRAMES) end(s, 'late'); return; }
  const way = t.ways[s.way];
  roadStep(way, s.road, codes.filter((c) => c.length === 1));
  s.f++;
  if (s.road.done) {
    if (s.road.outcome !== 'won') {
      // a forgiven mistake: the same trip starts again from the kerb (the passenger's wait keeps counting)
      if (s.road.outcome !== 'late' && s.slips < slipsAllowed(l)) { s.slips++; s.lastSlip = s.road.outcome; s.road = roadInit(way); if (s.f >= MAX_FRAMES) end(s, 'late'); return; }
      s.failWho = t.who; return end(s, s.road.outcome);
    }
    const secs = Math.round(((s.f - s.from) / FPS) * 10) / 10;
    const r = s.road;
    s.trips.push({
      fair: s.way === t.fair, onTime: secs <= t.patience, secs,
      fare: fareFor(tripLength(way)), fairFare: fareFor(tripLength(t.ways[t.fair])),
      jolts: r.jolts, left: r.moveF ? Math.floor((r.leftF * 100) / r.moveF) : 100,
    });
    s.trip++; s.way = -1; s.road = null;
    if (s.trip >= l.trips.length) return end(s, 'won');
  }
  if (s.f >= MAX_FRAMES) end(s, 'late');
}

function end(s: AutoState, o: Outcome) { s.done = true; s.outcome = o; }

export interface Result { won: boolean; outcome: Outcome; stars: number; score: number; secs: number; fair: number; onTime: number; trips: number; jolts: number; earned: number; extra: number; goal: boolean; slips: number }
export function goalMet(l: AutoLevel, s: AutoState): boolean {
  if (s.outcome !== 'won') return false;
  const g = l.goal;
  return g.kind === 'fair' ? s.trips.every((x) => x.fair) : g.kind === 'time' ? s.f / FPS <= l.par : g.kind === 'gentle' ? s.trips.every((x) => x.jolts === 0) : s.trips.every((x) => x.onTime);
}
export function result(l: AutoLevel, s: AutoState): Result {
  const won = s.outcome === 'won';
  const secs = Math.round((s.f / FPS) * 10) / 10;
  const fair = s.trips.filter((x) => x.fair).length, onTime = s.trips.filter((x) => x.onTime).length;
  const jolts = s.trips.reduce((a, x) => a + x.jolts, 0);
  const earned = s.trips.reduce((a, x) => a + x.fare, 0), extra = s.trips.reduce((a, x) => a + x.fare - x.fairFare, 0);
  const base = { outcome: s.outcome, secs, fair, onTime, trips: s.trips.length, jolts, earned, extra, slips: s.slips };
  if (!won) return { ...base, won, stars: 0, score: 0, goal: false };
  const goal = goalMet(l, s);
  const perfect = fair === s.trips.length && onTime === s.trips.length && jolts === 0 && secs <= l.par && s.slips === 0;
  // each trip is worth the same share of the shift, however many trips there are
  let trips = 0;
  for (const x of s.trips) trips += 300 + (x.fair ? 250 : 0) + (x.onTime ? 100 : 0) + Math.floor(x.left / 2);
  let score = Math.round((trips * 3) / s.trips.length);
  score += Math.max(0, Math.min(600, Math.round((l.par - secs) * 15)));
  if (jolts === 0) score += 150;
  score -= s.slips * SLIP_COST;
  return { ...base, won, stars: 1 + (goal ? 1 : 0) + (perfect ? 1 : 0), score: Math.max(0, Math.min(3_000, score)), goal };
}

export function replay(l: AutoLevel, inputs: { f: number; c: string }[]): AutoState {
  const by = new Map<number, string[]>();
  for (const i of inputs) { const a = by.get(i.f) ?? []; a.push(i.c); by.set(i.f, a); }
  const s = initState(l);
  while (!s.done) step(l, s, by.get(s.f) ?? []);
  return s;
}

/** A careful driver: takes the fair way after a moment's thought, then drives it like the careful rider (lib/road/sim.ts). */
export function carefulInputs(l: AutoLevel, think = 45): { inputs: { f: number; c: string }[]; state: AutoState } {
  const inputs: { f: number; c: string }[] = [];
  let f = 0;
  for (const t of l.trips) {
    f += think;
    inputs.push({ f, c: `w${t.fair}` });
    const run = roadCareful(t.ways[t.fair]);
    for (const i of run.inputs) inputs.push({ f: f + i.f, c: i.c });
    f += run.state.f;
  }
  return { inputs, state: replay(l, inputs) };
}

export function withPar(l: AutoLevel): AutoLevel {
  const { state } = carefulInputs(l);
  return { ...l, par: state.outcome === 'won' ? Math.ceil((state.f / FPS) * 1.1) + 3 : 400 };
}
