// Copy of skrimfront src/lib/bullet (the game's rules), kept the same so the server can replay the daily level. Re-copy when the app rules change.
/**
 * Bullet Train Sprint — the rules. You drive a high-speed train on a made-up
 * line: power up, coast, then brake so the train stops exactly at the
 * platform mark. Speed limits on curves and red signals must be kept; going
 * too fast for a curve or past a red signal stops the train calmly and ends
 * the level (never a crash). Passengers never fall: jumping straight from
 * power to brake only spills a cartoon cup of chai in the cabin.
 *
 * The rules step 60 times a second with plain sums only (no sin, cos, exp or
 * pow), so every phone and the server get exactly the same result from the
 * same recorded moves. The server keeps a copy (skrimback src/data/bullet/).
 */
export const FPS = 60;
export const DT = 1 / FPS;
/** The longest a level may run (7 minutes). */
export const MAX_FRAMES = 420 * FPS;

/** power, coast or brake */
export type Lever = 'g' | 'n' | 'b';
export interface Zone { from: number; to: number; limit: number }
export interface Signal { at: number; redUntil: number }
export interface Grade { from: number; to: number; g: number }
export type Goal = { kind: 'stop' } | { kind: 'near'; m: number } | { kind: 'time' } | { kind: 'smooth' };

export interface LineDef {
  id: number;
  line: number;
  seed: number;
  /** platform marks to stop at, in metres from the start, in order */
  stops: number[];
  /** speed limits (metres per second) on curves and works */
  limits: Zone[];
  signals: Signal[];
  /** slopes: + is downhill (pushes you on), − uphill */
  grades: Grade[];
  tunnels: { from: number; to: number }[];
  rain: boolean;
  night: boolean;
  /** the train's top speed here (metres per second) */
  top: number;
  /** seconds a careful driver needs, with some room (beat it for the time star) */
  par: number;
  goal: Goal;
  kind: 'normal' | 'challenge' | 'boss' | 'finale';
}

export type Outcome = 'run' | 'won' | 'over' | 'red' | 'speed' | 'late';
export interface LogEvent { f: number; what: 'power' | 'brake' | 'coast' | 'spill' | 'stop' | 'go' | 'limit' | 'green' | 'over' | 'red' | 'speed' | 'late' | 'won'; n?: number }
export interface BulletState {
  f: number;
  x: number;
  v: number;
  lever: Lever;
  /** frames since the lever last changed */
  since: number;
  /** the last lever before coasting (to tell a jump from power to brake) */
  was: Lever;
  stop: number;
  /** metres from the mark at each stop so far (+ past it, − short of it) */
  errors: number[];
  /** frames standing still */
  still: number;
  /** frames left to stand at a platform before the doors close again */
  dwell: number;
  spills: number;
  done: boolean;
  outcome: Outcome;
  log: LogEvent[];
}

/** how hard the train can push and brake (metres per second each second) */
export const ACC = 5, POWER = 330, BRAKE = 4.2, RAIN_BRAKE = 3, RAIN_ACC = 3.6;
/** a stop counts within this many metres of the mark */
export const DOOR_M = 10;
/** going this much over a limit stops the train */
export const OVER = 1.4;
/** frames of coasting that make a change from power to brake gentle */
export const GENTLE = 30;

export function initState(_l: LineDef): BulletState {
  return { f: 0, x: 0, v: 0, lever: 'n', since: 0, was: 'n', stop: 0, errors: [], still: 0, dwell: 0, spills: 0, done: false, outcome: 'run', log: [] };
}

export function gradeAt(l: LineDef, x: number): number {
  for (const g of l.grades) if (x >= g.from && x < g.to) return g.g;
  return 0;
}
export function limitAt(l: LineDef, x: number): number {
  let lim = l.top;
  for (const z of l.limits) if (x >= z.from && x < z.to && z.limit < lim) lim = z.limit;
  return lim;
}
export function isRed(s: Signal, f: number): boolean { return f < s.redUntil * FPS; }
export const brakeOf = (l: LineDef) => (l.rain ? RAIN_BRAKE : BRAKE);

/** One frame: the moves made this frame (the last lever wins), then the train moves. */
export function step(l: LineDef, s: BulletState, codes: string[]) {
  if (s.done) return;
  for (const c of codes) {
    if ((c === 'g' || c === 'n' || c === 'b') && c !== s.lever) {
      // straight from power to brake (without coasting half a second) spills the chai
      if (c === 'b' && s.v > 20 && (s.lever === 'g' || (s.lever === 'n' && s.was === 'g' && s.since < GENTLE))) { s.spills++; s.log.push({ f: s.f, what: 'spill' }); }
      if (s.lever !== 'n') s.was = s.lever;
      s.lever = c; s.since = 0;
      s.log.push({ f: s.f, what: c === 'g' ? 'power' : c === 'b' ? 'brake' : 'coast' });
    }
  }
  // standing at a platform: the doors are open, the train can't move yet
  if (s.dwell > 0) {
    s.dwell--;
    if (s.dwell === 0) s.log.push({ f: s.f, what: 'go' });
    s.f++; s.since++;
    return;
  }
  // a slope, air and a little rolling drag (so a coasting train slows and stops)
  let a = gradeAt(l, s.x) - 0.0002 * s.v * s.v - (s.v > 0 ? 0.06 : 0);
  if (s.lever === 'g' && s.v < l.top) {
    const cap = l.rain ? RAIN_ACC : ACC;
    a += Math.min(cap, POWER / (s.v < 1 ? 1 : s.v));
  }
  // the brakes hold a train that has stopped, even on a slope
  if (s.lever === 'b' && s.v === 0) a = 0;
  else if (s.lever === 'b') a -= brakeOf(l);
  const was = s.v;
  s.v += a * DT;
  if (s.v < 0 || (s.lever !== 'g' && was > 0 && s.v < 0.05 && a < 0)) s.v = 0;
  if (s.v > l.top + 0.5) s.v = l.top + 0.5;
  const x0 = s.x;
  s.x += s.v * DT;
  s.f++; s.since++;

  // signals: never pass a red one
  for (const sg of l.signals) {
    if (x0 < sg.at && s.x >= sg.at && isRed(sg, s.f)) return end(s, 'red');
    if (s.f === Math.round(sg.redUntil * FPS) && x0 < sg.at) s.log.push({ f: s.f, what: 'green' });
  }
  // speed limits: a little over is let go, more stops the train
  if (s.v > limitAt(l, s.x) + OVER) return end(s, 'speed');
  for (const z of l.limits) if (x0 < z.from && s.x >= z.from) s.log.push({ f: s.f, what: 'limit', n: z.limit });

  const mark = l.stops[s.stop];
  if (mark !== undefined) {
    if (s.x > mark + DOOR_M * 4) return end(s, 'over');
    if (s.v === 0) {
      s.still++;
      if (s.still === 20) {
        const err = s.x - mark;
        if (err > DOOR_M) return end(s, 'over');
        if (err >= -DOOR_M) {
          s.errors.push(Math.round(err * 100) / 100);
          s.log.push({ f: s.f, what: 'stop', n: s.stop });
          s.stop++;
          if (s.stop >= l.stops.length) return end(s, 'won');
          s.dwell = 2 * FPS;
        }
      }
    } else s.still = 0;
  }
  if (s.f >= MAX_FRAMES) end(s, 'late');
}

function end(s: BulletState, o: Outcome) {
  s.done = true; s.outcome = o; s.v = o === 'won' ? 0 : s.v;
  s.log.push({ f: s.f, what: o === 'won' ? 'won' : o === 'run' ? 'late' : o });
}

export interface Result { won: boolean; outcome: Outcome; stars: number; score: number; secs: number; worst: number; avg: number; spills: number; goal: boolean }
export function goalMet(l: LineDef, s: BulletState): boolean {
  if (s.outcome !== 'won') return false;
  const g = l.goal, worst = worstOf(s), secs = s.f / FPS;
  return g.kind === 'stop' ? worst <= 3 : g.kind === 'near' ? worst <= g.m : g.kind === 'time' ? secs <= l.par : s.spills === 0;
}
const worstOf = (s: BulletState) => s.errors.reduce((m, e) => (e < 0 ? -e : e) > m ? (e < 0 ? -e : e) : m, 0);
export function result(l: LineDef, s: BulletState): Result {
  const won = s.outcome === 'won';
  const secs = Math.round((s.f / FPS) * 10) / 10;
  const worst = Math.round(worstOf(s) * 100) / 100;
  const avg = s.errors.length ? Math.round((s.errors.reduce((t, e) => t + (e < 0 ? -e : e), 0) / s.errors.length) * 100) / 100 : 0;
  if (!won) return { won, outcome: s.outcome, stars: 0, score: 0, secs, worst, avg, spills: s.spills, goal: false };
  const goal = goalMet(l, s);
  const perfect = worst <= 1 && secs <= l.par;
  const stars = 1 + (goal ? 1 : 0) + (perfect ? 1 : 0);
  let score = 0;
  for (const e of s.errors) { const a = e < 0 ? -e : e; score += a >= 12.5 ? 0 : Math.round(500 - a * 40); }
  score += Math.max(0, Math.min(800, Math.round((l.par - secs) * 20)));
  if (s.spills === 0) score += 300;
  return { won, outcome: 'won', stars, score: Math.min(3_000, score), secs, worst, avg, spills: s.spills, goal };
}

/** Plays a whole recording. */
export function replay(l: LineDef, inputs: { f: number; c: string }[]): BulletState {
  const by = new Map<number, string[]>();
  for (const i of inputs) { const a = by.get(i.f) ?? []; a.push(i.c); by.set(i.f, a); }
  const s = initState(l);
  while (!s.done) step(l, s, by.get(s.f) ?? []);
  return s;
}

// ------------------------------------------------------------- the careful driver

/** The fastest speed from which the train can still slow to `to` within `d` metres (with some room). */
function safeSpeed(d: number, to: number, b: number): number { return d <= 0 ? to : Math.sqrt(to * to + 2 * b * d); }

/**
 * A careful driver, used by the checker and to set each level's time to
 * beat: it keeps under every limit, waits at red signals, coasts before
 * braking (no spilt chai) and stops at each mark.
 */
export function carefulInputs(l: LineDef): { inputs: { f: number; c: string }[]; state: BulletState } {
  const s = initState(l);
  const inputs: { f: number; c: string }[] = [];
  const b = brakeOf(l) * 0.86;
  let want: Lever = 'n';
  while (!s.done) {
    let target = l.top - 0.5;
    const mark = l.stops[s.stop];
    if (mark !== undefined) target = Math.min(target, safeSpeed(mark - s.x - 0.02, 0, b));
    for (const z of l.limits) {
      if (s.x < z.to) target = Math.min(target, s.x >= z.from ? z.limit - 0.6 : safeSpeed(z.from - s.x - 15, z.limit - 0.6, b));
    }
    for (const sg of l.signals) if (s.x < sg.at && isRed(sg, s.f + 30)) target = Math.min(target, safeSpeed(sg.at - s.x - 25, 0, b));
    const slope = gradeAt(l, s.x);
    let next: Lever = s.lever;
    if (s.dwell > 0) next = 'n';
    else if (s.v > target + 0.15) next = s.lever === 'g' ? 'n' : s.lever === 'n' && s.since < GENTLE && s.was === 'g' && s.v > 20 && s.v < target + 2.5 ? 'n' : 'b';
    else if (s.v < target - (target < 3 ? 0.2 : 1.2) - (slope > 0 ? 0 : 0)) next = s.lever === 'b' ? 'n' : 'g';
    else if (s.lever === 'b' && s.v < target - 0.05 && !(mark !== undefined && mark - s.x < 3)) next = 'n';
    else if (s.lever === 'g' && s.v > target - 0.4) next = 'n';
    // creeping the last few metres to the mark
    if (mark !== undefined && s.v === 0 && s.dwell === 0 && mark - s.x > 0.4) next = 'g';
    if (next !== want || next !== s.lever) { if (next !== s.lever) inputs.push({ f: s.f, c: next }); want = next; }
    step(l, s, next !== s.lever ? [next] : []);
    if (s.f > MAX_FRAMES + 5) break;
  }
  return { inputs, state: s };
}

/** The time to beat: what the careful driver needs, with a little room. */
export function withPar(l: LineDef): LineDef {
  const { state } = carefulInputs(l);
  const secs = state.outcome === 'won' ? state.f / FPS : 120;
  return { ...l, par: Math.ceil(secs * 1.08) + 2 };
}
