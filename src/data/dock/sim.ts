// Copy of skrimfront src/lib/dock (Gaganyaan Docking's rules), kept the same so the server can replay the daily docking. Re-copy when the app rules change.
/**
 * Gaganyaan Docking — the rules of one docking. Your crew capsule starts
 * some way from a space station's docking port. Small thruster pushes move
 * it sideways, up and down, or forward and back; in space it keeps moving
 * until you push the other way. Touch the port slowly and lined up, and the
 * capsule is caught ("soft capture"). Too fast or off to the side and it
 * bounces off softly and mission control calls a calm "try again": nobody is
 * ever hurt. Fuel runs low if you push too much.
 *
 * Distances are in metres, the capsule's nose to the port: x is sideways, y
 * up and down, z the distance still to go. Only + − × ÷ are used, at a fixed
 * 60 steps a second, so a docking plays the same everywhere and the server
 * can replay it. Moves are single letters for the thrusters held: a / d
 * (left, right) or x (sideways off), w / s (up, down) or y (off), f / b
 * (forward, back) or z (off).
 */
export const FPS = 60;
export const DT = 1 / FPS;
export const MAX_FRAMES = 300 * FPS;
/** each thruster's push (m/s²), and fuel used per thruster per second */
export const THRUST = 0.12;
export const BURN = 1;
/** soft capture: closing speed, sideways speed and line-up allowed at contact */
export const CAPTURE_SPEED = 0.12;
export const CAPTURE_SIDE_SPEED = 0.05;
export const CAPTURE_OFF = 0.15;

export interface Panel { x: number; y: number; z: number; hx: number; hy: number; hz: number; kind: 'panel' | 'ship' }
export type Goal = { kind: 'gentle' } | { kind: 'fuel'; n: number } | { kind: 'centre' } | { kind: 'time' };
export interface DockLevel {
  id: number; part: number; seed: number;
  start: { x: number; y: number; z: number; vx: number; vy: number; vz: number };
  fuel: number;
  /** the port swings sideways as the station turns: amplitude (m) and how long one swing takes (s); 0 = still */
  swingA: number; swingT: number;
  /** a weak thruster side (sideways): 0.5 = half push to the right, 1 = both fine */
  weakRight: number;
  panels: Panel[];
  night: boolean;
  par: number;
  goal: Goal;
  kind: 'normal' | 'challenge' | 'boss' | 'finale';
  look: string;
}

export type Hold = -1 | 0 | 1;
export interface DockState {
  f: number;
  x: number; y: number; z: number; vx: number; vy: number; vz: number;
  hx: Hold; hy: Hold; hz: Hold;
  fuel: number;
  done: boolean;
  outcome: 'run' | 'docked' | 'fast' | 'off' | 'bump' | 'empty' | 'late' | 'away';
  /** at contact: closing speed (m/s) and how far off centre (m) */
  speed: number; off: number;
}

export function initState(l: DockLevel): DockState {
  const s = l.start;
  return { f: 0, x: s.x, y: s.y, z: s.z, vx: s.vx, vy: s.vy, vz: s.vz, hx: 0, hy: 0, hz: 0, fuel: l.fuel, done: false, outcome: 'run', speed: 0, off: 0 };
}

export const okCode = (c: string) => c.length === 1 && 'adxwsyfbz'.includes(c);

/** where the port is now, sideways, and how fast it moves (a gentle swing, with only + − × ÷) */
export function portAt(l: DockLevel, f: number): [number, number] {
  if (!l.swingA || !l.swingT) return [0, 0];
  // a triangle-smoothed swing: a parabola up and back, period swingT seconds
  const P = l.swingT * FPS, u = ((f % P) + P) % P / P;
  const tri = u < 0.5 ? u * 2 : 2 - u * 2;           // 0 → 1 → 0
  const sm = tri * tri * (3 - 2 * tri);               // smooth
  const dsm = 6 * tri * (1 - tri) * (u < 0.5 ? 2 : -2) / P * FPS;
  return [l.swingA * (sm * 2 - 1), l.swingA * 2 * dsm];
}

function inBox(p: Panel, x: number, y: number, z: number) {
  const dx = x - p.x, dy = y - p.y, dz = z - p.z;
  return dx < p.hx && dx > -p.hx && dy < p.hy && dy > -p.hy && dz < p.hz && dz > -p.hz;
}

export function step(l: DockLevel, s: DockState, codes: string[]): void {
  if (s.done) return;
  for (const c of codes) {
    if (c === 'a') s.hx = -1; else if (c === 'd') s.hx = 1; else if (c === 'x') s.hx = 0;
    else if (c === 'w') s.hy = 1; else if (c === 's') s.hy = -1; else if (c === 'y') s.hy = 0;
    else if (c === 'f') s.hz = -1; else if (c === 'b') s.hz = 1; else if (c === 'z') s.hz = 0;
  }
  const firing = (s.hx ? 1 : 0) + (s.hy ? 1 : 0) + (s.hz ? 1 : 0);
  if (s.fuel <= 0) { s.hx = 0; s.hy = 0; s.hz = 0; }
  else if (firing) s.fuel = Math.max(0, s.fuel - (BURN * firing) / FPS);
  const ax = s.hx === 1 ? THRUST * l.weakRight : s.hx * THRUST;
  s.vx += ax * DT; s.vy += s.hy * THRUST * DT; s.vz += s.hz * THRUST * DT;
  s.x += s.vx * DT; s.y += s.vy * DT; s.z += s.vz * DT;
  s.f++;
  for (const p of l.panels) if (inBox(p, s.x, s.y, s.z)) { s.done = true; s.outcome = 'bump'; return; }
  if (s.z <= 0) {
    const [px, pv] = portAt(l, s.f);
    const dx = s.x - px, off = Math.sqrt(dx * dx + s.y * s.y);
    const side = Math.sqrt((s.vx - pv) * (s.vx - pv) + s.vy * s.vy);
    s.speed = -s.vz; s.off = off; s.done = true;
    s.outcome = off > CAPTURE_OFF ? 'off' : -s.vz > CAPTURE_SPEED || side > CAPTURE_SIDE_SPEED ? 'fast' : 'docked';
    return;
  }
  if (s.z > l.start.z + 40 || s.x > 40 || s.x < -40 || s.y > 40 || s.y < -40) { s.done = true; s.outcome = 'away'; return; }
  if (s.f >= MAX_FRAMES) { s.done = true; s.outcome = s.fuel <= 0 ? 'empty' : 'late'; }
}

export function replay(l: DockLevel, inputs: { f: number; c: string }[]): DockState {
  const s = initState(l);
  const by = new Map<number, string[]>();
  for (const i of inputs) { const a = by.get(i.f) ?? []; a.push(i.c); by.set(i.f, a); }
  while (!s.done) step(l, s, by.get(s.f) ?? []);
  return s;
}

export interface Result { won: boolean; stars: number; score: number; secs: number; speedCm: number; offCm: number; fuelLeft: number; outcome: DockState['outcome'] }

export function goalMet(l: DockLevel, s: DockState): boolean {
  const g = l.goal;
  return g.kind === 'gentle' ? s.speed <= 0.06 : g.kind === 'fuel' ? (s.fuel * 100) / l.fuel >= g.n : g.kind === 'centre' ? s.off <= 0.05 : s.f / FPS <= l.par;
}

export function result(l: DockLevel, s: DockState): Result {
  const secs = Math.round(s.f / FPS), speedCm = Math.round(s.speed * 100), offCm = Math.round(s.off * 100), fuelLeft = Math.round((s.fuel * 100) / l.fuel);
  if (s.outcome !== 'docked') return { won: false, stars: 0, score: 0, secs, speedCm, offCm, fuelLeft, outcome: s.outcome };
  const score = Math.min(3000, Math.round(800 + (12 - speedCm) * 60 + (15 - offCm) * 40 + fuelLeft * 6 + Math.max(0, l.par - secs) * 8));
  const g = goalMet(l, s);
  const stars = 1 + (g ? 1 : 0) + (g && speedCm <= 8 && offCm <= 8 && secs <= l.par ? 1 : 0);
  return { won: true, stars, score, secs, speedCm, offCm, fuelLeft, outcome: s.outcome };
}

/**
 * A careful pilot: first lines up sideways and up/down while staying out at
 * a safe distance, then comes straight in along the port's line, slowing as
 * it gets close, and follows a swinging port. The checker keeps a docking
 * only if this pilot docks with 3 stars, so every docking can be done.
 */
export function carefulInputs(l: DockLevel): { inputs: { f: number; c: string }[]; state: DockState } {
  const s = initState(l);
  const inputs: { f: number; c: string }[] = [];
  const clamp = (v: number, a: number) => (v > a ? a : v < -a ? -a : v);
  // the pilot keeps out of every panel's depth until lined up
  const safeZ = l.panels.reduce((m, p) => Math.max(m, p.z + p.hz + 1.5), 6);
  const decide = (err: number, v: number, want: number, dead: number, weakPos = 1): Hold => {
    const dv = want - v;
    if (dv > dead * weakPos) return 1;
    if (dv < -dead) return -1;
    return 0;
  };
  let hx: Hold = 0, hy: Hold = 0, hz: Hold = 0;
  while (!s.done) {
    const [px, pv] = portAt(l, s.f);
    // aim where the port will be a moment ahead
    const ex = s.x - px, ey = s.y;
    const lined = Math.abs(ex) < 0.08 && Math.abs(ey) < 0.08 && Math.abs(s.vx - pv) < 0.03 && Math.abs(s.vy) < 0.03;
    const wantVx = pv + clamp(-ex * 0.5, 0.35), wantVy = clamp(-ey * 0.5, 0.35);
    const nx = decide(ex, s.vx, wantVx, 0.006);
    const ny = decide(ey, s.vy, wantVy, 0.006);
    // forward: come in while lined up (or still far out), hold just outside the safe distance until lined up, and touch gently
    const approach = -(Math.min(0.45, s.z * 0.12) + 0.03);
    let wantVz = lined || s.z > safeZ + 0.6 ? approach : 0;
    if (s.z < 1.2) wantVz = lined ? -0.05 : 0;
    const nz = decide(s.z, s.vz, wantVz, 0.008);
    const codes: string[] = [];
    if (nx !== hx) { codes.push(nx === 1 ? 'd' : nx === -1 ? 'a' : 'x'); hx = nx; }
    if (ny !== hy) { codes.push(ny === 1 ? 'w' : ny === -1 ? 's' : 'y'); hy = ny; }
    if (nz !== hz) { codes.push(nz === -1 ? 'f' : nz === 1 ? 'b' : 'z'); hz = nz; }
    for (const c of codes) inputs.push({ f: s.f, c });
    step(l, s, codes);
  }
  return { inputs, state: s };
}

/** Sets a docking's time to beat from the careful pilot. */
export function withPar(l: DockLevel): DockLevel {
  const { state } = carefulInputs(l);
  return { ...l, par: Math.ceil((state.f / FPS) * 1.3) + 5 };
}
