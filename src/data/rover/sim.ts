// Copy of skrimfront src/lib/rover (Chandrayaan Rover Run's rules), kept the same so the server can replay the daily drive. Re-copy when the app rules change.
/**
 * Chandrayaan Rover Run — the rules of one drive. A small six-wheeled rover
 * leaves its lander, drives across made-up ground near the Moon's south pole
 * to pick up rock and ice samples, and comes back within range of the lander
 * before its battery runs out. Boulders stop it, a steep crater edge or
 * driving too fast across a slope tips it (a slow, gentle roll, and the drive
 * starts again: the rover is never broken), cold shadow drains the battery
 * faster, soft dust slows it, and in some places night is coming. In the
 * first regions a boulder is a soft bump (the rover stops, backs off a little
 * and loses some battery) a few times before it ends the drive.
 *
 * The ground is seen from above: x to the right, z ahead, in metres; the
 * lander stands at 0, 0. The rover turns on the spot or while driving, by a
 * fixed small angle each step (worked out once as plain numbers below), so
 * only + − × ÷ and square roots are used, at a fixed 60 steps a second: a
 * drive plays the same everywhere and the server can replay it. Moves are
 * single letters for what is held: l / r (steer left, right) or x (straight),
 * f / b (drive forward, brake or reverse) or z (let go).
 */
export const FPS = 60;
export const DT = 1 / FPS;
export const MAX_FRAMES = 300 * FPS;
/** top speed, speed in soft dust, reverse speed (m/s), and how fast it speeds up, rolls to a stop and brakes (m/s²) */
export const VMAX = 2.2;
export const VDUST = 0.8;
export const VBACK = 0.6;
export const ACC = 0.8;
export const COAST = 0.6;
export const BRAKE = 1.6;
/** one step's turn: 1.2 degrees (cos and sin worked out once) */
const TC = 0.9997806834748455, TS = 0.020942419883356957;
/** the rover's half-width for touching boulders, how close a sample must be to pick it up, and how close the lander counts as home */
export const ROVER_R = 0.7;
export const PICK_R = 1.2;
export const HOME_R = 3;
/** battery used each second: standing, per m/s of driving, and extra in cold shadow; sunlight charges a standing rover */
export const IDLE_USE = 0.1;
export const DRIVE_USE = 0.6;
export const COLD_USE = 0.8;
export const SUN_CHARGE = 0.5;
export const EDGE = 45;
/** a soft bump: battery lost (share of the full battery) and points taken off */
export const BUMP_COST = 0.06;
export const BUMP_POINTS = 150;

export interface Zone { x: number; z: number; r: number; kind: 'rock' | 'steep' | 'slope' | 'shadow' | 'dust'; /** slopes: the fastest safe speed across */ sv?: number }
export interface Sample { x: number; z: number; ice: boolean }
export type Goal = { kind: 'battery'; n: number } | { kind: 'time' } | { kind: 'short'; n: number };
export interface RoverLevel {
  id: number; part: number; seed: number;
  start: { x: number; z: number; hx: number; hz: number };
  samples: Sample[];
  zones: Zone[];
  battery: number;
  /** night is coming: seconds until dark (0 = no hurry) */
  limit: number;
  par: number;
  goal: Goal;
  kind: 'normal' | 'challenge' | 'boss' | 'finale';
  look: string;
}

export type Hold = -1 | 0 | 1;
export interface RoverState {
  f: number;
  x: number; z: number; hx: number; hz: number; v: number;
  steer: Hold; gas: Hold;
  battery: number;
  got: boolean[];
  dist: number;
  done: boolean;
  outcome: 'run' | 'home' | 'tip' | 'bump' | 'empty' | 'late' | 'away';
  /** soft bumps against boulders so far */
  bumps: number;
}

/** soft bumps a drive allows before a boulder ends it: 3 in the first three regions, none later or on a boss or finale */
export function bumpsAllowed(l: RoverLevel): number {
  if (l.kind === 'boss' || l.kind === 'finale') return 0;
  return l.part <= 3 ? 3 : 0;
}

export function initState(l: RoverLevel): RoverState {
  const s = l.start;
  return { f: 0, x: s.x, z: s.z, hx: s.hx, hz: s.hz, v: 0, steer: 0, gas: 0, battery: l.battery, got: l.samples.map(() => false), dist: 0, done: false, outcome: 'run', bumps: 0 };
}

export const okCode = (c: string) => c.length === 1 && 'lrxfbz'.includes(c);
const d2 = (ax: number, az: number, bx: number, bz: number) => (ax - bx) * (ax - bx) + (az - bz) * (az - bz);
export const inZone = (zn: Zone, x: number, z: number) => d2(x, z, zn.x, zn.z) < zn.r * zn.r;

export function step(l: RoverLevel, s: RoverState, codes: string[]): void {
  if (s.done) return;
  for (const c of codes) {
    if (c === 'l') s.steer = -1; else if (c === 'r') s.steer = 1; else if (c === 'x') s.steer = 0;
    else if (c === 'f') s.gas = 1; else if (c === 'b') s.gas = -1; else if (c === 'z') s.gas = 0;
  }
  let cold = false, dust = false;
  for (const zn of l.zones) if (inZone(zn, s.x, s.z)) { if (zn.kind === 'shadow') cold = true; if (zn.kind === 'dust') dust = true; }
  // turning: left turns the heading anticlockwise on the map
  if (s.steer && s.battery > 0) {
    const sn = s.steer === -1 ? TS : -TS;
    const nx = s.hx * TC - s.hz * sn, nz = s.hx * sn + s.hz * TC;
    const n = Math.sqrt(nx * nx + nz * nz);
    s.hx = nx / n; s.hz = nz / n;
  }
  // speed: forward speeds up, brake slows and then reverses gently, letting go rolls to a stop
  const top = dust ? VDUST : VMAX;
  if (s.battery <= 0) { s.v = s.v > COAST * DT ? s.v - COAST * DT : s.v < -COAST * DT ? s.v + COAST * DT : 0; }
  else if (s.gas === 1) { s.v = s.v < 0 ? Math.min(0, s.v + BRAKE * DT) : s.v + ACC * DT; if (s.v > top) s.v = Math.max(top, s.v - BRAKE * DT); }
  else if (s.gas === -1) { s.v = s.v > 0 ? Math.max(0, s.v - BRAKE * DT) : Math.max(-VBACK, s.v - ACC * DT); }
  else { s.v = s.v > COAST * DT ? s.v - COAST * DT : s.v < -COAST * DT ? s.v + COAST * DT : 0; if (s.v > top) s.v = Math.max(top, s.v - BRAKE * DT); }
  const sp = s.v < 0 ? -s.v : s.v;
  s.x += s.hx * s.v * DT; s.z += s.hz * s.v * DT; s.dist += sp * DT;
  // battery: standing costs a little, driving more, cold shadow more again; sunlight charges a rover that stands still
  if (sp === 0 && !cold && !s.steer) s.battery = Math.min(l.battery, s.battery + SUN_CHARGE * DT);
  else s.battery -= (IDLE_USE + DRIVE_USE * sp + (cold ? COLD_USE : 0)) * DT;
  if (cold && sp === 0) s.battery -= COLD_USE * DT;
  s.f++;
  for (let i = 0; i < l.samples.length; i++) if (!s.got[i] && d2(s.x, s.z, l.samples[i].x, l.samples[i].z) < PICK_R * PICK_R) s.got[i] = true;
  for (const zn of l.zones) {
    if (zn.kind === 'rock' && d2(s.x, s.z, zn.x, zn.z) < (zn.r + ROVER_R) * (zn.r + ROVER_R)) {
      if (s.bumps < bumpsAllowed(l)) {
        // a soft bump: stop, back off along the line from the boulder's middle, lose a little battery
        s.bumps++; s.v = 0; s.battery -= l.battery * BUMP_COST;
        const dx = s.x - zn.x, dz = s.z - zn.z, d = Math.sqrt(dx * dx + dz * dz) || 1, out = zn.r + ROVER_R + 0.2;
        s.x = zn.x + (dx / d) * out; s.z = zn.z + (dz / d) * out;
        if (s.battery <= 0) { s.battery = 0; s.done = true; s.outcome = 'empty'; return; }
        continue;
      }
      s.done = true; s.outcome = 'bump'; return;
    }
    if (zn.kind === 'steep' && inZone(zn, s.x, s.z)) { s.done = true; s.outcome = 'tip'; return; }
    if (zn.kind === 'slope' && inZone(zn, s.x, s.z) && sp > (zn.sv ?? 1)) { s.done = true; s.outcome = 'tip'; return; }
  }
  if (s.got.every(Boolean) && d2(s.x, s.z, 0, 0) < HOME_R * HOME_R) { s.done = true; s.outcome = 'home'; return; }
  if (s.x > EDGE || s.x < -EDGE || s.z > EDGE || s.z < -EDGE) { s.done = true; s.outcome = 'away'; return; }
  if (s.battery <= 0 && sp === 0) { s.battery = 0; s.done = true; s.outcome = 'empty'; return; }
  if ((l.limit && s.f >= l.limit * FPS) || s.f >= MAX_FRAMES) { s.done = true; s.outcome = 'late'; }
}

export function replay(l: RoverLevel, inputs: { f: number; c: string }[]): RoverState {
  const s = initState(l);
  const by = new Map<number, string[]>();
  for (const i of inputs) { const a = by.get(i.f) ?? []; a.push(i.c); by.set(i.f, a); }
  while (!s.done) step(l, s, by.get(s.f) ?? []);
  return s;
}

export interface Result { won: boolean; stars: number; score: number; secs: number; batteryLeft: number; metres: number; samples: number; outcome: RoverState['outcome']; bumps: number }

export function goalMet(l: RoverLevel, s: RoverState): boolean {
  const g = l.goal;
  return g.kind === 'battery' ? (s.battery * 100) / l.battery >= g.n : g.kind === 'short' ? s.dist <= g.n : s.f / FPS <= l.par;
}

export function result(l: RoverLevel, s: RoverState): Result {
  const secs = Math.round(s.f / FPS), batteryLeft = Math.max(0, Math.round((s.battery * 100) / l.battery)), metres = Math.round(s.dist), samples = s.got.filter(Boolean).length;
  if (s.outcome !== 'home') return { won: false, stars: 0, score: 0, secs, batteryLeft, metres, samples, outcome: s.outcome, bumps: s.bumps };
  const score = Math.max(0, Math.min(3000, Math.round(800 + samples * 120 + batteryLeft * 8 + Math.max(0, l.par - secs) * 10) - s.bumps * BUMP_POINTS));
  const g = goalMet(l, s);
  const stars = 1 + (g ? 1 : 0) + (g && secs <= l.par && s.bumps === 0 ? 1 : 0);
  return { won: true, stars, score, secs, batteryLeft, metres, samples, outcome: s.outcome, bumps: s.bumps };
}

// ---------------------------------------------------------------- careful driver

const GRID = 1, HALF = 40, N = (HALF * 2) / GRID + 1;
const cellX = (i: number) => -HALF + i * GRID;
/** what the careful driver keeps clear of: boulders and steep craters, with room to spare */
function blocked(l: RoverLevel, x: number, z: number, pad: number): boolean {
  for (const zn of l.zones) {
    if (zn.kind === 'rock' && d2(x, z, zn.x, zn.z) < (zn.r + ROVER_R + pad) * (zn.r + ROVER_R + pad)) return true;
    if (zn.kind === 'steep' && d2(x, z, zn.x, zn.z) < (zn.r + pad + 0.6) * (zn.r + pad + 0.6)) return true;
  }
  return x > HALF - 2 || x < -HALF + 2 || z > HALF - 2 || z < -HALF + 2;
}
/** a step's cost: slopes, dust and shadow are slower or colder, so the driver goes round them when that is not much longer */
function cost(l: RoverLevel, x: number, z: number): number {
  let c = 1;
  for (const zn of l.zones) if (inZone(zn, x, z)) c += zn.kind === 'slope' ? 2 : zn.kind === 'dust' ? 1 : zn.kind === 'shadow' ? 1.5 : 0;
  return c;
}
function segClear(l: RoverLevel, ax: number, az: number, bx: number, bz: number): boolean {
  const len = Math.sqrt(d2(ax, az, bx, bz)), n = Math.max(1, Math.ceil(len / 0.25));
  for (let k = 0; k <= n; k++) { const t = k / n; if (blocked(l, ax + (bx - ax) * t, az + (bz - az) * t, 0.45)) return false; }
  // keep slow ground in the path if the grid went through it on purpose
  return true;
}
/** the shortest safe way between two points on a 1 m grid (A*), then straightened where nothing is in the way */
export function pathBetween(l: RoverLevel, ax: number, az: number, bx: number, bz: number): [number, number][] | null {
  const idx = (x: number, z: number) => Math.round((z + HALF) / GRID) * N + Math.round((x + HALF) / GRID);
  const start = idx(ax, az), goal = idx(bx, bz);
  const g = new Float64Array(N * N).fill(Infinity), from = new Int32Array(N * N).fill(-1), closed = new Uint8Array(N * N);
  const open: number[] = [start]; g[start] = 0;
  const gx = (k: number) => cellX(k % N), gz = (k: number) => cellX(Math.floor(k / N));
  const h = (k: number) => Math.sqrt(d2(gx(k), gz(k), bx, bz));
  const fsc = new Float64Array(N * N).fill(Infinity); fsc[start] = h(start);
  while (open.length) {
    let bi = 0; for (let i = 1; i < open.length; i++) if (fsc[open[i]] < fsc[open[bi]]) bi = i;
    const cur = open[bi]; open[bi] = open[open.length - 1]; open.pop();
    if (cur === goal) break;
    if (closed[cur]) continue; closed[cur] = 1;
    const ci = cur % N, cj = Math.floor(cur / N);
    for (let dj = -1; dj <= 1; dj++) for (let di = -1; di <= 1; di++) {
      if (!di && !dj) continue;
      const ni = ci + di, nj = cj + dj; if (ni < 0 || nj < 0 || ni >= N || nj >= N) continue;
      const nk = nj * N + ni; if (closed[nk]) continue;
      const x = cellX(ni), z = cellX(nj);
      if (nk !== goal && blocked(l, x, z, 0.5)) continue;
      const ng = g[cur] + (di && dj ? 1.4142 : 1) * cost(l, x, z);
      if (ng < g[nk]) { g[nk] = ng; from[nk] = cur; fsc[nk] = ng + h(nk); open.push(nk); }
    }
  }
  if (from[goal] < 0 && goal !== start) return null;
  const cells: [number, number][] = [];
  for (let k = goal; k !== -1 && k !== start; k = from[k]) cells.push([gx(k), gz(k)]);
  cells.reverse(); cells[cells.length - 1] = [bx, bz];
  // straighten: skip ahead while the straight line is clear and stays on the same kind of ground
  const out: [number, number][] = [];
  let px = ax, pz = az, i = 0;
  while (i < cells.length) {
    let j = i;
    while (j + 1 < cells.length && segClear(l, px, pz, cells[j + 1][0], cells[j + 1][1]) && cost(l, cells[j + 1][0], cells[j + 1][1]) === cost(l, cells[i][0], cells[i][1])) j++;
    out.push(cells[j]); [px, pz] = cells[j]; i = j + 1;
  }
  return out;
}

/** the order the careful driver picks samples up in: always the nearest one left */
function plan(l: RoverLevel): [number, number][] | null {
  const left = l.samples.map((p, i) => i);
  let x = l.start.x, z = l.start.z;
  const way: [number, number][] = [];
  while (left.length) {
    let bi = 0; for (let i = 1; i < left.length; i++) if (d2(x, z, l.samples[left[i]].x, l.samples[left[i]].z) < d2(x, z, l.samples[left[bi]].x, l.samples[left[bi]].z)) bi = i;
    const p = l.samples[left[bi]]; left.splice(bi, 1);
    const leg = pathBetween(l, x, z, p.x, p.z); if (!leg) return null;
    way.push(...leg); x = p.x; z = p.z;
  }
  const back = pathBetween(l, x, z, 0, 0); if (!back) return null;
  way.push(...back);
  return way;
}

/**
 * A careful driver: plans a safe way round boulders and steep craters,
 * turns on the spot to face each next point, drives at a gentle speed, and
 * slows to a safe crawl before any slope. The drive maker keeps a drive only
 * if this driver gets home with 3 stars, so every drive can be done.
 */
export function carefulInputs(l: RoverLevel): { inputs: { f: number; c: string }[]; state: RoverState } {
  const s = initState(l);
  const inputs: { f: number; c: string }[] = [];
  const way = plan(l);
  if (!way) { s.done = true; s.outcome = 'late'; return { inputs, state: s }; }
  let wi = 0, steer: Hold = 0, gas: Hold = 0;
  while (!s.done) {
    while (wi < way.length - 1 && d2(s.x, s.z, way[wi][0], way[wi][1]) < 0.6 * 0.6) wi++;
    const [tx, tz] = way[wi];
    const dx = tx - s.x, dz = tz - s.z, d = Math.sqrt(dx * dx + dz * dz) || 1e-9;
    const dot = (s.hx * dx + s.hz * dz) / d, cross = (s.hx * dz - s.hz * dx) / d;
    // safe speed: slower near a slope, in dust, and before a turn
    let want = Math.min(1.3, 0.35 + d * 0.5);
    for (const zn of l.zones) if (zn.kind === 'slope' && Math.sqrt(d2(s.x, s.z, zn.x, zn.z)) - zn.r < 2.5) want = Math.min(want, (zn.sv ?? 1) * 0.7);
    for (const zn of l.zones) if (zn.kind === 'dust' && inZone(zn, s.x, s.z)) want = Math.min(want, VDUST * 0.9);
    let ns: Hold, ng: Hold;
    if (dot < 0.92) { ns = cross > 0 ? -1 : 1; ng = s.v > 0.02 ? -1 : 0; if (s.v <= 0.02 && s.v >= -0.02 && gas === -1) ng = 0; }
    else {
      // keep turning until nearly straight, start again only when a little off: fewer, steadier moves
      const keepOn: boolean = steer === -1 ? cross > 0.012 : steer === 1 ? cross < -0.012 : false;
      ns = keepOn ? steer : cross > 0.05 ? -1 : cross < -0.05 ? 1 : 0;
      ng = s.v < want - 0.05 ? 1 : s.v > want + 0.1 ? -1 : 0;
    }
    if (ng === -1 && s.v <= 0.02) ng = 0;
    const codes: string[] = [];
    if (ns !== steer) { codes.push(ns === -1 ? 'l' : ns === 1 ? 'r' : 'x'); steer = ns; }
    if (ng !== gas) { codes.push(ng === 1 ? 'f' : ng === -1 ? 'b' : 'z'); gas = ng; }
    for (const c of codes) inputs.push({ f: s.f, c });
    step(l, s, codes);
  }
  return { inputs, state: s };
}

/** Sets a hand-made drive's battery, time to beat and goal numbers from the careful driver. */
export function fitted(l: RoverLevel, lowBattery = false): RoverLevel | null {
  const big = { ...l, battery: 1e6, limit: 0 };
  const { state } = carefulInputs(big);
  if (state.outcome !== 'home') return null;
  const used = 1e6 - state.battery, secs = state.f / FPS;
  const battery = Math.ceil(used * (lowBattery ? 1.25 : 1.6)) + 4;
  const par = Math.ceil(secs * 1.3) + 5;
  const limit = l.limit ? Math.ceil(secs * 1.35) + 8 : 0;
  const left = ((battery - used) * 100) / battery;
  const goal: Goal = l.goal.kind === 'battery' ? { kind: 'battery', n: Math.max(5, Math.floor((left * 0.7) / 5) * 5) } : l.goal.kind === 'short' ? { kind: 'short', n: Math.ceil(state.dist * 1.25 + 3) } : l.goal;
  return { ...l, battery, par, limit, goal };
}
