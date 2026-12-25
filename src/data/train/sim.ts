// Copy of skrimfront src/lib/train (Local Train Rush rules), kept the same so the server can replay the daily rush. Re-copy when the app rules change.
/**
 * Local Train Rush — the rules of one station. Pure: no screen, no clock,
 * no random numbers while playing. The game steps it 60 times a second and
 * the server (round 3) replays the same steps from the recorded moves, so the
 * same station and the same moves always give the same result. Only plain
 * sums and square roots are used (no Math.sin and the like), because phones'
 * browsers can round those differently.
 *
 * The platform runs along x (metres). y > 0 is the platform, y < 0 is inside
 * the coach; the coach wall is at y = 0 with one door, |x| < DOOR_HW. People
 * are soft discs that push each other apart.
 *
 * Safety comes first: you win only when you are fully inside. Standing in the
 * doorway when the doors close never wins: the doors stop, you step back
 * onto the platform and wait for the next train. Nobody falls or gets hurt;
 * a squeeze that fails is a soft bounce.
 */
export const FPS = 60;
export const DT = 1 / FPS;
/** Half the door's width (m). */
export const DOOR_HW = 0.65;
export const PLATFORM_DEPTH = 4.5;
export const COACH_DEPTH = 2.6;
export const HALF_LEN = 7;
/** Seconds before the doors open (the train pulls in). */
export const ARRIVE = 1.5;
/** Seconds the doors take to close. */
export const CLOSING = 0.5;
export const YOU_R = 0.25;
export const SPEED = 1.6;
/** A squeeze makes you narrower and pushier for a moment. */
export const SQUEEZE_TIME = 0.5;
export const SQUEEZE_COOL = 1.2;

export type Kind = 'you' | 'boarder' | 'alighter' | 'inside' | 'elder' | 'parent' | 'load';
/** Priority passengers: letting them board first earns the kindness bonus. */
export const isPriority = (k: Kind) => k === 'elder' || k === 'parent' || k === 'load';

export interface Person { kind: Kind; x: number; y: number; r: number; mass: number; speed: number; /** for alighters: which way they walk off */ side: number; /** the second they start moving */ wait: number; /** a bag that can snag on the door post (round 2) */ bag?: boolean }

export type Goal =
  | { kind: 'in' }
  | { kind: 'timeLeft'; s: number }
  | { kind: 'kind' }
  /** reach a seat at the far side of the coach before the doors finish closing */
  | { kind: 'seat' }
  /** reach a window spot along the coach */
  | { kind: 'window' }
  /** carry a tiffin box in unbroken: no squeezing */
  | { kind: 'tiffin' };

/** Things on the platform: a pillar or a tea stall you go round, a puddle that slows everyone down, a goat that wanders up and down (the hill line). */
export interface Obstacle { kind: 'pillar' | 'tea' | 'puddle' | 'goat'; x: number; y: number; r: number }

export interface StationDef {
  /** the overall station number (1 … 10,000) */
  id: number;
  line: number;
  seed: number;
  /** seconds the doors stay open */
  door: number;
  people: Person[];
  you: { x: number; y: number };
  goal: Goal;
  kind: 'normal' | 'challenge' | 'boss' | 'finale';
  obstacles?: Obstacle[];
  /** your bag (round 4): a backpack or guitar can snag on the door post; a big pot makes you heavier but slower */
  youBag?: Bag;
  /** a steep platform (the hill line): everyone on the platform drifts downhill (m/s along x) */
  slope?: number;
}

/** A smooth wave between -1 and 1 that repeats every 1, made from plain sums (a stand-in for sine that every phone works out the same). */
export function wave(x: number): number {
  const u = x - Math.floor(x);
  const tri = u < 0.25 ? 4 * u : u < 0.75 ? 2 - 4 * u : 4 * u - 4;
  return tri * (1.5 - 0.5 * tri * tri);
}
/** Where a platform thing is now (a goat wanders; everything else stays put). */
export function thingAt(o: Obstacle, f: number): [number, number] { return o.kind === 'goat' ? [o.x + wave(f / 300 + o.y) * 1.2, o.y] : [o.x, o.y]; }

export type Bag = 'tiffin' | 'backpack' | 'guitar' | 'pot';
/** The moves (round 4): a shoulder dip forward, a quick side step, and the polite "excuse me" wave that makes people near you part a little. */
export type Move = 1 | 2 | 3;
export const MOVE_TIME: Record<Move, number> = { 1: 0.3, 2: 0.25, 3: 1 };
export const MOVE_COOL = 1.5;

export interface Body { kind: Kind; x: number; y: number; r: number; mass: number; speed: number; side: number; wait: number; inside: boolean; insideAt: number; lastPush: number; bag?: boolean; /** frame until which a snagged bag holds them */ snagUntil?: number; snagged?: boolean }

export type Phase = 'arrive' | 'open' | 'closing' | 'done';
export type Outcome = 'in' | 'door' | 'missed';

export interface TrainEvent { f: number; what: 'open' | 'closing' | 'in' | 'door' | 'missed' | 'push' | 'squeeze' | 'kind' | 'bump' | 'snag' | 'move'; who?: number }

export interface TrainState {
  f: number;
  phase: Phase;
  bodies: Body[];
  /** index 0 is you */
  moveX: number;
  moveY: number;
  squeezeUntil: number;
  squeezeReady: number;
  pushes: number;
  /** priority passengers who boarded before you */
  kindDone: number;
  /** how open the doors are: 1 open … 0 shut */
  doorOpen: number;
  done: boolean;
  outcome?: Outcome;
  inAt: number;
  /** you were in the doorway when the doors began to close */
  atDoor: boolean;
  /** squeezes used (a tiffin breaks if you squeeze) */
  squeezes: number;
  /** the move under way and until when, and when the next can start */
  move: Move | 0;
  moveUntil: number;
  moveReady: number;
  moveSide: number;
  moves: number;
  log: TrainEvent[];
}

/** Moves: m = move direction (0 = stand, 1 … 8 = the eight directions), s = squeeze. */
export type Input = { f: number; a: 'm'; d: number } | { f: number; a: 's' } | { f: number; a: 'k'; k: Move };
export const DIRS: [number, number][] = [[0, 0], [0, -1], [0.7071, -0.7071], [1, 0], [0.7071, 0.7071], [0, 1], [-0.7071, 0.7071], [-1, 0], [-0.7071, -0.7071]];
/** The direction code nearest to (dx, dy); dy < 0 is towards the train. */
export function dirOf(dx: number, dy: number, dead = 0.3): number {
  const n = Math.sqrt(dx * dx + dy * dy);
  if (n < dead) return 0;
  let best = 0, bd = -Infinity;
  for (let i = 1; i < DIRS.length; i++) { const d = (DIRS[i][0] * dx + DIRS[i][1] * dy) / n; if (d > bd) { bd = d; best = i; } }
  return best;
}

export const doorOpensAt = () => Math.round(ARRIVE * FPS);
export const doorClosesAt = (s: StationDef) => Math.round((ARRIVE + s.door) * FPS);
export const endAt = (s: StationDef) => doorClosesAt(s) + Math.round(CLOSING * FPS);

export function initState(s: StationDef): TrainState {
  const bag = s.youBag ?? 'tiffin';
  const you: Body = {
    kind: 'you', x: s.you.x, y: s.you.y, r: YOU_R, mass: bag === 'pot' ? 1.3 : 1, speed: bag === 'pot' ? SPEED * 0.85 : SPEED, side: 0, wait: 0, inside: false, insideAt: -1, lastPush: -99,
    ...(bag === 'backpack' || bag === 'guitar' ? { bag: true } : {}),
  };
  const bodies = [you, ...s.people.map((p): Body => ({ ...p, inside: p.y < 0, insideAt: -1, lastPush: -99 }))];
  return { f: 0, phase: 'arrive', bodies, moveX: 0, moveY: 0, squeezeUntil: -1, squeezeReady: 0, pushes: 0, kindDone: 0, doorOpen: 0, done: false, inAt: -1, atDoor: false, squeezes: 0, move: 0, moveUntil: -1, moveReady: 0, moveSide: 1, moves: 0, log: [] };
}

const emit = (st: TrainState, e: TrainEvent) => { st.log.push(e); };
/** How long until the doors close (s), for the timer on screen. */
export const timeLeft = (s: StationDef, st: TrainState) => Math.max(0, (doorClosesAt(s) - st.f) * DT);

/** Where each kind of person wants to go now (their target point), or null to stand. */
function target(s: StationDef, st: TrainState, b: Body, i: number): [number, number] | null {
  const t = st.f * DT;
  if (t < b.wait) return null;
  if (b.kind === 'alighter') {
    // get off first: line up with the door, step out, then walk away along the platform
    if (b.inside) return lineUp(b, -0.5) ?? [b.x * 0.3, 1.2];
    if (b.y < 0.4) return [b.x * 0.3, 1.2];
    return [b.side * 5, 2.6 + (i % 3) * 0.5];
  }
  if (b.kind === 'inside') return [b.x, -1.6 - (i % 3) * 0.3];
  // boarders wait beside the door until most people have got off, then go in
  const alightLeft = st.bodies.some((o) => o.kind === 'alighter' && o.y < 0.3);
  if (b.inside) return [((i % 7) - 3) * 0.6, -1.4 - (i % 4) * 0.25];
  if (st.phase === 'arrive' || alightLeft) return [b.x < 0 ? Math.min(b.x, -0.9) : Math.max(b.x, 0.9), Math.max(0.5, b.y)];
  return lineUp(b, 0.5) ?? [0, -1.2];
}

/** Someone near the wall but not in line with the door walks along it to the door first. */
function lineUp(b: Body, sideY: number): [number, number] | null {
  const room = DOOR_HW - b.r - 0.08;
  if (Math.abs(b.x) <= room || Math.abs(b.y) > 1.2) return null;
  return [Math.sign(b.x) * Math.max(0, room - 0.1), sideY];
}

/** One step (1/60 s). The inputs given are the ones for this frame. */
export function step(s: StationDef, st: TrainState, inputs: Input[] = []): TrainState {
  if (st.done) return st;
  const you = st.bodies[0];
  for (const inp of inputs) {
    if (inp.a === 'm') { const d = DIRS[inp.d] ?? DIRS[0]; st.moveX = d[0]; st.moveY = d[1]; }
    else if (inp.a === 'k' && st.f >= st.moveReady && (inp.k === 1 || inp.k === 2 || inp.k === 3)) {
      st.move = inp.k; st.moveUntil = st.f + Math.round(MOVE_TIME[inp.k] * FPS); st.moveReady = st.f + Math.round(MOVE_COOL * FPS);
      st.moveSide = st.moveX < 0 ? -1 : 1; st.moves++;
      emit(st, { f: st.f, what: 'move', who: inp.k });
    }
    else if (inp.a === 's' && st.f >= st.squeezeReady) {
      st.squeezeUntil = st.f + Math.round(SQUEEZE_TIME * FPS);
      st.squeezeReady = st.f + Math.round(SQUEEZE_COOL * FPS);
      st.squeezes++;
      emit(st, { f: st.f, what: 'squeeze' });
    }
  }
  // the doors
  if (st.phase === 'arrive' && st.f >= doorOpensAt()) { st.phase = 'open'; emit(st, { f: st.f, what: 'open' }); }
  if (st.phase === 'open' && st.f >= doorClosesAt(s)) {
    st.phase = 'closing';
    st.atDoor = !you.inside && Math.abs(you.x) < DOOR_HW + you.r && you.y < 0.6;
    emit(st, { f: st.f, what: 'closing' });
  }
  st.doorOpen = st.phase === 'arrive' ? 0
    : st.phase === 'open' ? Math.min(1, (st.f - doorOpensAt()) / 20)
    : Math.max(0, 1 - (st.f - doorClosesAt(s)) / (CLOSING * FPS));
  const squeezing = st.f < st.squeezeUntil;
  const moving = st.f < st.moveUntil ? st.move : 0;
  you.r = squeezing ? 0.18 : moving === 1 ? 0.2 : YOU_R;

  // everyone moves towards where they want to be
  st.bodies.forEach((b, i) => {
    let vx = 0, vy = 0;
    // a bag caught on the door post holds its owner for a moment
    if (b.snagUntil !== undefined && st.f < b.snagUntil) return;
    if (b.bag && !b.snagged && b.y < 0.25 && b.y > -0.25 && Math.abs(b.x) > DOOR_HW - b.r - 0.25 && Math.abs(b.x) < DOOR_HW + 0.2 && st.doorOpen > 0.5) {
      b.snagged = true; b.snagUntil = st.f + 24;
      emit(st, { f: st.f, what: 'snag', who: i });
      return;
    }
    if (i === 0) {
      vx = st.moveX * b.speed; vy = st.moveY * b.speed;
      // a shoulder dip drives you forward towards the train; a side step slips you sideways
      if (moving === 1) { vx = vx * 0.5; vy = -b.speed * 1.9; }
      else if (moving === 2) { vx = st.moveSide * b.speed * 1.6; vy *= 0.3; }
    } else {
      const tg = target(s, st, b, i);
      if (tg) {
        const dx = tg[0] - b.x, dy = tg[1] - b.y, d = Math.sqrt(dx * dx + dy * dy);
        if (d > 0.05) { const sp = Math.min(b.speed, d * 3); vx = (dx / d) * sp; vy = (dy / d) * sp; }
      }
    }
    // "excuse me": people near you step a little out of your way
    if (i > 0 && moving === 3) {
      const dx = b.x - you.x, dy = b.y - you.y, d2 = dx * dx + dy * dy;
      if (d2 < 1.44 && d2 > 0.0001) { const d = Math.sqrt(d2); vx += (dx / d) * 0.6; vy += (dy / d) * 0.3; }
    }
    // a puddle slows everyone who walks through it
    if (s.obstacles) for (const o of s.obstacles) if (o.kind === 'puddle') { const dx = b.x - o.x, dy = b.y - o.y; if (dx * dx + dy * dy < o.r * o.r) { vx *= 0.55; vy *= 0.55; } }
    // on a steep platform everyone drifts downhill a little
    if (s.slope && !b.inside) vx += s.slope;
    b.x += vx * DT; b.y += vy * DT;
  });

  // soft pushing: people who overlap are pushed apart, lighter ones more
  const n = st.bodies.length;
  for (let pass = 0; pass < 2; pass++) {
    for (let i = 0; i < n; i++) {
      const a = st.bodies[i];
      for (let j = i + 1; j < n; j++) {
        const c = st.bodies[j];
        const dx = c.x - a.x, dy = c.y - a.y, rr = a.r + c.r;
        if (dx * dx + dy * dy >= rr * rr) continue;
        const d = Math.sqrt(dx * dx + dy * dy) || 0.0001;
        const over = rr - d;
        // squeezing makes you push harder and slip through
        const wa = i === 0 && squeezing ? 0.6 : 1, wc = 1;
        const ma = a.mass * (i === 0 && squeezing ? 2 : 1), mc = c.mass;
        const ka = (mc / (ma + mc)) * wa * 0.5, kc = (ma / (ma + mc)) * wc * 0.5;
        const nx = dx / d, ny = dy / d;
        a.x -= nx * over * ka; a.y -= ny * over * ka;
        c.x += nx * over * kc; c.y += ny * over * kc;
        // a hard push: you moving into someone with a big overlap
        if (i === 0 && pass === 0 && over > 0.12 && (st.moveX || st.moveY) && st.f - c.lastPush > 30) {
          c.lastPush = st.f;
          st.pushes += isPriority(c.kind) ? 2 : 1;
          emit(st, { f: st.f, what: 'push', who: j });
        }
      }
    }
    // walls: the coach side (with the door gap and its two posts), the platform back and the coach's far side
    for (const b of st.bodies) {
      const gap = st.doorOpen > 0.5 ? DOOR_HW * st.doorOpen : 0;
      if (Math.abs(b.x) > gap - b.r * 0.6 || gap === 0) {
        // not lined up with the open door: stay on your side of the wall
        if (b.inside && b.y > -b.r) b.y = -b.r;
        if (!b.inside && b.y < b.r) b.y = b.r;
      }
      for (const px of [-gap, gap]) {
        if (!gap) break;
        const dx = b.x - px, dy = b.y, rr = b.r + 0.05;
        if (dx * dx + dy * dy < rr * rr) { const d = Math.sqrt(dx * dx + dy * dy) || 0.0001; b.x = px + (dx / d) * rr; b.y = (dy / d) * rr; }
      }
      // pillars and tea stalls: go round them
      if (s.obstacles) for (const o of s.obstacles) {
        if (o.kind === 'puddle') continue;
        const [ox, oy] = thingAt(o, st.f);
        const dx = b.x - ox, dy = b.y - oy, rr = b.r + o.r;
        if (dx * dx + dy * dy < rr * rr) { const d = Math.sqrt(dx * dx + dy * dy) || 0.0001; b.x = ox + (dx / d) * rr; b.y = oy + (dy / d) * rr; }
      }
      if (b.y > PLATFORM_DEPTH) b.y = PLATFORM_DEPTH;
      if (b.y < -COACH_DEPTH + b.r) b.y = -COACH_DEPTH + b.r;
      if (b.x > HALF_LEN) b.x = HALF_LEN;
      if (b.x < -HALF_LEN) b.x = -HALF_LEN;
    }
  }
  // who is inside now (fully past the door line) and who has stepped back out
  st.bodies.forEach((b, i) => {
    if (!b.inside && b.y < -b.r) {
      b.inside = true; b.insideAt = st.f;
      if (i === 0) { st.inAt = st.f; emit(st, { f: st.f, what: 'in' }); }
      else if (isPriority(b.kind) && st.inAt < 0) { st.kindDone++; emit(st, { f: st.f, what: 'kind', who: i }); }
    } else if (b.inside && b.y > b.r && b.kind === 'alighter') b.inside = false;
    else if (b.inside && i === 0 && b.y > b.r) { b.inside = false; st.inAt = -1; }
  });

  if (st.f >= endAt(s)) {
    st.phase = 'done'; st.done = true;
    if (you.inside && you.y < -you.r) st.outcome = 'in';
    else if (st.atDoor || (Math.abs(you.x) < DOOR_HW + you.r && you.y < 0.6)) {
      // at the door when it shuts: the doors stop, you step back and wait for the next train
      st.outcome = 'door'; you.y = 0.7; you.inside = false;
    } else st.outcome = 'missed';
    emit(st, { f: st.f, what: st.outcome });
  }
  st.f++;
  return st;
}

/** You got in with the doors nearly shut (under 1.2 s to spare): a slow, happy moment. */
export const justMadeIt = (s: StationDef, st: TrainState) => st.outcome === 'in' && (doorClosesAt(s) - st.inAt) * DT < 1.2;

export interface Result { won: boolean; outcome: Outcome; stars: 0 | 1 | 2 | 3; score: number; secondsLeft: number; pushes: number; kind: number; priority: number }

export const priorities = (s: StationDef) => s.people.filter((p) => isPriority(p.kind)).length;

/**
 * Stars: 1 for getting fully inside, +1 for no hard pushes, +1 for the
 * station's goal (letting every priority passenger board first, or getting
 * in with time to spare).
 */
export function goalMet(s: StationDef, st: TrainState): boolean {
  const g = s.goal;
  if (st.outcome !== 'in') return false;
  if (g.kind === 'in') return true;
  if (g.kind === 'kind') return st.kindDone >= priorities(s);
  if (g.kind === 'seat') return st.bodies[0].y <= SEAT_Y;
  if (g.kind === 'window') return Math.abs(st.bodies[0].x) >= WINDOW_X && st.bodies[0].y < -0.5;
  if (g.kind === 'tiffin') return st.squeezes === 0;
  return (doorClosesAt(s) - st.inAt) * DT >= g.s;
}
/** The seats are along the far side of the coach; the window spots are away from the door. */
export const SEAT_Y = -COACH_DEPTH + 0.55;
export const WINDOW_X = 1.6;

export function result(s: StationDef, st: TrainState): Result {
  const won = st.done && st.outcome === 'in';
  const left = won ? Math.max(0, (doorClosesAt(s) - st.inAt) * DT) : 0;
  const stars = (won ? 1 + (st.pushes === 0 ? 1 : 0) + (goalMet(s, st) ? 1 : 0) : 0) as 0 | 1 | 2 | 3;
  const score = won ? Math.max(100, Math.min(3_000, Math.round(1_000 + left * 120 + st.kindDone * 300 - st.pushes * 120 + (goalMet(s, st) ? 400 : 0)))) : 0;
  return { won, outcome: st.outcome ?? 'missed', stars, score, secondsLeft: Math.round(left * 10) / 10, pushes: st.pushes, kind: st.kindDone, priority: priorities(s) };
}

/** Plays a whole station from recorded moves (the server does the same in round 3). */
export function replay(s: StationDef, inputs: Input[]): TrainState {
  const st = initState(s);
  const by = new Map<number, Input[]>();
  for (const i of inputs) { const a = by.get(i.f) ?? []; a.push(i); by.set(i.f, a); }
  while (!st.done) step(s, st, by.get(st.f) ?? []);
  return st;
}

/**
 * A careful commuter, for tests and the checker, using only walking and the
 * squeeze: waits beside the door while people get off, lets priority
 * passengers go first when there's time, then heads for the middle of the
 * door and squeezes when it's tight.
 */
export function carefulInputs(s: StationDef, kindFirst = true): { inputs: Input[]; state: TrainState } {
  const g = s.goal;
  const st = initState(s);
  const inputs: Input[] = [];
  let lastD = -1;
  while (!st.done) {
    const now: Input[] = [];
    const you = st.bodies[0];
    const alightLeft = st.bodies.some((o) => o.kind === 'alighter' && o.y < 0.3);
    const waitingPriority = kindFirst && st.bodies.some((o) => isPriority(o.kind) && !o.inside);
    const left = timeLeft(s, st);
    let tx = 0, ty = -1.3;
    // once inside, head for the goal's spot: a seat at the far side, or a window away from the door
    if (you.inside && g.kind === 'seat') { tx = you.x < 0 ? -0.4 : 0.4; ty = SEAT_Y - 0.2; }
    if (you.inside && g.kind === 'window') { tx = you.x < 0 ? -WINDOW_X - 0.4 : WINDOW_X + 0.4; ty = -1.0; }
    if (st.phase === 'arrive' || (alightLeft && left > 3)) { tx = you.x < 0 ? -1.0 : 1.0; ty = 0.6; }
    // step well back and out of their way while priority passengers board
    else if (waitingPriority && left > 3.2) { tx = you.x < 0 ? -1.9 : 1.9; ty = 1.3; }
    else if (!you.inside && Math.abs(you.x) > 0.25) ty = 0.35;
    // once the doors close outside, stand; inside you can still walk to a seat
    const d = (st.phase === 'closing' && !you.inside) ? 0 : dirOf(tx - you.x, ty - you.y, 0.03);
    if (d !== lastD) { now.push({ f: st.f, a: 'm', d }); lastD = d; }
    const tight = st.bodies.some((o, j) => { if (!j) return false; const dx = o.x - you.x, dy = o.y - you.y, rr = o.r + you.r + 0.05; return dx * dx + dy * dy < rr * rr; });
    if (g.kind !== 'tiffin' && tight && st.f >= st.squeezeReady && you.y < 1.2 && !you.inside && left < 6) now.push({ f: st.f, a: 's' });
    inputs.push(...now);
    step(s, st, now);
  }
  return { inputs, state: st };
}
