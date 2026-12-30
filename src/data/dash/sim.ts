// Copy of skrimfront src/lib/ghat/dash/sim.ts (Ghat Road Rider road dash), kept the same so the server can replay the daily ride. Re-copy when the app rules change.
/**
 * Ghat Road Rider (road dash) — the rules of one ride. You ride a bike down a
 * road with 2 to 4 lanes through a real Indian district, dodging Indian
 * traffic: autos, buses, trucks, tractors, bikes and cars going your way,
 * buses and trucks coming the other way on two-lane roads, cows standing on
 * the road, barricades, potholes and speed breakers. Tap left or right to
 * change lanes, hold GAS for speed, BRAKE to slow down. Collect chai cups,
 * pass close to vehicles (a near miss) for a bonus, slow down for speed
 * breakers and stay out of the oncoming lane.
 *
 * Nobody is ever hurt: touching a vehicle, an animal or a barricade ends the
 * ride with the bike stopping safely and a tip. The rules step 60 times a
 * second with plain sums only (+ − × ÷, no sin or cos), so every phone and
 * the server get exactly the same result from the same recorded moves. The
 * server keeps a copy (skrimback src/data/dash/).
 *
 * Moves: g (gas), n (let go), b (brake), l and r (one lane left or right).
 */
export const FPS = 60;
export const DT = 1 / FPS;
/** the longest a ride may run (4 minutes) */
export const MAX_FRAMES = 240 * FPS;
/** lane width (m) and how fast the bike moves across (m/s) */
export const LANE_W = 3.2;
export const LANE_V = 7.5;
/** speeding up, coasting down and braking (m/s²) */
export const ACC = 5;
export const COAST = 2;
export const BRAKE = 10;
/** the bike's length (m), and how close to a lane's middle counts as in it */
export const BIKE_LEN = 2;
export const HIT_W = 1.5;
/** going faster than this over a pothole or a speed breaker is a jolt (m/s) */
export const JOLT_V = 8.5;

export type VehicleKind = 'auto' | 'car' | 'bike' | 'bus' | 'truck' | 'tractor' | 'cart';
export const VEHICLE_LEN: Record<VehicleKind, number> = { auto: 3, car: 4.5, bike: 2, bus: 11, truck: 9, tractor: 5, cart: 3.5 };
/** a vehicle in a lane: where it is = d0 + v × seconds (v < 0 is coming towards you) */
export interface Vehicle { lane: number; d0: number; v: number; kind: VehicleKind }
export type HazardKind = 'pothole' | 'breaker' | 'cow' | 'barricade';
/** something on the road at d metres; a speed breaker spans every lane (lane is ignored) */
export interface Hazard { lane: number; d: number; kind: HazardKind }
export interface Chai { lane: number; d: number }

export type Goal = { kind: 'finish' } | { kind: 'chai'; n: number } | { kind: 'near'; n: number } | { kind: 'clean' } | { kind: 'time' };

export interface DashLevel {
  /** the overall ride number (0 for daily and weekly rides) */
  id: number;
  /** region 1 … 10 */
  part: number;
  seed: number;
  /** the place's names, for the screen (the rules don't read them) */
  state: string;
  district: string;
  land: string;
  lanes: number;
  /** the oncoming lane on a two-lane road (−1 when every lane goes your way) */
  oncomingLane: number;
  length: number;
  /** top speed and the easy cruising speed (m/s) */
  top: number;
  cruise: number;
  vehicles: Vehicle[];
  hazards: Hazard[];
  chai: Chai[];
  night: boolean;
  wet: boolean;
  goal: Goal;
  /** the time to beat (s) */
  par: number;
  kind: 'normal' | 'challenge' | 'boss' | 'finale';
}

export type Pedal = 'g' | 'n' | 'b';
export type Outcome = 'run' | 'won' | 'hit' | 'animal' | 'late';
export interface LogEvent { f: number; what: 'gas' | 'brake' | 'coast' | 'lane' | 'chai' | 'near' | 'jolt' | 'breaker' | 'hit' | 'animal' | 'won' | 'late'; n?: number }

export interface DashState {
  f: number;
  d: number;
  v: number;
  lane: number;
  x: number;
  pedal: Pedal;
  got: boolean[];
  passed: boolean[];
  /** which side of you each vehicle was last frame (+1 ahead, −1 behind) */
  side: number[];
  jolts: number;
  near: number;
  wrongFrames: number;
  done: boolean;
  outcome: Outcome;
  log: LogEvent[];
}

export const laneX = (l: DashLevel, lane: number) => (lane - (l.lanes - 1) / 2) * LANE_W;
export const vehicleAt = (c: Vehicle, f: number) => c.d0 + c.v * f * DT;

export function initState(l: DashLevel): DashState {
  return {
    f: 0, d: 0, v: l.cruise * 0.6, lane: 0, x: laneX(l, 0), pedal: 'n',
    got: l.chai.map(() => false), passed: l.vehicles.map(() => false), side: l.vehicles.map((c) => (vehicleAt(c, 0) >= 0 ? 1 : -1)),
    jolts: 0, near: 0, wrongFrames: 0, done: false, outcome: 'run', log: [],
  };
}

function end(s: DashState, o: Outcome) { s.done = true; s.outcome = o; s.log.push({ f: s.f, what: o === 'run' ? 'late' : o }); return s; }

/** One frame: the moves made this frame, then the bike moves. */
export function step(l: DashLevel, s: DashState, codes: string[]): DashState {
  if (s.done) return s;
  for (const c of codes) {
    if ((c === 'g' || c === 'n' || c === 'b') && c !== s.pedal) { s.pedal = c; s.log.push({ f: s.f, what: c === 'g' ? 'gas' : c === 'b' ? 'brake' : 'coast' }); }
    else if (c === 'l' && s.lane > 0) { s.lane--; s.log.push({ f: s.f, what: 'lane', n: s.lane }); }
    else if (c === 'r' && s.lane < l.lanes - 1) { s.lane++; s.log.push({ f: s.f, what: 'lane', n: s.lane }); }
  }
  // speed: gas towards the top speed, let go towards cruising, brake towards a stop
  if (s.pedal === 'g') s.v = s.v < l.top ? Math.min(l.top, s.v + ACC * DT) : Math.max(l.top, s.v - COAST * DT);
  else if (s.pedal === 'b') s.v = Math.max(0, s.v - BRAKE * DT);
  else s.v = s.v < l.cruise ? Math.min(l.cruise, s.v + ACC * 0.5 * DT) : Math.max(l.cruise, s.v - COAST * DT);
  // across the road, towards the chosen lane
  const tx = laneX(l, s.lane), step1 = LANE_V * DT;
  s.x = s.x < tx ? Math.min(tx, s.x + step1) : Math.max(tx, s.x - step1);
  const d0 = s.d;
  s.d += s.v * DT;
  const f1 = s.f + 1;
  // vehicles: touching one ends the ride; passing one close in the next lane is a near miss
  for (let i = 0; i < l.vehicles.length; i++) {
    const c = l.vehicles[i], cd = vehicleAt(c, f1), cx = laneX(l, c.lane);
    const gap = cd - s.d, dx = s.x - cx, ax = dx < 0 ? -dx : dx, reach = (VEHICLE_LEN[c.kind] + BIKE_LEN) / 2;
    if ((gap < 0 ? -gap : gap) < reach && ax < HIT_W) { s.f = f1; return end(s, 'hit'); }
    const side = gap >= 0 ? 1 : -1;
    if (side !== s.side[i]) {
      if (!s.passed[i] && ax >= HIT_W && ax < LANE_W * 1.35) {
        const rel = s.v - c.v;
        if (rel > 3 || rel < -3) { s.passed[i] = true; s.near++; s.log.push({ f: f1, what: 'near', n: i }); }
      }
      s.side[i] = side;
    }
  }
  // things on the road
  for (const h of l.hazards) {
    if (!(d0 < h.d && s.d >= h.d - (h.kind === 'cow' || h.kind === 'barricade' ? 1.6 : 0))) continue;
    if (h.kind === 'breaker') { if (d0 < h.d && s.d >= h.d) { if (s.v > JOLT_V) { s.jolts++; s.v = s.v * 0.6; s.log.push({ f: f1, what: 'breaker' }); } } continue; }
    const hx = laneX(l, h.lane), dx = s.x - hx, ax = dx < 0 ? -dx : dx;
    if (h.kind === 'pothole') { if (s.d >= h.d && ax < 1.0 && s.v > JOLT_V) { s.jolts++; s.v = s.v * 0.75; s.log.push({ f: f1, what: 'jolt' }); } continue; }
    if (ax < HIT_W) { s.f = f1; return end(s, h.kind === 'cow' ? 'animal' : 'hit'); }
  }
  for (let i = 0; i < l.chai.length; i++) {
    if (s.got[i]) continue;
    const c = l.chai[i];
    if (d0 < c.d + 1.2 && s.d >= c.d - 1.2) { const dx = s.x - laneX(l, c.lane); if ((dx < 0 ? -dx : dx) < 1.4) { s.got[i] = true; s.log.push({ f: f1, what: 'chai', n: i }); } }
  }
  if (l.oncomingLane >= 0 && s.lane === l.oncomingLane) s.wrongFrames++;
  s.f = f1;
  if (s.d >= l.length) return end(s, 'won');
  if (s.f >= MAX_FRAMES) return end(s, 'late');
  return s;
}

/** Plays a whole ride from its recorded moves. */
export function replay(l: DashLevel, inputs: { f: number; c: string }[]): DashState {
  const s = initState(l);
  let i = 0;
  while (!s.done) {
    const codes: string[] = [];
    while (i < inputs.length && inputs[i].f <= s.f) { if (inputs[i].f === s.f) codes.push(inputs[i].c); i++; }
    step(l, s, codes);
  }
  return s;
}

export interface Result { won: boolean; outcome: Outcome; stars: 0 | 1 | 2 | 3; score: number; secs: number; chai: number; chaiOf: number; near: number; jolts: number; wrongPct: number }

export function goalMet(l: DashLevel, s: DashState): boolean {
  const g = l.goal, got = s.got.filter(Boolean).length, secs = Math.round((s.f / FPS) * 10) / 10;
  if (g.kind === 'chai') return got >= g.n;
  if (g.kind === 'near') return s.near >= g.n;
  if (g.kind === 'clean') return s.jolts === 0 && s.wrongFrames === 0;
  if (g.kind === 'time') return secs <= l.par;
  return true;
}

/**
 * Stars: 1 for reaching the end, +1 for the ride's goal, +1 for a clean,
 * kind ride (no jolts, and hardly any time in the oncoming lane).
 */
export function result(l: DashLevel, s: DashState): Result {
  const secs = Math.round((s.f / FPS) * 10) / 10, got = s.got.filter(Boolean).length;
  const wrongPct = s.f ? Math.round((s.wrongFrames * 100) / s.f) : 0;
  if (s.outcome !== 'won') return { won: false, outcome: s.outcome, stars: 0, score: 0, secs, chai: got, chaiOf: l.chai.length, near: s.near, jolts: s.jolts, wrongPct };
  const goal = goalMet(l, s), clean = s.jolts === 0 && wrongPct <= 10;
  const stars = (1 + (goal ? 1 : 0) + (clean ? 1 : 0)) as 1 | 2 | 3;
  const timeBonus = secs < l.par ? Math.round((l.par - secs) * 20) : 0;
  const score = Math.max(100, 1000 + got * 25 + s.near * 40 - s.jolts * 60 - wrongPct * 5 + timeBonus + stars * 200);
  return { won: true, outcome: 'won', stars, score, secs, chai: got, chaiOf: l.chai.length, near: s.near, jolts: s.jolts, wrongPct };
}

// ---------------------------------------------------------------- the careful rider (the level checker and the tests)

/** Whether lane `lane` stays clear for `secs` seconds if the bike keeps speed `v` (vehicles, animals and barricades). */
function laneClear(l: DashLevel, s: DashState, lane: number, v: number, secs: number, margin: number): boolean {
  for (const c of l.vehicles) {
    if (c.lane !== lane) continue;
    const g0 = vehicleAt(c, s.f) - s.d, g1 = g0 + (c.v - v) * secs, reach = (VEHICLE_LEN[c.kind] + BIKE_LEN) / 2 + margin;
    const lo = g0 < g1 ? g0 : g1, hi = g0 < g1 ? g1 : g0;
    if (hi > -reach && lo < reach) return false;
  }
  for (const h of l.hazards) {
    if (h.kind !== 'cow' && h.kind !== 'barricade') continue;
    if (h.lane !== lane) continue;
    const g0 = h.d - s.d, g1 = g0 - v * secs, reach = 1.6 + margin;
    const lo = g0 < g1 ? g0 : g1, hi = g0 < g1 ? g1 : g0;
    if (hi > -reach && lo < reach) return false;
  }
  return true;
}
/** Whether a speed breaker is close ahead (within the distance needed to slow down to a safe speed). */
function breakerAhead(l: DashLevel, s: DashState): boolean {
  const need = s.v > JOLT_V - 1 ? (s.v * s.v - (JOLT_V - 1) * (JOLT_V - 1)) / (2 * BRAKE) + s.v * 0.3 + 2 : 0;
  for (const h of l.hazards) if (h.kind === 'breaker' && h.d > s.d && h.d - s.d < need) return true;
  return false;
}

/**
 * A careful rider who dodges what's ahead, keeps left when it's clear,
 * slows for speed breakers and picks up chai when it's safe. Used by the
 * level maker to make sure every ride can be finished, and by the tests.
 */
export function carefulInputs(l: DashLevel): { inputs: { f: number; c: string }[]; state: DashState } {
  const s = initState(l);
  const inputs: { f: number; c: string }[] = [];
  let pedal: Pedal = 'n';
  const push = (c: string) => { inputs.push({ f: s.f, c }); };
  while (!s.done) {
    const codes: string[] = [];
    const moving = s.x === laneX(l, s.lane);
    if (moving) {
      const look = 1.4;
      if (!laneClear(l, s, s.lane, s.v, look, 1.2)) {
        // try the lanes either side (left first), checking the lane we cross into
        const order = [s.lane - 1, s.lane + 1].filter((k) => k >= 0 && k < l.lanes).sort((a, b) => (a === l.oncomingLane ? 1 : 0) - (b === l.oncomingLane ? 1 : 0) || a - b);
        const ok = order.find((k) => laneClear(l, s, k, s.v, look + 0.6, 1.5));
        if (ok !== undefined) codes.push(ok < s.lane ? 'l' : 'r');
      } else if (s.lane > 0 && laneClear(l, s, s.lane - 1, s.v, 2.2, 2)) {
        codes.push('l');
      } else {
        // pick up chai in the next lane when it's safe
        const ch = l.chai.find((c, i) => !s.got[i] && c.d > s.d + 6 && c.d - s.d < 30 && (c.lane === s.lane - 1 || c.lane === s.lane + 1) && c.lane !== l.oncomingLane);
        if (ch && laneClear(l, s, ch.lane, s.v, 2.2, 2)) codes.push(ch.lane < s.lane ? 'l' : 'r');
      }
    }
    const clearAhead = laneClear(l, s, s.lane, s.v, 1.0, 1.5);
    const want: Pedal = breakerAhead(l, s) || !clearAhead ? 'b' : laneClear(l, s, s.lane, l.top, 2.5, 3) ? 'g' : 'n';
    if (want !== pedal) { pedal = want; codes.push(want); }
    for (const c of codes) push(c);
    step(l, s, codes);
  }
  return { inputs, state: s };
}
