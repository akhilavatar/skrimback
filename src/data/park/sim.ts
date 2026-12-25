// Copy of skrimfront src/lib/park (Gaadi Park Karo's rules), kept the same so the server can replay the daily spot. Re-copy when the app rules change.
/**
 * Gaadi Park Karo — the rules. Park a small car in a tight spot: pick the
 * gear (forward or reverse), turn the wheel (it stays where you leave it,
 * like a real car's), creep with GAS and stop with BRAKE. The car is parked
 * when it stands still inside the spot, lined up with it. Touching anything
 * (another car, a kerb, a pillar, a scooter, a cow) ends the level with a
 * gentle stop: nobody is ever hurt. Slow, smooth moves score best; the seat
 * belt is always on.
 *
 * Plain sums only (the car moves with lib/road/car.ts), 60 steps a second,
 * so the server can replay a park from its recorded moves.
 */
import { carBox, centreOf, hits, move, WHEEL_STEPS, type Box, type Pose } from '../road/car.js';

export const FPS = 60;
export const DT = 1 / FPS;
/** the longest a level may run (4 minutes) */
export const MAX_FRAMES = 240 * FPS;
/** creeping speeds (metres per second), how hard the car speeds up and brakes */
export const TOP_FWD = 2.4, TOP_REV = 1.6, ACC = 1.3, BRAKE = 4, DRAG = 0.25;
/** wheel steps the wheel turns each frame while you hold ◀ or ▶ */
export const WHEEL_RATE = 1;

export type ObKind = 'car' | 'scooter' | 'kerb' | 'wall' | 'pillar' | 'cow' | 'person' | 'cart' | 'plant' | 'puddle';
export interface Obstacle extends Box { kind: ObKind; tint: number }
export interface Spot extends Box { /** which way the car must face in it: 1 the spot's heading, −1 the other way, 0 either */ face: 1 | -1 | 0 }
export type Goal = { kind: 'neat' } | { kind: 'time' } | { kind: 'moves'; n: number } | { kind: 'smooth' };
export interface ParkLevel {
  id: number;
  part: number;
  seed: number;
  start: Pose;
  spot: Spot;
  obstacles: Obstacle[];
  /** a slope: how hard it pushes the car towards +z (metres per second each second), on hill lanes */
  slope: number;
  /** wet ground: the brakes need longer */
  wet: boolean;
  night: boolean;
  /** seconds and gear changes a careful driver needs, with some room */
  par: number;
  parMoves: number;
  goal: Goal;
  kind: 'normal' | 'challenge' | 'boss' | 'finale';
  /** what the place looks like: 'street', 'basement', 'hill', 'lawn', … */
  look: string;
  /** the careful driver's plan: drive in this gear with the wheel here for this many metres, one after another */
  plan: Leg[];
}
export interface Leg { gear: 1 | -1; wheel: number; dist: number }

export type Pedal = 'g' | 'n' | 'b';
export type Outcome = 'run' | 'won' | 'touch' | 'late';
export interface ParkState {
  f: number;
  pose: Pose;
  /** speed along the heading (+ forward, − backward) */
  v: number;
  gear: 1 | -1;
  wheel: number;
  pedal: Pedal;
  /** ◀ held (l), ▶ held (r), straighten held (z), or none (c) */
  hands: 'l' | 'r' | 'z' | 'c';
  /** gear changes, and hard stops (stamping on the brake at over 1.8 m/s) */
  moves: number;
  hard: number;
  still: number;
  /** what was touched, if anything */
  touched: number;
  done: boolean;
  outcome: Outcome;
  /** how far off the spot the car ended (metres off centre, across and along, and how far off line) */
  off: { across: number; along: number; angle: number } | null;
}

export function initState(l: ParkLevel): ParkState {
  return { f: 0, pose: { ...l.start }, v: 0, gear: 1, wheel: 0, pedal: 'n', hands: 'c', moves: 0, hard: 0, still: 0, touched: -1, done: false, outcome: 'run', off: null };
}

/** How the car sits in the spot: metres off centre across and along it, and how far off line (0 = lined up). */
export function fit(l: ParkLevel, p: Pose) {
  const s = l.spot, [cx, cz] = centreOf(p), dx = cx - s.x, dz = cz - s.z;
  const along = dx * s.hx + dz * s.hz, across = dx * -s.hz + dz * s.hx;
  const dot = p.hx * s.hx + p.hz * s.hz, cross = p.hx * s.hz - p.hz * s.hx;
  return { across: across < 0 ? -across : across, along: along < 0 ? -along : along, angle: cross < 0 ? -cross : cross, dot };
}
export const IN_ACROSS = 0.35, IN_ALONG = 0.6, IN_ANGLE = 0.08;
export function parkedIn(l: ParkLevel, p: Pose): boolean {
  const f = fit(l, p);
  if (f.across > IN_ACROSS || f.along > IN_ALONG || f.angle > IN_ANGLE) return false;
  return l.spot.face === 0 || (l.spot.face === 1 ? f.dot > 0 : f.dot < 0);
}

/** One frame: the moves (f or v picks the gear, g n b the pedal, l r z c the wheel), then the car moves. */
export function step(l: ParkLevel, s: ParkState, codes: string[]) {
  if (s.done) return;
  for (const c of codes) {
    if ((c === 'f' || c === 'v') && (c === 'f' ? 1 : -1) !== s.gear) { s.gear = c === 'f' ? 1 : -1; s.moves++; }
    else if (c === 'g' || c === 'n' || c === 'b') { if (c === 'b' && s.pedal !== 'b' && (s.v > 1.8 || s.v < -1.8)) s.hard++; s.pedal = c; }
    else if (c === 'l' || c === 'r' || c === 'z' || c === 'c') s.hands = c;
  }
  if (s.hands === 'l' && s.wheel > -WHEEL_STEPS) s.wheel -= WHEEL_RATE;
  else if (s.hands === 'r' && s.wheel < WHEEL_STEPS) s.wheel += WHEEL_RATE;
  else if (s.hands === 'z' && s.wheel !== 0) s.wheel += s.wheel > 0 ? -WHEEL_RATE : WHEEL_RATE;

  // along the heading: the slope, a little drag, the engine in the chosen gear, the brakes
  const along = l.slope * s.pose.hz, slope = along < 0 ? -along : along;
  const brake = l.wet ? BRAKE * 0.7 : BRAKE;
  const was = s.v;
  if (s.pedal === 'b' && was === 0) {
    // the brake holds a stopped car, even on a hill
  } else {
    let a = along;
    if (was !== 0) a -= was > 0 ? DRAG : -DRAG;
    if (s.pedal === 'g' && was * s.gear < (s.gear === 1 ? TOP_FWD : TOP_REV)) a += s.gear * ACC;
    if (s.pedal === 'b') a += was > 0 ? -brake : brake;
    s.v = was + a * DT;
    const crossed = (was > 0 && s.v < 0) || (was < 0 && s.v > 0);
    // braking or drag stops the car rather than sending it the other way (unless the hill is steep enough to roll it)
    if (crossed && (s.pedal === 'b' || (s.pedal === 'n' && slope <= DRAG))) s.v = 0;
    if (was === 0 && s.pedal === 'n' && slope <= DRAG) s.v = 0;
    if (s.pedal === 'n' && s.v !== 0 && (s.v < 0 ? -s.v : s.v) < 0.02 && slope <= DRAG) s.v = 0;
  }
  if (s.v > TOP_FWD + 0.3) s.v = TOP_FWD + 0.3; else if (s.v < -(TOP_REV + 0.3)) s.v = -(TOP_REV + 0.3);
  s.pose = move(s.pose, s.wheel, s.v * DT);
  s.f++;

  const me = carBox(s.pose);
  for (let i = 0; i < l.obstacles.length; i++) if (l.obstacles[i].kind !== 'puddle' && hits(me, l.obstacles[i])) { s.touched = i; return end(l, s, 'touch'); }
  if (s.v === 0 && parkedIn(l, s.pose)) { s.still++; if (s.still >= 30) return end(l, s, 'won'); } else s.still = 0;
  if (s.f >= MAX_FRAMES) end(l, s, 'late');
}

function end(l: ParkLevel, s: ParkState, o: Outcome) {
  s.done = true; s.outcome = o;
  if (o === 'won') { const f = fit(l, s.pose); s.off = { across: Math.round(f.across * 100) / 100, along: Math.round(f.along * 100) / 100, angle: Math.round(f.angle * 1000) / 1000 }; }
}

export interface Result { won: boolean; outcome: Outcome; stars: number; score: number; secs: number; cm: number; moves: number; hard: number; goal: boolean }
/** how far off centre the car ended, in centimetres (across counts most) */
export const offCm = (s: ParkState) => (s.off ? Math.round((s.off.across + s.off.along * 0.5) * 100) : 999);
export function goalMet(l: ParkLevel, s: ParkState): boolean {
  if (s.outcome !== 'won') return false;
  const g = l.goal;
  return g.kind === 'neat' ? offCm(s) <= 15 : g.kind === 'time' ? s.f / FPS <= l.par : g.kind === 'moves' ? s.moves <= g.n : s.hard === 0;
}
export function result(l: ParkLevel, s: ParkState): Result {
  const won = s.outcome === 'won';
  const secs = Math.round((s.f / FPS) * 10) / 10, cm = offCm(s);
  const base = { outcome: s.outcome, secs, cm, moves: s.moves, hard: s.hard };
  if (!won) return { ...base, won, stars: 0, score: 0, goal: false };
  const goal = goalMet(l, s);
  const perfect = cm <= 20 && secs <= l.par && s.moves <= l.parMoves && s.hard === 0;
  let score = 1_000 + Math.max(0, 1_000 - cm * 20) + Math.max(0, Math.min(600, Math.round((l.par - secs) * 40)));
  score -= Math.max(0, s.moves - l.parMoves) * 60 + s.hard * 80;
  return { ...base, won, stars: 1 + (goal ? 1 : 0) + (perfect ? 1 : 0), score: Math.max(0, Math.min(3_000, score)), goal };
}

export function replay(l: ParkLevel, inputs: { f: number; c: string }[]): ParkState {
  const by = new Map<number, string[]>();
  for (const i of inputs) { const a = by.get(i.f) ?? []; a.push(i.c); by.set(i.f, a); }
  const s = initState(l);
  while (!s.done) step(l, s, by.get(s.f) ?? []);
  return s;
}

// ------------------------------------------------------------- the careful driver

/**
 * A careful driver who follows the level's plan: for each leg it stops,
 * picks the gear, turns the wheel to the leg's place while standing still,
 * then creeps the leg's distance and brakes to a stop. Used by the checker
 * and to set the time to beat.
 */
export function carefulInputs(l: ParkLevel): { inputs: { f: number; c: string }[]; state: ParkState } {
  const s = initState(l);
  const inputs: { f: number; c: string }[] = [];
  const press = (cs: string[]) => { for (const c of cs) inputs.push({ f: s.f, c }); step(l, s, cs); };
  const want = (pedal: Pedal, hands: ParkState['hands'], extra: string[] = []) => {
    const cs = [...extra];
    if (pedal !== s.pedal) cs.push(pedal);
    if (hands !== s.hands) cs.push(hands);
    press(cs);
  };
  const brake = l.wet ? BRAKE * 0.7 : BRAKE;
  for (const leg of l.plan) {
    // stop, choose the gear, set the wheel
    let guard = 0;
    while (s.v !== 0 && !s.done && guard++ < 600) want('b', 'c');
    if (s.gear !== leg.gear) want('b', 'c', [leg.gear === 1 ? 'f' : 'v']);
    while (s.wheel !== leg.wheel && !s.done) want('b', s.wheel < leg.wheel ? 'r' : 'l');
    // creep the leg's distance, braking to stop on it
    let gone = 0, last = { ...s.pose };
    const cruise = Math.min(leg.gear === 1 ? TOP_FWD : TOP_REV, 1.4);
    guard = 0;
    while (!s.done && guard++ < MAX_FRAMES) {
      const left = leg.dist - gone, sp = s.v * leg.gear;
      const slope = l.slope < 0 ? -l.slope : l.slope;
      const stopIn = (sp * sp) / (2 * (brake - slope)) + sp * DT;
      if (left <= stopIn + 0.005 || left <= 0) { if (s.v === 0) break; want('b', 'c'); }
      else if (sp > cruise + 0.25) want('b', 'c');
      else if (sp < cruise - 0.05) want('g', 'c');
      else want(s.pedal === 'b' ? 'b' : 'n', 'c');
      const dx = s.pose.x - last.x, dz = s.pose.z - last.z; gone += Math.sqrt(dx * dx + dz * dz); last = { ...s.pose };
    }
  }
  // hold the brake until the park counts
  let guard = 0;
  while (!s.done && guard++ < 120) want('b', 'c');
  return { inputs, state: s };
}

export function withPar(l: ParkLevel): ParkLevel {
  const { state } = carefulInputs(l);
  return { ...l, par: state.outcome === 'won' ? Math.ceil((state.f / FPS) * 1.25) + 3 : 120, parMoves: Math.max(state.moves, 1) };
}
