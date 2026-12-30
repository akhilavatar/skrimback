// Copy of skrimfront src/lib/road (the shared road engine), kept the same so the server can replay daily rides and shifts. Re-copy when the app changes it.
/**
 * The shared road engine — the rules. You ride (or drive) along a made-up
 * road: GAS, BRAKE, and steer LEFT and RIGHT across the lanes. Safe riding
 * is what scores: keeping left, slowing for bends, never being in the other
 * lane on a blind bend, giving way to animals crossing. Nobody is ever hurt:
 * a mistake (going off the edge, meeting a bus in its lane, riding up behind
 * a tractor, reaching an animal) ends the level with the rider stopping
 * safely, and a tip on what to do next time.
 *
 * The rules step 60 times a second with plain sums and square roots only, so
 * every phone and the server get exactly the same result from the same
 * recorded moves. The server keeps a copy.
 */
import { bendSpeed, EDGE, LEFT_LANE, makeTrack, safeSpeed, segAt, segIndex, type Seg, type Track } from './track.js';

export const FPS = 60;
export const DT = 1 / FPS;
/** the longest a ride may run (5 minutes) */
export const MAX_FRAMES = 300 * FPS;

export type Pedal = 'g' | 'n' | 'b';
export type Steer = 'l' | 'c' | 'r';

/** a vehicle coming the other way, in its own (right) lane: where it is = p0 − v × seconds */
export interface Oncoming { p0: number; v: number; kind: 'bus' | 'truck' | 'car' | 'jeep' }
/** a slow vehicle ahead in the left lane: where its back is = p0 + v × seconds, until it turns off at `end` */
export interface Ahead { p0: number; v: number; end: number; kind: 'tractor' | 'truck' | 'cart' }
/** an animal standing on the road at (x, d) */
export interface Standing { x: number; d: number; kind: 'cow' | 'buffalo' | 'yak' }
/** animals crossing the whole road at x between frames f0 and f1 (they wait at the side before) */
export interface Crossing { x: number; f0: number; f1: number; kind: 'goats' | 'monkeys' | 'sheep' | 'elephant' | 'people' }
/** a traffic signal at x: in each cycle of `period` frames it is green for `green` frames, then red; `off` shifts the cycle */
export interface Signal { at: number; period: number; green: number; off: number }
/** a pothole, a puddle or a patch of ice at (x, d): riding over it at speed is a jolt */
export interface Bump { x: number; d: number; kind: 'pothole' | 'puddle' | 'ice' }

export type Goal = { kind: 'left'; pct: number } | { kind: 'time' } | { kind: 'smooth' } | { kind: 'safe' };
export type LevelKind = 'normal' | 'challenge' | 'boss' | 'finale';

export interface RoadLevel {
  id: number;
  part: number;
  seed: number;
  segs: Seg[];
  oncoming: Oncoming[];
  ahead: Ahead[];
  standing: Standing[];
  crossing: Crossing[];
  bumps: Bump[];
  /** top speed here (metres per second) */
  top: number;
  /** how hard the tyres can hold a bend (metres per second each second): dry 6, wet 4.2, snow 3 */
  grip: number;
  wet: boolean;
  mist: boolean;
  night: boolean;
  snow: boolean;
  /** seconds a careful rider needs, with some room (beat it for the time star) */
  par: number;
  goal: Goal;
  kind: LevelKind;
  /** marks to stop at, in order (a passenger to pick up, a drop); with stops, the level ends at the last stop */
  stops?: number[];
  signals?: Signal[];
}

export type Outcome = 'run' | 'won' | 'edge' | 'oncoming' | 'behind' | 'animal' | 'late' | 'red' | 'over';
export interface LogEvent { f: number; what: 'gas' | 'brake' | 'coast' | 'slide' | 'blind' | 'jolt' | 'pass' | 'bend' | 'top' | 'edge' | 'oncoming' | 'behind' | 'animal' | 'late' | 'won' | 'red' | 'over' | 'stop' | 'go'; n?: number }
export interface RoadState {
  f: number;
  s: number;
  v: number;
  d: number;
  pedal: Pedal;
  steer: Steer;
  /** frames moving, and of those, frames in the left lane */
  moveF: number;
  leftF: number;
  /** times the rider was in the other lane on a blind bend */
  blind: number;
  inBlind: boolean;
  /** frames sliding (too fast for a bend) */
  slideF: number;
  sliding: boolean;
  jolts: number;
  /** oncoming vehicles that have gone past */
  passed: number;
  /** which piece of road the rider was last on */
  seg: number;
  /** the next stop, frames standing still near it, frames left standing at it, metres off at each stop */
  stop: number;
  still: number;
  dwell: number;
  errors: number[];
  done: boolean;
  outcome: Outcome;
  log: LogEvent[];
}

/** how the bike moves */
export const ACC = 3.2, POWER = 64, STEER = 2.4, DRIFT = 0.9;
export const brakeOf = (l: RoadLevel) => l.grip * 0.9;

const cache = new WeakMap<RoadLevel, Track>();
export function trackOf(l: RoadLevel): Track {
  let t = cache.get(l);
  if (!t) { t = makeTrack(l.segs); cache.set(l, t); }
  return t;
}
export const lengthOf = (l: RoadLevel) => trackOf(l).length;

export function initState(_l: RoadLevel): RoadState {
  return { f: 0, s: 0, v: 0, d: LEFT_LANE, pedal: 'n', steer: 'c', moveF: 0, leftF: 0, blind: 0, inBlind: false, slideF: 0, sliding: false, jolts: 0, passed: 0, seg: 0, stop: 0, still: 0, dwell: 0, errors: [], done: false, outcome: 'run', log: [] };
}

export const oncomingAt = (o: Oncoming, f: number) => o.p0 - (o.v * f) / FPS;
export function aheadAt(a: Ahead, f: number): number { const p = a.p0 + (a.v * f) / FPS; return p > a.end ? a.end : p; }
export const aheadGone = (a: Ahead, f: number) => a.p0 + (a.v * f) / FPS >= a.end;
export const crossingOn = (c: Crossing, f: number) => f >= c.f0 && f <= c.f1;
/** whether a signal is red at frame f */
export function isRed(g: Signal, f: number): boolean { return (f + g.off) % g.period >= g.green; }
/** the last 2 seconds of green show amber: still fine to go, but time to stop if you can */
export const AMBER = 2 * FPS;
export function isAmber(g: Signal, f: number): boolean { const p = (f + g.off) % g.period; return p < g.green && p >= g.green - AMBER; }
/** frames until the signal changes (amber counts as green) */
export function signalLeft(g: Signal, f: number): number { const p = (f + g.off) % g.period; return p < g.green ? g.green - p : g.period - p; }
/** crossing the line in the first half second of red is still counted as going on amber */
export const RED_GRACE = 30;
/** whether crossing the line at frame f is going through a red light */
export function redCrossing(g: Signal, f: number): boolean { const p = (f + g.off) % g.period; return p >= g.green + RED_GRACE; }
/** a stop counts within this many metres of the mark; this far past it the level is over */
export const STOP_M = 3, OVER_M = 10;
/** seconds standing at a stop (the passenger gets in or out) */
export const DWELL = 90;

/** One frame: the moves made this frame (the last of each kind wins), then the bike moves. */
export function step(l: RoadLevel, s: RoadState, codes: string[]) {
  if (s.done) return;
  for (const c of codes) {
    if ((c === 'g' || c === 'n' || c === 'b') && c !== s.pedal) { s.pedal = c; s.log.push({ f: s.f, what: c === 'g' ? 'gas' : c === 'b' ? 'brake' : 'coast' }); }
    else if (c === 'l' || c === 'c' || c === 'r') s.steer = c;
  }
  const t = trackOf(l);
  // standing at a stop: the passenger gets in or out; the auto can't move yet
  if (s.dwell > 0) {
    s.dwell--; s.f++;
    if (s.dwell === 0) s.log.push({ f: s.f, what: 'go' });
    return;
  }
  const si = segIndex(t, s.s), sg = t.segs[si];
  if (si !== s.seg) { s.seg = si; if (sg.k !== 0) s.log.push({ f: s.f, what: 'bend', n: si }); }

  // along the road: the slope, air, a little rolling drag, the engine and the brakes
  let a = sg.g - 0.0015 * s.v * s.v - (s.v > 0 ? 0.08 : 0);
  if (s.pedal === 'g' && s.v < l.top) a += Math.min(ACC, POWER / (s.v < 1 ? 1 : s.v));
  if (s.pedal === 'b' && s.v === 0) a = 0;
  else if (s.pedal === 'b') a -= brakeOf(l);
  const was = s.v;
  s.v += a * DT;
  if (s.v < 0 || (s.pedal !== 'g' && was > 0 && s.v < 0.05 && a < 0)) s.v = 0;
  if (s.v > l.top + 0.5) s.v = l.top + 0.5;

  // across the road: steering (weak when slow), and sliding outwards when too fast for the bend
  const reach = s.v < 5 ? s.v / 5 : 1;
  let dd = (s.steer === 'l' ? -STEER : s.steer === 'r' ? STEER : 0) * reach;
  const k = sg.k, need = s.v * s.v * (k < 0 ? -k : k);
  if (need > l.grip) {
    dd += (k > 0 ? -1 : 1) * (need - l.grip) * DRIFT;
    s.slideF++;
    if (!s.sliding) { s.sliding = true; s.log.push({ f: s.f, what: 'slide' }); }
  } else s.sliding = false;
  const s0 = s.s;
  s.d += dd * DT;
  s.s += s.v * DT;
  s.f++;

  if (s.v > 1) { s.moveF++; if (s.d < -0.3) s.leftF++; }
  // the other lane on a blind bend: you can't see what is coming
  if (sg.blind && s.d > 0.2 && s.v > 1) {
    if (!s.inBlind) { s.inBlind = true; s.blind++; s.log.push({ f: s.f, what: 'blind' }); }
  } else s.inBlind = false;

  if (s.d < -EDGE || s.d > EDGE) return end(s, 'edge');
  for (const o of l.oncoming) {
    const p = oncomingAt(o, s.f), p0 = oncomingAt(o, s.f - 1);
    const len = o.kind === 'bus' || o.kind === 'truck' ? 10 : 4.5;
    if (s.s > p - 1 && s.s < p + len && s.d > 0.2) return end(s, 'oncoming');
    if (p0 + len >= s0 && p + len < s.s) { s.passed++; s.log.push({ f: s.f, what: 'pass' }); }
  }
  for (const v of l.ahead) {
    if (aheadGone(v, s.f)) continue;
    const back = aheadAt(v, s.f);
    const len = v.kind === 'truck' ? 9 : v.kind === 'cart' ? 4 : 5;
    if (s.s > back - 1.2 && s.s < back + len && s.d < 0.4) return end(s, 'behind');
  }
  for (const c of l.standing) if (s.s > c.x - 2.5 && s.s < c.x + 2.5 && s.d > c.d - 1.1 && s.d < c.d + 1.1) return end(s, 'animal');
  for (const c of l.crossing) if (crossingOn(c, s.f) && s.s > c.x - 3 && s.s < c.x + 3) return end(s, 'animal');
  for (const b of l.bumps) {
    if (s0 < b.x && s.s >= b.x && s.d > b.d - 0.8 && s.d < b.d + 0.8 && s.v > 6) {
      s.jolts++; s.v = s.v * 0.85; s.log.push({ f: s.f, what: 'jolt' });
    }
  }
  if (l.signals) for (const g of l.signals) if (s0 < g.at && s.s >= g.at && redCrossing(g, s.f)) return end(s, 'red');
  if (l.stops) {
    const mark = l.stops[s.stop];
    if (mark !== undefined) {
      if (s.s > mark + OVER_M) return end(s, 'over');
      if (s.v === 0 && s.s > mark - OVER_M) {
        s.still++;
        if (s.still === 20) {
          const err = s.s - mark;
          if (err > STOP_M) return end(s, 'over');
          if (err >= -STOP_M) {
            s.errors.push(Math.round(err * 100) / 100);
            s.log.push({ f: s.f, what: 'stop', n: s.stop });
            s.stop++;
            if (s.stop >= l.stops.length) return end(s, 'won');
            s.dwell = DWELL;
          }
        }
      } else s.still = 0;
    }
  } else if (s.s >= t.length) return end(s, 'won');
  if (s.f >= MAX_FRAMES) end(s, 'late');
}

function end(s: RoadState, o: Outcome) {
  s.done = true; s.outcome = o;
  s.log.push({ f: s.f, what: o === 'won' ? 'won' : o === 'run' ? 'late' : o });
}

export interface Result { won: boolean; outcome: Outcome; stars: number; score: number; secs: number; left: number; blind: number; jolts: number; slides: number; goal: boolean }
export const leftPct = (s: RoadState) => (s.moveF ? Math.floor((s.leftF * 100) / s.moveF) : 100);
export function goalMet(l: RoadLevel, s: RoadState): boolean {
  if (s.outcome !== 'won') return false;
  const g = l.goal;
  return g.kind === 'left' ? leftPct(s) >= g.pct : g.kind === 'time' ? s.f / FPS <= l.par : g.kind === 'smooth' ? s.jolts === 0 : s.blind === 0 && s.slideF === 0;
}
export function result(l: RoadLevel, s: RoadState): Result {
  const won = s.outcome === 'won';
  const secs = Math.round((s.f / FPS) * 10) / 10;
  const left = leftPct(s);
  const base = { outcome: s.outcome, secs, left, blind: s.blind, jolts: s.jolts, slides: s.slideF > 0 ? 1 : 0 };
  if (!won) return { ...base, won, stars: 0, score: 0, goal: false };
  const goal = goalMet(l, s);
  const perfect = secs <= l.par && s.jolts === 0 && s.blind === 0 && left >= 90;
  const stars = 1 + (goal ? 1 : 0) + (perfect ? 1 : 0);
  let score = 1_000 + Math.max(0, Math.min(1_000, Math.round((l.par - secs) * 30))) + left * 5;
  if (s.jolts === 0) score += 250;
  if (s.blind === 0) score += 250;
  if (s.slideF > 0) score -= 100;
  return { ...base, won, stars, score: Math.max(0, Math.min(3_000, score)), goal };
}

/** Plays a whole recording. */
export function replay(l: RoadLevel, inputs: { f: number; c: string }[]): RoadState {
  const by = new Map<number, string[]>();
  for (const i of inputs) { const a = by.get(i.f) ?? []; a.push(i.c); by.set(i.f, a); }
  const s = initState(l);
  while (!s.done) step(l, s, by.get(s.f) ?? []);
  return s;
}

// ------------------------------------------------------------- the careful rider

/**
 * A careful rider, used by the checker and to set each level's time to beat:
 * it keeps to the left lane, slows before every bend, follows a slow vehicle
 * until it turns off (it never overtakes), steers round animals standing in
 * its lane and potholes, and waits for animals crossing.
 */
export function carefulInputs(l: RoadLevel): { inputs: { f: number; c: string }[]; state: RoadState } {
  const s = initState(l);
  const t = trackOf(l);
  const inputs: { f: number; c: string }[] = [];
  const b = brakeOf(l) * 0.8;
  while (!s.done) {
    let target = l.top - 0.3;
    const si = segIndex(t, s.s);
    for (let i = si; i < t.segs.length && t.starts[i] < s.s + 260; i++) {
      const sg = t.segs[i];
      if (sg.k === 0) continue;
      const vs = bendSpeed(sg.k, l.grip * 0.82);
      target = Math.min(target, i === si ? vs : safeSpeed(t.starts[i] - s.s - 4, vs, b));
    }
    for (const c of l.crossing) {
      if (s.f > c.f1 || c.x < s.s - 3) continue;
      const eta = s.f + ((c.x - s.s) / (s.v > 3 ? s.v : 3)) * FPS;
      if (eta >= c.f0 - 90 && c.x - s.s < 220) target = Math.min(target, c.x - s.s < 8 ? 0 : safeSpeed(c.x - s.s - 8, 0, b));
    }
    if (l.stops) {
      const mark = l.stops[s.stop];
      if (mark !== undefined) target = Math.min(target, mark - s.s < 0.4 ? 0 : safeSpeed(mark - s.s - 0.3, 0, b));
    }
    if (l.signals) for (const g of l.signals) {
      if (g.at < s.s + 0.5) continue;
      const eta = s.f + ((g.at - s.s) / (s.v > 2 ? s.v : 2)) * FPS;
      if (g.at - s.s < 160 && (isRed(g, Math.floor(eta)) || isRed(g, Math.floor(eta) + 30) || isRed(g, s.f))) target = Math.min(target, g.at - s.s < 6 ? 0 : safeSpeed(g.at - s.s - 6, 0, b));
    }
    for (const v of l.ahead) {
      if (aheadGone(v, s.f)) continue;
      const gap = aheadAt(v, s.f) - s.s;
      if (gap < -1 || gap > 220) continue;
      target = Math.min(target, gap < 12 ? v.v * (gap < 8 ? 0.8 : 1) : safeSpeed(gap - 12, v.v, b));
    }
    // across: the middle of the left lane, nudged round an animal or a pothole ahead
    let want = LEFT_LANE;
    for (const c of l.standing) if (c.x > s.s - 4 && c.x < s.s + 45 && c.d < want + 1.7 && c.d > want - 1.7) want = c.d + 1.6 > 0 ? c.d - 1.6 : c.d + 1.6;
    for (const p of l.bumps) {
      if (p.x > s.s - 1 && p.x < s.s + 30 && p.d < want + 1 && p.d > want - 1) want = p.d + 1.1 < 0 ? p.d + 1.1 : p.d - 1.1;
    }
    let pedal: Pedal = s.pedal;
    if (s.v > target + 0.2) pedal = s.v > target + 0.9 || target < 1 ? 'b' : 'n';
    else if (s.v < target - 0.8) pedal = 'g';
    else if (s.pedal === 'b') pedal = 'n';
    if (target < 0.3 && s.v < 0.3) pedal = 'b';
    // creeping the last bit to a stop mark
    if (l.stops && s.dwell === 0) { const mark = l.stops[s.stop]; if (mark !== undefined && s.v === 0 && mark - s.s > 0.6 && target > 0) pedal = 'g'; }
    if (s.dwell > 0) pedal = 'b';
    const e = want - s.d;
    const steer: Steer = e > 0.08 ? 'r' : e < -0.08 ? 'l' : 'c';
    const codes: string[] = [];
    if (pedal !== s.pedal) codes.push(pedal);
    if (steer !== s.steer) codes.push(steer);
    for (const c of codes) inputs.push({ f: s.f, c });
    step(l, s, codes);
    if (s.f > MAX_FRAMES + 5) break;
  }
  return { inputs, state: s };
}

/** The time to beat: what the careful rider needs, with a little room. */
export function withPar(l: RoadLevel): RoadLevel {
  const { state } = carefulInputs(l);
  const secs = state.outcome === 'won' ? state.f / FPS : 200;
  return { ...l, par: Math.ceil(secs * 1.1) + 2 };
}

/** Whether a level is fair: the careful rider gets through keeping left, with no jolts and nothing risky. */
export function fair(l: RoadLevel): boolean {
  const { state } = carefulInputs(l);
  return state.outcome === 'won' && state.blind === 0 && state.jolts === 0 && leftPct(state) >= 90;
}

export { segAt };
