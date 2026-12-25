// Copy of skrimfront src/lib/unbound (India Unbound round 19): keep in step with the app.
/**
 * India Unbound — the city maker. Each district of Mayanagri 2.0 is made in
 * code from rules, the same on every phone: a grid of main roads and lanes,
 * blocks of buildings that fit the district (chawls and shops in the Old
 * Market, glass towers in Tech Park, warehouses at the Docks), a sea face,
 * a creek or railway where the district has one, trees and street lamps, and
 * the Crime Branch office and the court. Distances are in metres.
 *
 * Case places are put on buildings that fit them (a tea stall on a stall, a
 * garage on a garage) and each gets a doorstep on the road, where the officer
 * goes to work the place.
 */
import { DISTRICTS, type District } from './districts.js';
import { rng, shuffle, type Rand } from './rng.js';
import type { PlaceKind } from './types.js';

export const CITY_SIZE = 600;
const MAIN_W = 16, LANE_W = 8;

export type BuildingKind =
  | 'chawl' | 'shop' | 'stall' | 'house' | 'tower' | 'office' | 'warehouse' | 'garage' | 'mill' | 'clinic' | 'hospital'
  | 'studio' | 'hotel' | 'bank' | 'school' | 'station' | 'hq' | 'court' | 'temple_free' | 'shed' | 'tea' | 'chemist' | 'market';

export interface Building { id: number; x: number; z: number; w: number; d: number; h: number; kind: BuildingKind; tint: number; /** the side facing a road: 0 +z, 1 -z, 2 +x, 3 -x */ face: number }
export interface Road { x1: number; z1: number; x2: number; z2: number; w: number; main: boolean }
export interface Rect { x0: number; z0: number; x1: number; z1: number }
/** A doorstep on the road in front of a building. */
export interface Spot { x: number; z: number; building: number; kind: BuildingKind }
export interface Node { id: number; x: number; z: number; links: number[] }
export interface CityMap {
  district: number;
  size: number;
  roads: Road[];
  buildings: Building[];
  water: Rect[];
  rail: Rect[];
  parks: Rect[];
  trees: { x: number; z: number; s: number }[];
  lamps: { x: number; z: number }[];
  spots: Spot[];
  nodes: Node[];
  hq: Spot;
  court: Spot;
  /** local train halts (2 or 3 per district) */
  stations: Spot[];
  /** where the land starts on the west (the sea or creek is west of it) */
  landX: number;
}

const LOOK_KINDS: Record<District['look'], [BuildingKind, number][]> = {
  market: [['chawl', 5], ['shop', 6], ['stall', 3], ['house', 2], ['tea', 2], ['garage', 1], ['chemist', 1], ['bank', 1]],
  tech: [['tower', 6], ['office', 5], ['shop', 2], ['tea', 1], ['hotel', 1], ['bank', 1], ['house', 1]],
  highway: [['garage', 5], ['shed', 3], ['warehouse', 3], ['shop', 2], ['tea', 2], ['house', 2], ['hotel', 1]],
  hospital: [['clinic', 3], ['chemist', 4], ['hospital', 1], ['house', 3], ['shop', 3], ['tea', 1], ['office', 1]],
  mills: [['mill', 3], ['chawl', 6], ['shed', 2], ['house', 2], ['shop', 2], ['tea', 1]],
  creek: [['shed', 4], ['house', 4], ['warehouse', 2], ['shop', 2], ['tea', 1], ['garage', 1]],
  film: [['studio', 4], ['office', 3], ['hotel', 2], ['shop', 3], ['house', 2], ['tea', 1], ['bank', 1]],
  docks: [['warehouse', 7], ['shed', 3], ['office', 2], ['tea', 1], ['garage', 1], ['shop', 1]],
  junction: [['chawl', 4], ['shop', 4], ['stall', 3], ['hotel', 2], ['tea', 2], ['house', 2], ['garage', 1]],
  city: [['tower', 5], ['office', 4], ['shop', 3], ['hotel', 2], ['bank', 1], ['chawl', 2], ['tea', 1]],
};
const HEIGHT: Record<BuildingKind, [number, number]> = {
  chawl: [10, 16], shop: [5, 9], stall: [3, 3.5], house: [5, 8], tower: [30, 70], office: [14, 28], warehouse: [9, 12], garage: [5, 6],
  mill: [12, 16], clinic: [8, 12], hospital: [18, 26], studio: [12, 16], hotel: [14, 24], bank: [10, 14], school: [8, 10], station: [8, 10],
  hq: [18, 18], court: [16, 16], temple_free: [6, 6], shed: [5, 7], tea: [3, 3.5], chemist: [5, 8], market: [4, 5],
};

function weighted(r: Rand, xs: [BuildingKind, number][]): BuildingKind {
  const total = xs.reduce((t, [, w]) => t + w, 0);
  let x = r() * total;
  for (const [k, w] of xs) { x -= w; if (x < 0) return k; }
  return xs[0][0];
}

/** Which buildings fit a case place. */
export const PLACE_FITS: Record<PlaceKind, BuildingKind[]> = {
  hq: ['hq'], court: ['court'], shop: ['shop', 'market', 'stall'], home: ['house', 'chawl'], office: ['office', 'tower', 'bank'], warehouse: ['warehouse', 'shed', 'mill'],
  chawl: ['chawl'], tea: ['tea', 'stall'], garage: ['garage', 'shed'], station: ['station'], dock: ['warehouse', 'shed'], clinic: ['clinic', 'hospital'],
  chemist: ['chemist', 'shop'], studio: ['studio', 'warehouse'], creek: ['shed'], site: ['shed', 'warehouse', 'mill'], market: ['market', 'stall', 'shop'],
  bank: ['bank', 'office'], hotel: ['hotel'], yard: ['shed', 'warehouse', 'garage'], school: ['school'], park: ['house', 'shop'],
};

const cache = new Map<number, CityMap>();

/** The map of a district (made once, then kept). */
export function cityOf(district: number): CityMap {
  let m = cache.get(district);
  if (!m) { m = makeCity(district); cache.set(district, m); }
  return m;
}

export function makeCity(district: number): CityMap {
  const D = DISTRICTS[district - 1];
  const r = rng(9_001 + district * 7_919);
  const S = CITY_SIZE;
  const water: Rect[] = [], rail: Rect[] = [], parks: Rect[] = [];
  // the sea face or creek on the west for districts by the water
  const seaside = D.look === 'market' || D.look === 'docks' || D.look === 'city' || D.look === 'film';
  const landX = seaside ? 70 : D.look === 'creek' ? 60 : 0;
  if (landX) water.push({ x0: -200, z0: -200, x1: landX - (seaside ? 14 : 8), z1: S + 200 });
  // main roads every ~150 m, lanes between them
  const xs: number[] = [], zs: number[] = [];
  for (let x = landX + 8; x <= S - 8; x += 50) xs.push(x);
  for (let z = 8; z <= S - 8; z += 50) zs.push(z);
  const mainX = (i: number) => i % 3 === 0, mainZ = (i: number) => i % 3 === 0;
  const roads: Road[] = [];
  xs.forEach((x, i) => roads.push({ x1: x, z1: zs[0], x2: x, z2: zs[zs.length - 1], w: mainX(i) ? MAIN_W : LANE_W, main: mainX(i) }));
  zs.forEach((z, i) => roads.push({ x1: xs[0], z1: z, x2: xs[xs.length - 1], z2: z, w: mainZ(i) ? MAIN_W : LANE_W, main: mainZ(i) }));
  // the promenade road along the sea face
  if (seaside) roads.push({ x1: landX - 6, z1: zs[0], x2: landX - 6, z2: zs[zs.length - 1], w: 10, main: true });
  // a railway across the junction and the city, south of the middle
  if (D.look === 'junction' || D.look === 'city') rail.push({ x0: xs[0], z0: zs[6] + 9, x1: xs[xs.length - 1], z1: zs[6] + 19 });
  // a creek inlet across the creek district
  if (D.look === 'creek') water.push({ x0: landX - 10, z0: zs[6] + 10, x1: xs[xs.length - 1] - 120, z1: zs[7] - 10 });
  const halfW = (i: number, main: (i: number) => boolean) => (main(i) ? MAIN_W : LANE_W) / 2;

  const buildings: Building[] = [];
  const spots: Spot[] = [];
  const trees: { x: number; z: number; s: number }[] = [];
  let id = 0;
  const kinds = LOOK_KINDS[D.look];
  // the Crime Branch office and the court sit on two fixed blocks
  const hqBlock = { i: 1, j: 1 }, courtBlock = { i: xs.length - 3, j: 2 };
  const marketBlock = D.look === 'market' || D.look === 'junction' ? { i: 4, j: 4 } : null;
  const stationBlock = D.look === 'junction' || D.look === 'city' ? { i: 5, j: 5 } : null;
  // local train halts near three corners of the district
  const halts = [{ i: 2, j: zs.length - 3 }, { i: xs.length - 3, j: zs.length - 3 }, { i: xs.length - 3, j: 5 }];
  for (let i = 0; i < xs.length - 1; i++) {
    for (let j = 0; j < zs.length - 1; j++) {
      const b: Rect = { x0: xs[i] + halfW(i, mainX) + 2, x1: xs[i + 1] - halfW(i + 1, mainX) - 2, z0: zs[j] + halfW(j, mainZ) + 2, z1: zs[j + 1] - halfW(j + 1, mainZ) - 2 };
      if (rail.some((q) => overlaps(b, q)) || water.some((q) => overlaps(b, q))) continue;
      const w = b.x1 - b.x0, d = b.z1 - b.z0;
      const add = (k: BuildingKind, x: number, z: number, bw: number, bd: number, face: number) => {
        const [h0, h1] = HEIGHT[k];
        const bl: Building = { id: id++, x, z, w: bw, d: bd, h: h0 + r() * (h1 - h0), kind: k, tint: Math.floor(r() * 4), face };
        buildings.push(bl);
        const sp = doorstep(bl);
        spots.push({ ...sp, building: bl.id, kind: k });
        return bl;
      };
      if (i === hqBlock.i && j === hqBlock.j) { add('hq', (b.x0 + b.x1) / 2, (b.z0 + b.z1) / 2, w * 0.8, d * 0.7, 0); continue; }
      if (i === courtBlock.i && j === courtBlock.j) { add('court', (b.x0 + b.x1) / 2, (b.z0 + b.z1) / 2, w * 0.8, d * 0.7, 0); continue; }
      if (stationBlock && i === stationBlock.i && j === stationBlock.j) { add('station', (b.x0 + b.x1) / 2, (b.z0 + b.z1) / 2, w * 0.9, d * 0.6, 0); continue; }
      if (halts.some((h) => h.i === i && h.j === j)) { add('station', (b.x0 + b.x1) / 2, b.z1 - 7, w * 0.8, 12, 0); continue; }
      if (marketBlock && i === marketBlock.i && j === marketBlock.j) {
        // the market square: rows of stalls
        for (let a = 0; a < 3; a++) for (let c = 0; c < 3; c++) add(a === 1 && c === 1 ? 'tea' : 'market', b.x0 + 6 + a * (w - 12) / 2, b.z0 + 6 + c * (d - 12) / 2, 6, 5, c === 0 ? 1 : 0);
        continue;
      }
      if (r() < 0.07) { parks.push(b); for (let k = 0; k < 6; k++) trees.push({ x: b.x0 + r() * w, z: b.z0 + r() * d, s: 0.8 + r() * 0.6 }); continue; }
      // a ring of lots: front row facing +z road and back row facing -z road
      const lots = Math.max(1, Math.floor(w / 13));
      const lw = w / lots;
      for (let k = 0; k < lots; k++) {
        const kind1 = weighted(r, kinds), kind2 = weighted(r, kinds);
        const dd = Math.min(d / 2 - 1, kind1 === 'stall' || kind1 === 'tea' ? 6 : 14);
        add(kind1, b.x0 + lw * (k + 0.5), b.z1 - dd / 2, lw - 1.5, dd, 0);
        const dd2 = Math.min(d / 2 - 1, kind2 === 'stall' || kind2 === 'tea' ? 6 : 14);
        add(kind2, b.x0 + lw * (k + 0.5), b.z0 + dd2 / 2, lw - 1.5, dd2, 1);
      }
    }
  }
  // street lamps along main roads, trees along the sea face
  const lamps: { x: number; z: number }[] = [];
  for (const rd of roads) if (rd.main) {
    const len = Math.hypot(rd.x2 - rd.x1, rd.z2 - rd.z1), n = Math.floor(len / 30);
    for (let k = 0; k <= n; k++) {
      const t = k / Math.max(1, n), x = rd.x1 + (rd.x2 - rd.x1) * t, z = rd.z1 + (rd.z2 - rd.z1) * t;
      const ox = rd.x1 === rd.x2 ? rd.w / 2 + 0.8 : 0, oz = rd.z1 === rd.z2 ? rd.w / 2 + 0.8 : 0;
      lamps.push({ x: x + ox, z: z + oz });
    }
  }
  if (seaside) for (let z = 20; z < S; z += 22) trees.push({ x: landX - 12, z, s: 1.1 });
  // the road graph: one node at every crossing
  const nodes: Node[] = [];
  const at = (i: number, j: number) => i * zs.length + j;
  xs.forEach((x, i) => zs.forEach((z, j) => nodes.push({ id: at(i, j), x, z, links: [] })));
  xs.forEach((_, i) => zs.forEach((_, j) => {
    const n = nodes[at(i, j)];
    if (i + 1 < xs.length) { n.links.push(at(i + 1, j)); nodes[at(i + 1, j)].links.push(n.id); }
    if (j + 1 < zs.length) { n.links.push(at(i, j + 1)); nodes[at(i, j + 1)].links.push(n.id); }
  }));
  const hq = spots.find((s) => s.kind === 'hq')!, court = spots.find((s) => s.kind === 'court')!;
  const stations = spots.filter((s) => s.kind === 'station');
  return { district, size: S, roads, buildings, water, rail, parks, trees, lamps, spots, nodes, hq, court, stations, landX };
}

function overlaps(a: Rect, b: Rect) { return a.x0 < b.x1 && a.x1 > b.x0 && a.z0 < b.z1 && a.z1 > b.z0; }

/** The point on the road in front of a building's door. */
function doorstep(b: Building): { x: number; z: number } {
  if (b.face === 0) return { x: b.x, z: b.z + b.d / 2 + 4 };
  if (b.face === 1) return { x: b.x, z: b.z - b.d / 2 - 4 };
  if (b.face === 2) return { x: b.x + b.w / 2 + 4, z: b.z };
  return { x: b.x - b.w / 2 - 4, z: b.z };
}

/** Is a circle of radius rad at (x, z) inside a building, the water or the railway? */
export function blocked(m: CityMap, x: number, z: number, rad = 0.4): boolean {
  if (x < -40 || z < -10 || x > m.size + 10 || z > m.size + 10) return true;
  if (onRoad(m, x, z)) return false; // roads cross the creek on bridges and the railway at crossings
  for (const w of m.water) if (x + rad > w.x0 && x - rad < w.x1 && z + rad > w.z0 && z - rad < w.z1) return true;
  for (const q of m.rail) if (x + rad > q.x0 && x - rad < q.x1 && z + rad > q.z0 && z - rad < q.z1) return true;
  for (const b of nearBuildings(m, x, z)) if (Math.abs(x - b.x) < b.w / 2 + rad && Math.abs(z - b.z) < b.d / 2 + rad) return true;
  return false;
}

/** Is the point on a road (or a bridge or crossing)? */
export function onRoad(m: CityMap, x: number, z: number): boolean {
  for (const rd of m.roads) {
    const h = rd.w / 2;
    if (rd.x1 === rd.x2) { if (Math.abs(x - rd.x1) <= h && z >= Math.min(rd.z1, rd.z2) - h && z <= Math.max(rd.z1, rd.z2) + h) return true; }
    else if (Math.abs(z - rd.z1) <= h && x >= Math.min(rd.x1, rd.x2) - h && x <= Math.max(rd.x1, rd.x2) + h) return true;
  }
  return false;
}

/** Buildings near a point, from a coarse grid (fast enough for every frame). */
const grids = new WeakMap<CityMap, Map<string, Building[]>>();
const CELL = 50;
export function nearBuildings(m: CityMap, x: number, z: number): Building[] {
  let g = grids.get(m);
  if (!g) {
    g = new Map();
    for (const b of m.buildings) {
      for (let cx = Math.floor((b.x - b.w / 2) / CELL); cx <= Math.floor((b.x + b.w / 2) / CELL); cx++)
        for (let cz = Math.floor((b.z - b.d / 2) / CELL); cz <= Math.floor((b.z + b.d / 2) / CELL); cz++) {
          const k = `${cx},${cz}`; const a = g.get(k); if (a) a.push(b); else g.set(k, [b]);
        }
    }
    grids.set(m, g);
  }
  return g.get(`${Math.floor(x / CELL)},${Math.floor(z / CELL)}`) ?? [];
}

/** Where each case place is: on a building that fits, chosen from the case seed so it's the same every time. */
export function placeCase(m: CityMap, places: { id: string; kind: PlaceKind }[], seed: number): Record<string, Spot> {
  const r = rng(seed * 31 + m.district);
  const used = new Set<number>();
  const out: Record<string, Spot> = {};
  const order = shuffle(r, m.spots.filter((s) => s.kind !== 'hq' && s.kind !== 'court'));
  const fitsOnly = (k: PlaceKind) => k === 'station';
  for (const p of places) {
    if (p.kind === 'hq') { out[p.id] = m.hq; continue; }
    if (p.kind === 'court') { out[p.id] = m.court; continue; }
    const fits = PLACE_FITS[p.kind] ?? [];
    let s = order.find((x) => !used.has(x.building) && fits.includes(x.kind));
    if (!s && !fitsOnly(p.kind)) s = order.find((x) => !used.has(x.building) && x.kind !== 'station');
    if (!s) s = order.find((x) => !used.has(x.building));
    if (!s) s = m.spots[0];
    used.add(s.building);
    out[p.id] = s;
  }
  return out;
}

/** The time of day a case happens at: 0 day, 1 evening, 2 night. */
export function timeOfDay(seed: number): 0 | 1 | 2 {
  const x = (seed * 2654435761) >>> 0;
  return (x % 10 < 5 ? 0 : x % 10 < 8 ? 1 : 2) as 0 | 1 | 2;
}

// ---------------------------------------------------------------- finding the way

/** The nearest road crossing to a point. */
export function nearestNode(m: CityMap, x: number, z: number): number {
  let best = 0, bd = Infinity;
  for (const n of m.nodes) { const d = (n.x - x) ** 2 + (n.z - z) ** 2; if (d < bd) { bd = d; best = n.id; } }
  return best;
}

/** A way along the roads from one point to another: road crossings, then the doorstep. */
export function findWay(m: CityMap, fx: number, fz: number, tx: number, tz: number): { x: number; z: number }[] {
  const a = nearestNode(m, fx, fz), b = nearestNode(m, tx, tz);
  const dist = new Map<number, number>([[a, 0]]), prev = new Map<number, number>();
  const open = new Set<number>([a]);
  const h = (id: number) => Math.hypot(m.nodes[id].x - m.nodes[b].x, m.nodes[id].z - m.nodes[b].z);
  while (open.size) {
    let cur = -1, cf = Infinity;
    for (const id of open) { const f = (dist.get(id) ?? Infinity) + h(id); if (f < cf) { cf = f; cur = id; } }
    if (cur === b) break;
    open.delete(cur);
    for (const nb of m.nodes[cur].links) {
      const nd = (dist.get(cur) ?? 0) + Math.hypot(m.nodes[nb].x - m.nodes[cur].x, m.nodes[nb].z - m.nodes[cur].z);
      if (nd < (dist.get(nb) ?? Infinity)) { dist.set(nb, nd); prev.set(nb, cur); open.add(nb); }
    }
  }
  const way: { x: number; z: number }[] = [];
  for (let c: number | undefined = b; c !== undefined; c = prev.get(c)) { way.unshift({ x: m.nodes[c].x, z: m.nodes[c].z }); if (c === a) break; }
  // skip a first crossing that is behind us when the next is closer
  if (way.length > 1 && Math.hypot(way[1].x - fx, way[1].z - fz) < Math.hypot(way[1].x - way[0].x, way[1].z - way[0].z)) way.shift();
  way.push({ x: tx, z: tz });
  return way;
}

/** Length of a way in metres. */
export function wayLength(fx: number, fz: number, way: { x: number; z: number }[]): number {
  let d = 0, px = fx, pz = fz;
  for (const p of way) { d += Math.hypot(p.x - px, p.z - pz); px = p.x; pz = p.z; }
  return d;
}

/** A train ride between two halts: about 15 m a second plus a minute at the platform. */
export const trainSeconds = (a: Spot, b: Spot) => Math.round(60 + Math.hypot(a.x - b.x, a.z - b.z) / 15);
