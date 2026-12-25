// -----------------------------------------------------------------------------
// src/services/rail/routeBuild.ts — Skrim Rail round 2: a route line per train.
//
// Takes OpenStreetMap railway lines (GeoJSON LineStrings) and chains a train's
// stops along the real tracks: each station snaps to the nearest track point
// within 2 km, then the shortest track path (A* search) joins each pair of
// stops. Where tracks are missing or a station has no snap, that part is a
// straight line, and the route says so ("mixed" or "straight").
// Pure: no database. Used by tools/rail-import/routes.ts.
// -----------------------------------------------------------------------------
import { cumulativeKm, haversineKm, projectOnLine, simplifyLine, type LonLat } from "../../data/rail/geo.js";

export type RouteKind = "tracks" | "mixed" | "straight";

export interface BuiltRoute {
  points: LonLat[];
  /** Km along `points` for each stop (in stop order); null where the stop has no map place. */
  stopKm: Array<number | null>;
  lengthKm: number;
  kind: RouteKind;
}

const CELL_DEG = 0.02; // about 2 km
const key = (p: LonLat) => `${p[0].toFixed(5)},${p[1].toFixed(5)}`;
const cellKey = (lon: number, lat: number) => `${Math.floor(lon / CELL_DEG)}:${Math.floor(lat / CELL_DEG)}`;

export class TrackGraph {
  readonly coords: LonLat[] = [];
  private readonly adj: Array<Array<[number, number]>> = [];
  private readonly index = new Map<string, number>();
  private readonly cells = new Map<string, number[]>();

  /** Adds every LineString (and each part of a MultiLineString) of a GeoJSON FeatureCollection. */
  static fromGeoJson(fc: unknown): TrackGraph {
    const g = new TrackGraph();
    const feats = ((fc as { features?: Array<{ geometry?: { type?: string; coordinates?: unknown } }> })?.features ?? []);
    for (const f of feats) {
      const geom = f.geometry;
      if (!geom) continue;
      if (geom.type === "LineString") g.addLine(geom.coordinates as LonLat[]);
      else if (geom.type === "MultiLineString") for (const part of geom.coordinates as LonLat[][]) g.addLine(part);
    }
    return g;
  }

  private node(p: LonLat): number {
    const k = key(p);
    let i = this.index.get(k);
    if (i === undefined) {
      i = this.coords.length;
      this.coords.push([p[0], p[1]]);
      this.adj.push([]);
      this.index.set(k, i);
      const ck = cellKey(p[0], p[1]);
      const list = this.cells.get(ck);
      if (list) list.push(i); else this.cells.set(ck, [i]);
    }
    return i;
  }

  addLine(line: LonLat[]): void {
    if (!Array.isArray(line) || line.length < 2) return;
    let prev = this.node(line[0]);
    for (let j = 1; j < line.length; j++) {
      const cur = this.node(line[j]);
      if (cur !== prev) {
        const d = haversineKm(this.coords[prev], this.coords[cur]);
        this.adj[prev].push([cur, d]);
        this.adj[cur].push([prev, d]);
      }
      prev = cur;
    }
  }

  get size(): number {
    return this.coords.length;
  }

  /** The nearest track point within maxKm, or null. */
  nearest(p: LonLat, maxKm = 2): number | null {
    const cx = Math.floor(p[0] / CELL_DEG);
    const cy = Math.floor(p[1] / CELL_DEG);
    let best: number | null = null;
    let bestD = maxKm;
    for (let dx = -1; dx <= 1; dx++) {
      for (let dy = -1; dy <= 1; dy++) {
        for (const i of this.cells.get(`${cx + dx}:${cy + dy}`) ?? []) {
          const d = haversineKm(p, this.coords[i]);
          if (d < bestD) { bestD = d; best = i; }
        }
      }
    }
    return best;
  }

  /** Shortest track path (node indices) from a to b, giving up past limitKm. */
  path(a: number, b: number, limitKm: number): number[] | null {
    if (a === b) return [a];
    const target = this.coords[b];
    const g = new Map<number, number>([[a, 0]]);
    const from = new Map<number, number>();
    const heap = new MinHeap();
    heap.push(haversineKm(this.coords[a], target), a);
    const done = new Set<number>();
    let expanded = 0;
    while (heap.size) {
      const cur = heap.pop()!;
      if (done.has(cur)) continue;
      if (cur === b) {
        const out = [b];
        let x = b;
        while (from.has(x)) { x = from.get(x)!; out.push(x); }
        return out.reverse();
      }
      done.add(cur);
      if (++expanded > 400_000) return null;
      const gc = g.get(cur)!;
      for (const [n, w] of this.adj[cur]) {
        const ng = gc + w;
        if (ng > limitKm) continue;
        if (ng < (g.get(n) ?? Infinity)) {
          g.set(n, ng);
          from.set(n, cur);
          heap.push(ng + haversineKm(this.coords[n], target), n);
        }
      }
    }
    return null;
  }
}

class MinHeap {
  private readonly k: number[] = [];
  private readonly v: number[] = [];
  get size(): number {
    return this.k.length;
  }
  push(key: number, val: number): void {
    this.k.push(key);
    this.v.push(val);
    let i = this.k.length - 1;
    while (i > 0) {
      const p = (i - 1) >> 1;
      if (this.k[p] <= this.k[i]) break;
      [this.k[p], this.k[i]] = [this.k[i], this.k[p]];
      [this.v[p], this.v[i]] = [this.v[i], this.v[p]];
      i = p;
    }
  }
  pop(): number | undefined {
    if (!this.k.length) return undefined;
    const top = this.v[0];
    const lk = this.k.pop()!;
    const lv = this.v.pop()!;
    if (this.k.length) {
      this.k[0] = lk;
      this.v[0] = lv;
      let i = 0;
      for (;;) {
        const l = 2 * i + 1, r = l + 1;
        let m = i;
        if (l < this.k.length && this.k[l] < this.k[m]) m = l;
        if (r < this.k.length && this.k[r] < this.k[m]) m = r;
        if (m === i) break;
        [this.k[m], this.k[i]] = [this.k[i], this.k[m]];
        [this.v[m], this.v[i]] = [this.v[i], this.v[m]];
        i = m;
      }
    }
    return top;
  }
}

export interface RouteStopInput {
  code: string;
  place: LonLat | null;
  /** Timetable km, used to place a stop that has no map place. */
  km: number | null;
}

/**
 * Builds one train's route. Stops without a place are skipped on the line and
 * get a km by sharing out the gap between their neighbours (by timetable km).
 */
export function buildRoute(graph: TrackGraph, stops: RouteStopInput[], opts: { snapKm?: number; simplifyM?: number } = {}): BuiltRoute | null {
  const snapKm = opts.snapKm ?? 2;
  const placed = stops.map((s, i) => ({ i, s })).filter((x) => x.s.place !== null);
  if (placed.length < 2) return null;

  const points: LonLat[] = [];
  const rawStopKm = new Map<number, number>();
  let tracked = 0;
  let straight = 0;
  const push = (p: LonLat) => {
    const last = points[points.length - 1];
    if (!last || last[0] !== p[0] || last[1] !== p[1]) points.push(p);
  };
  let runKm = 0;
  for (let j = 0; j < placed.length; j++) {
    const cur = placed[j];
    if (j === 0) {
      push(cur.s.place!);
      rawStopKm.set(cur.i, 0);
      continue;
    }
    const prev = placed[j - 1];
    const a = graph.nearest(prev.s.place!, snapKm);
    const b = graph.nearest(cur.s.place!, snapKm);
    const direct = haversineKm(prev.s.place!, cur.s.place!);
    const path = a !== null && b !== null ? graph.path(a, b, direct * 3 + 30) : null;
    const before = points.length;
    if (path && path.length > 1) {
      for (const n of path) push(graph.coords[n]);
      tracked++;
    } else {
      straight++;
    }
    push(cur.s.place!);
    // distance added this step
    for (let k = Math.max(1, before); k < points.length; k++) runKm += haversineKm(points[k - 1], points[k]);
    rawStopKm.set(cur.i, runKm);
  }

  const simple = simplifyLine(points, opts.simplifyM ?? 15);
  const cum = cumulativeKm(simple);
  const lengthKm = cum[cum.length - 1];
  const stopKm: Array<number | null> = stops.map(() => null);
  for (const { i, s } of placed) {
    const hint = rawStopKm.get(i) ?? 0;
    const pr = projectOnLine(simple, cum, s.place!, hint, 40);
    stopKm[i] = pr ? pr.km : hint;
  }
  // keep stop km in order (a projection can land a little behind the stop before)
  let floor = 0;
  for (let i = 0; i < stopKm.length; i++) {
    const v = stopKm[i];
    if (v === null) continue;
    stopKm[i] = Math.max(v, floor);
    floor = stopKm[i]!;
  }
  // stops without a place: share out the gap by timetable km, else evenly
  for (let i = 0; i < stops.length; i++) {
    if (stopKm[i] !== null) continue;
    let lo = i - 1;
    while (lo >= 0 && stopKm[lo] === null) lo--;
    let hi = i + 1;
    while (hi < stops.length && stopKm[hi] === null) hi++;
    if (lo < 0 || hi >= stops.length) continue;
    const a = stops[lo].km, b = stops[hi].km, x = stops[i].km;
    const t = a !== null && b !== null && x !== null && b > a ? (x - a) / (b - a) : (i - lo) / (hi - lo);
    stopKm[i] = stopKm[lo]! + (stopKm[hi]! - stopKm[lo]!) * Math.max(0, Math.min(1, t));
  }
  const kind: RouteKind = straight === 0 ? "tracks" : tracked === 0 ? "straight" : "mixed";
  return { points: simple.map((p) => [Math.round(p[0] * 1e5) / 1e5, Math.round(p[1] * 1e5) / 1e5] as LonLat), stopKm: stopKm.map((v) => (v === null ? null : Math.round(v * 100) / 100)), lengthKm: Math.round(lengthKm * 100) / 100, kind };
}
