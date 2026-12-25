// Copy of skrimfront src/lib/road (the shared road engine), kept the same so the server can replay daily rides and shifts. Re-copy when the app changes it.
/**
 * The shared road engine (Ghat Road Rider first; Auto Wala and Gaadi Park
 * Karo reuse it): a road is a list of pieces, each with a length, a bend
 * (curvature: 1 / radius in metres, + bends right, − bends left), a slope
 * (+ downhill pushes you on, − uphill holds you back, in metres per second
 * each second) and whether it is a blind bend (a hill or wall on the inside
 * hides what is coming).
 *
 * Position on the road is `s` (metres from the start) and `d` (metres from
 * the centre line: − is the left lane, + the right lane, as India drives on
 * the left). Plain sums only, so every phone and the server agree.
 */
export interface Seg { len: number; k: number; g: number; blind?: boolean }

/** half the road's width: two lanes of 3.5 metres */
export const HW = 3.5;
/** the edge of the shoulder: past this the rider stops at the guard stones */
export const EDGE = HW + 0.6;
export const LEFT_LANE = -HW / 2;

export interface Track { segs: Seg[]; starts: number[]; length: number }

export function makeTrack(segs: Seg[]): Track {
  const starts: number[] = [];
  let at = 0;
  for (const sg of segs) { starts.push(at); at += sg.len; }
  return { segs, starts, length: at };
}

/** the piece of road at s (the last one past the end) */
export function segIndex(t: Track, s: number): number {
  let lo = 0, hi = t.segs.length - 1;
  while (lo < hi) {
    const mid = (lo + hi + 1) >> 1;
    if (t.starts[mid] <= s) lo = mid; else hi = mid - 1;
  }
  return lo;
}
export const segAt = (t: Track, s: number): Seg => t.segs[segIndex(t, s)];

/** the fastest speed a bend can be taken at with this much grip (metres per second) */
export function bendSpeed(k: number, grip: number): number { const a = k < 0 ? -k : k; return a < 1e-6 ? 1e9 : Math.sqrt(grip / a); }

/** The fastest speed from which you can still slow to `to` within `dist` metres, braking at `b`. */
export function safeSpeed(dist: number, to: number, b: number): number { return dist <= 0 ? to : Math.sqrt(to * to + 2 * b * dist); }

// ------------------------------------------------------------------ for drawing only

export interface PathPoint { x: number; y: number; z: number; h: number }
/**
 * Points along the road every `step` metres, for drawing (sin and cos are
 * fine here: nothing that decides a result uses them). Forward is −z at the
 * start; a right bend turns towards +x.
 */
export function pathPoints(t: Track, step = 2, extra = 200): PathPoint[] {
  const out: PathPoint[] = [];
  let x = 0, y = 0, z = 0, h = 0;
  const n = Math.ceil((t.length + extra) / step);
  for (let i = 0; i <= n; i++) {
    out.push({ x, y, z, h });
    const s = i * step, sg = s < t.length ? segAt(t, s) : { k: 0, g: 0 };
    x += Math.sin(h) * step; z -= Math.cos(h) * step;
    y -= (sg.g / 9.8) * step;
    h += sg.k * step;
  }
  return out;
}

/** Where (s, d) is in the world: [x, y, z, heading]. */
export function placeAt(pts: PathPoint[], step: number, s: number, d: number): [number, number, number, number] {
  const f = s / step;
  let i = Math.floor(f);
  if (i < 0) i = 0;
  if (i >= pts.length - 1) i = pts.length - 2;
  const a = pts[i], b = pts[i + 1], u = Math.min(1, Math.max(0, f - i));
  const h = a.h + (b.h - a.h) * u;
  const x = a.x + (b.x - a.x) * u + Math.cos(h) * d, z = a.z + (b.z - a.z) * u + Math.sin(h) * d;
  return [x, a.y + (b.y - a.y) * u, z, h];
}
