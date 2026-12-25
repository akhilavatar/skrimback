// Copy of skrimfront src/lib/rail (Skrim Rail shared rules), kept the same in both repos. Re-copy when one changes.
/**
 * Skrim Rail — map maths on a train's route line.
 *
 * A route is a list of [lon, lat] points (GeoJSON order). `cumKm` holds the
 * distance along the line to each point, so "where is km 312" and "how far
 * along is this GPS fix" are quick. Distances use the haversine formula on a
 * 6,371 km sphere, which is well within a metre per km for this use.
 */

export type LonLat = [number, number];
const R_KM = 6371.0088;
const toRad = (d: number) => (d * Math.PI) / 180;

export function haversineKm(a: LonLat, b: LonLat): number {
  const dLat = toRad(b[1] - a[1]);
  const dLon = toRad(b[0] - a[0]);
  const s = Math.sin(dLat / 2) ** 2 + Math.cos(toRad(a[1])) * Math.cos(toRad(b[1])) * Math.sin(dLon / 2) ** 2;
  return 2 * R_KM * Math.asin(Math.min(1, Math.sqrt(s)));
}

export function cumulativeKm(line: LonLat[]): number[] {
  const out = [0];
  for (let i = 1; i < line.length; i++) out.push(out[i - 1] + haversineKm(line[i - 1], line[i]));
  return out;
}

/** Local flat projection around a latitude: km east and north per degree. */
function scale(lat: number): { kx: number; ky: number } {
  return { kx: 111.32 * Math.cos(toRad(lat)), ky: 110.574 };
}

export interface Projection {
  /** Km along the line from its first point. */
  km: number;
  /** Distance from the fix to the line, in metres. */
  offM: number;
  /** The nearest point on the line. */
  at: LonLat;
  /** Index of the segment (points i and i+1) it landed on. */
  seg: number;
}

/**
 * The nearest point on the line to `p`. With `nearKm` only segments within
 * `windowKm` of that km are tried (a train can't jump), which also keeps a
 * line that doubles back on itself from snapping to the wrong side.
 */
export function projectOnLine(line: LonLat[], cumKm: number[], p: LonLat, nearKm?: number, windowKm = 30): Projection | null {
  if (line.length === 0) return null;
  if (line.length === 1) return { km: 0, offM: haversineKm(line[0], p) * 1000, at: line[0], seg: 0 };
  const { kx, ky } = scale(p[1]);
  let best: Projection | null = null;
  let bestD = Infinity;
  for (let i = 0; i < line.length - 1; i++) {
    if (nearKm !== undefined && (cumKm[i + 1] < nearKm - windowKm || cumKm[i] > nearKm + windowKm)) continue;
    const a = line[i];
    const b = line[i + 1];
    const ax = (a[0] - p[0]) * kx, ay = (a[1] - p[1]) * ky;
    const bx = (b[0] - p[0]) * kx, by = (b[1] - p[1]) * ky;
    const dx = bx - ax, dy = by - ay;
    const len2 = dx * dx + dy * dy;
    let t = len2 > 0 ? -(ax * dx + ay * dy) / len2 : 0;
    t = Math.max(0, Math.min(1, t));
    const x = ax + t * dx, y = ay + t * dy;
    const d = x * x + y * y;
    if (d < bestD) {
      bestD = d;
      const at: LonLat = [a[0] + (b[0] - a[0]) * t, a[1] + (b[1] - a[1]) * t];
      best = { km: cumKm[i] + (cumKm[i + 1] - cumKm[i]) * t, offM: Math.sqrt(d) * 1000, at, seg: i };
    }
  }
  return best;
}

/** The point `km` along the line (clamped to its ends). */
export function pointAtKm(line: LonLat[], cumKm: number[], km: number): LonLat {
  if (line.length === 0) return [0, 0];
  if (km <= 0) return line[0];
  const total = cumKm[cumKm.length - 1];
  if (km >= total) return line[line.length - 1];
  let lo = 0, hi = cumKm.length - 1;
  while (hi - lo > 1) {
    const mid = (lo + hi) >> 1;
    if (cumKm[mid] <= km) lo = mid; else hi = mid;
  }
  const seg = cumKm[hi] - cumKm[lo];
  const t = seg > 0 ? (km - cumKm[lo]) / seg : 0;
  return [line[lo][0] + (line[hi][0] - line[lo][0]) * t, line[lo][1] + (line[hi][1] - line[lo][1]) * t];
}

/** Douglas–Peucker simplification, tolerance in metres. Keeps the first and last points. */
export function simplifyLine(line: LonLat[], toleranceM: number): LonLat[] {
  if (line.length <= 2) return line.slice();
  const keep = new Uint8Array(line.length);
  keep[0] = 1;
  keep[line.length - 1] = 1;
  const stack: Array<[number, number]> = [[0, line.length - 1]];
  while (stack.length) {
    const [s, e] = stack.pop()!;
    const { kx, ky } = scale(line[s][1]);
    const ax = line[s][0] * kx, ay = line[s][1] * ky;
    const bx = line[e][0] * kx, by = line[e][1] * ky;
    const dx = bx - ax, dy = by - ay;
    const len2 = dx * dx + dy * dy;
    let maxD = -1, idx = -1;
    for (let i = s + 1; i < e; i++) {
      const px = line[i][0] * kx, py = line[i][1] * ky;
      let t = len2 > 0 ? ((px - ax) * dx + (py - ay) * dy) / len2 : 0;
      t = Math.max(0, Math.min(1, t));
      const qx = ax + t * dx - px, qy = ay + t * dy - py;
      const d = qx * qx + qy * qy;
      if (d > maxD) { maxD = d; idx = i; }
    }
    if (idx > 0 && Math.sqrt(maxD) * 1000 > toleranceM) {
      keep[idx] = 1;
      stack.push([s, idx], [idx, e]);
    }
  }
  return line.filter((_, i) => keep[i] === 1);
}

/** Compass bearing from a to b, degrees 0–360. */
export function bearingDeg(a: LonLat, b: LonLat): number {
  const y = Math.sin(toRad(b[0] - a[0])) * Math.cos(toRad(b[1]));
  const x = Math.cos(toRad(a[1])) * Math.sin(toRad(b[1])) - Math.sin(toRad(a[1])) * Math.cos(toRad(b[1])) * Math.cos(toRad(b[0] - a[0]));
  return ((Math.atan2(y, x) * 180) / Math.PI + 360) % 360;
}
