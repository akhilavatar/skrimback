// Copy of skrimfront src/lib/road/car.ts (how a car moves and what it touches), kept the same so the server can replay daily spots. Re-copy when the app changes it.
/**
 * The shared road engine — a car at walking pace, seen from above, for
 * parking (Gaadi Park Karo). The car is a box with a position, a heading
 * (a unit vector, so no sin or cos is ever needed) and a steering wheel in
 * whole steps from full left to full right. Each frame it moves along its
 * heading and turns by an amount set by the wheel and the distance moved,
 * using an exact rotation made of plain sums and division. Bumping into
 * anything is found by checking two boxes against each other. Every phone
 * and the server get exactly the same result.
 */
/** where the car is: the middle of its back axle (the point a car turns about), and which way it points */
export interface Pose { x: number; z: number; hx: number; hz: number }
/** a box on the ground: centre, half length along its heading, half width across it */
export interface Box { x: number; z: number; hx: number; hz: number; hl: number; hw: number }

/** the car: 3.9 m long, 1.7 m wide (a small family car) */
export const CAR_HL = 1.95, CAR_HW = 0.85;
/** the wheel's steps either side of straight, and the tightest turn (radius in metres) at full lock */
export const WHEEL_STEPS = 40;
export const MIN_RADIUS = 4.8;
export const KMAX = 1 / MIN_RADIUS;

/** Turns a heading by the angle a curve of curvature k turns over distance ds, exactly (the length stays 1). */
export function turn(hx: number, hz: number, k: number, ds: number): [number, number] {
  const t = (k * ds) / 2, d = 1 + t * t;
  const c = (1 - t * t) / d, s = (2 * t) / d;
  // a positive turn goes clockwise seen from above (towards +x from −z): right
  return [hx * c - hz * s, hx * s + hz * c];
}

/** Moves a pose by ds along its heading (− for backwards) with the wheel at `wheel` steps. */
export function move(p: Pose, wheel: number, ds: number): Pose {
  const k = (wheel / WHEEL_STEPS) * KMAX;
  const [hx, hz] = turn(p.hx, p.hz, k, ds);
  // move along the average of the old and new headings
  const mx = (p.hx + hx) / 2, mz = (p.hz + hz) / 2;
  return { x: p.x + mx * ds, z: p.z + mz * ds, hx, hz };
}

/** the middle of the car is this far ahead of its back axle */
export const AXLE = 1.25;
export const centreOf = (p: Pose): [number, number] => [p.x + p.hx * AXLE, p.z + p.hz * AXLE];
export const carBox = (p: Pose, grow = 0): Box => { const [x, z] = centreOf(p); return { x, z, hx: p.hx, hz: p.hz, hl: CAR_HL + grow, hw: CAR_HW + grow }; };
/** the back-axle pose of a car whose middle is at (x, z) */
export const fromCentre = (x: number, z: number, hx: number, hz: number): Pose => ({ x: x - hx * AXLE, z: z - hz * AXLE, hx, hz });

/** the four corners of a box */
export function corners(b: Box): [number, number][] {
  const rx = -b.hz, rz = b.hx;
  const out: [number, number][] = [];
  for (const [a, c] of [[1, 1], [1, -1], [-1, -1], [-1, 1]] as const) out.push([b.x + b.hx * b.hl * a + rx * b.hw * c, b.z + b.hz * b.hl * a + rz * b.hw * c]);
  return out;
}

/** Whether two boxes overlap (separating axis test on their four edge directions). */
export function hits(a: Box, b: Box): boolean {
  const ca = corners(a), cb = corners(b);
  for (const [ax, az] of [[a.hx, a.hz], [-a.hz, a.hx], [b.hx, b.hz], [-b.hz, b.hx]] as const) {
    let minA = Infinity, maxA = -Infinity, minB = Infinity, maxB = -Infinity;
    for (const [x, z] of ca) { const d = x * ax + z * az; if (d < minA) minA = d; if (d > maxA) maxA = d; }
    for (const [x, z] of cb) { const d = x * ax + z * az; if (d < minB) minB = d; if (d > maxB) maxB = d; }
    if (maxA < minB || maxB < minA) return false;
  }
  return true;
}

/** The shortest gap between two boxes (0 if they touch), checked corner to edge both ways. */
export function gap(a: Box, b: Box): number {
  if (hits(a, b)) return 0;
  const seg = (px: number, pz: number, x1: number, z1: number, x2: number, z2: number) => {
    const dx = x2 - x1, dz = z2 - z1, l2 = dx * dx + dz * dz;
    let u = l2 ? ((px - x1) * dx + (pz - z1) * dz) / l2 : 0;
    if (u < 0) u = 0; else if (u > 1) u = 1;
    const ex = x1 + u * dx - px, ez = z1 + u * dz - pz;
    return Math.sqrt(ex * ex + ez * ez);
  };
  let m = Infinity;
  for (const [p, q] of [[corners(a), corners(b)], [corners(b), corners(a)]]) {
    for (const [px, pz] of p) for (let i = 0; i < 4; i++) { const [x1, z1] = q[i], [x2, z2] = q[(i + 1) % 4]; const d = seg(px, pz, x1, z1, x2, z2); if (d < m) m = d; }
  }
  return m;
}
