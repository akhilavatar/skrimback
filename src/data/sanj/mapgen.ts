/**
 * Sanjeevani — district maps made from a seed, and the paths the bot (and
 * team-mates) walk along. A map is a street block: houses and shops along the
 * top and bottom, the settlement's chai stall and gate on the left, and carts,
 * crates, parked autos and trees in the street. Every open spot can be
 * reached from the start: a new box that would cut the street in two is
 * left out.
 */
import { rng } from './rng.js';
import { inBox, type Block, type MapDef, type Spot } from './engine.js';
import { hypot } from './dmath.js';

const CLEAR = 0.42;

/** Cells of 1 x 1; a cell is open when a survivor can stand in its middle. */
export interface Grid { w: number; h: number; open: Uint8Array }
export function gridOf(m: MapDef): Grid {
  const w = Math.floor(m.w), h = Math.floor(m.h);
  const open = new Uint8Array(w * h);
  for (let z = 0; z < h; z++) for (let x = 0; x < w; x++) {
    const cx = x + 0.5, cz = z + 0.5;
    open[z * w + x] = m.blocks.some((b) => inBox(b, cx, cz, CLEAR)) ? 0 : 1;
  }
  return { w, h, open };
}
const cellOf = (g: Grid, p: Spot) => Math.max(0, Math.min(g.h - 1, Math.floor(p.z))) * g.w + Math.max(0, Math.min(g.w - 1, Math.floor(p.x)));

/** Distances (in cells) from one cell to every open cell; -1 = can't get there. */
export function distances(g: Grid, from: Spot): Int16Array {
  const d = new Int16Array(g.w * g.h).fill(-1);
  const q = new Int32Array(g.w * g.h);
  let start = cellOf(g, from);
  if (!g.open[start]) {
    // standing at the edge of a box: start from the nearest open cell
    let best = -1, bd = 1e9;
    for (let i = 0; i < g.open.length; i++) if (g.open[i]) { const x = i % g.w + 0.5, z = Math.floor(i / g.w) + 0.5, dd = hypot(x - from.x, z - from.z); if (dd < bd) { bd = dd; best = i; } }
    if (best < 0) return d;
    start = best;
  }
  let qh = 0, qt = 0;
  d[start] = 0; q[qt++] = start;
  while (qh < qt) {
    const c = q[qh++], x = c % g.w, z = (c - x) / g.w;
    const nb = [x > 0 ? c - 1 : -1, x < g.w - 1 ? c + 1 : -1, z > 0 ? c - g.w : -1, z < g.h - 1 ? c + g.w : -1];
    for (const n of nb) if (n >= 0 && g.open[n] && d[n] < 0) { d[n] = d[c] + 1; q[qt++] = n; }
  }
  return d;
}

/** Where to walk next to get from `from` to `to`: the middle of the next cell on the shortest way, or `to` itself when nothing is in between. */
export function waypoint(g: Grid, from: Spot, to: Spot, field?: Int16Array): Spot {
  const dist = field ?? distances(g, to);
  const c = cellOf(g, from);
  if (hypot(to.x - from.x, to.z - from.z) < 1.2) return to;
  const x = c % g.w, z = (c - x) / g.w;
  let best = -1, bd = dist[c] >= 0 ? dist[c] : 1e9;
  for (const [dx, dz] of [[1, 0], [-1, 0], [0, 1], [0, -1], [1, 1], [1, -1], [-1, 1], [-1, -1]]) {
    const nx = x + dx, nz = z + dz;
    if (nx < 0 || nz < 0 || nx >= g.w || nz >= g.h) continue;
    const n = nz * g.w + nx;
    if (!g.open[n] || dist[n] < 0) continue;
    // no cutting corners past a box
    if (dx && dz && (!g.open[z * g.w + nx] || !g.open[nz * g.w + x])) continue;
    const v = dist[n] + (dx && dz ? 0.4 : 0);
    if (v < bd) { bd = v; best = n; }
  }
  if (best < 0) return to;
  return { x: (best % g.w) + 0.5, z: Math.floor(best / g.w) + 0.5 };
}

/** How a region's streets look: a city lane, a village, a delta by the water, the hills, the desert, farmland, tea gardens or the mountains. */
export type Look = 'city' | 'village' | 'delta' | 'ghat' | 'desert' | 'farm' | 'tea' | 'himalaya';
export interface MapStyle { w: number; h: number; clutter: number; water?: boolean; look?: Look }
const LOOK: Record<Look, { gap: number; shop: number; clutter: Block['kind'][]; water?: boolean }> = {
  city: { gap: 0.35, shop: 0.4, clutter: ['cart', 'crates', 'auto', 'tree', 'crates', 'cart'] },
  village: { gap: 0.6, shop: 0.15, clutter: ['tree', 'tree', 'crates', 'cart', 'wall'] },
  delta: { gap: 0.55, shop: 0.2, clutter: ['tree', 'crates', 'cart', 'tree'], water: true },
  ghat: { gap: 0.5, shop: 0.2, clutter: ['tree', 'tree', 'wall', 'crates'] },
  desert: { gap: 0.7, shop: 0.25, clutter: ['wall', 'crates', 'cart', 'wall'] },
  farm: { gap: 0.6, shop: 0.1, clutter: ['crates', 'cart', 'tree', 'wall', 'crates'] },
  tea: { gap: 0.55, shop: 0.15, clutter: ['tree', 'tree', 'tree', 'crates'] },
  himalaya: { gap: 0.55, shop: 0.2, clutter: ['tree', 'wall', 'wall', 'crates'] },
};

/** A street block from a seed. */
export function makeMap(seed: number, style: MapStyle = { w: 22, h: 14, clutter: 10 }): MapDef {
  const r = rng(seed * 2654435761 + 17);
  const { w, h } = style;
  const look = LOOK[style.look ?? 'city'];
  const blocks: Block[] = [];
  // houses and shops along the top and the bottom, with gaps (lanes) between them
  for (const top of [true, false]) {
    let x = 5;
    while (x < w - 1) {
      const bw = 2 + Math.floor(r() * 3), depth = 1.6 + r() * 0.8;
      const x1 = Math.min(w, x + bw);
      blocks.push(top ? { x0: x, z0: 0, x1, z1: depth, kind: r() < look.shop ? 'shop' : 'house' } : { x0: x, z0: h - depth, x1, z1: h, kind: r() < look.shop ? 'shop' : 'house' });
      x = x1 + (r() < look.gap ? 1.4 : 0);
    }
  }
  // the settlement: a wall behind the chai stall
  blocks.push({ x0: 0, z0: 0, x1: 4.5, z1: 1.2, kind: 'wall' }, { x0: 0, z0: h - 1.2, x1: 4.5, z1: h, kind: 'wall' });
  const safe: Block = { x0: 0.4, z0: h / 2 - 2, x1: 3.6, z1: h / 2 + 2, kind: 'shop' };
  const start: Spot = { x: 4.6, z: h / 2 };
  const m: MapDef = { w, h, blocks, safe, start };
  // things in the street, keeping every open spot reachable
  const kinds = look.clutter;
  let placed = 0;
  for (let tries = 0; tries < 200 && placed < style.clutter; tries++) {
    const kind = kinds[Math.floor(r() * kinds.length)];
    const bw = kind === 'auto' ? 1.6 : kind === 'tree' ? 0.9 : kind === 'cart' ? 1.4 : 1 + r() * 0.8;
    const bh = kind === 'auto' ? 1 : kind === 'tree' ? 0.9 : kind === 'cart' ? 0.9 : 1 + r() * 0.6;
    const x0 = 6.5 + r() * (w - 8 - bw), z0 = 2.8 + r() * (h - 5.6 - bh);
    const b: Block = { x0, z0, x1: x0 + bw, z1: z0 + bh, kind };
    if (inBox(safe, x0, z0, 3) || hypot(x0 - start.x, z0 - start.z) < 2.5) continue;
    if (blocks.some((o) => o.x0 < b.x1 + 1 && o.x1 > b.x0 - 1 && o.z0 < b.z1 + 1 && o.z1 > b.z0 - 1)) continue;
    blocks.push(b);
    if (!allConnected(m)) { blocks.pop(); continue; }
    placed++;
  }
  if (style.water || look.water) {
    // a pond or a flooded stretch, across part of the street
    const x0 = w * 0.55, z0 = h * 0.38;
    const b: Block = { x0, z0, x1: x0 + 2.4, z1: z0 + 1.6, kind: 'water' };
    blocks.push(b);
    if (!allConnected(m)) blocks.pop();
  }
  return m;
}

function allConnected(m: MapDef): boolean {
  const g = gridOf(m);
  const d = distances(g, m.start);
  for (let i = 0; i < g.open.length; i++) if (g.open[i] && d[i] < 0) return false;
  return true;
}

/** Open spots on the map at least `minFromStart` cells' walk from the start, spread apart, in a seeded order. */
export function openSpots(m: MapDef, seed: number, n: number, minFromStart = 6, apart = 2.2, avoid: Spot[] = []): Spot[] {
  const g = gridOf(m), d = distances(g, m.start);
  const r = rng(seed * 40503 + 7);
  const cells: number[] = [];
  for (let i = 0; i < g.open.length; i++) if (g.open[i] && d[i] >= minFromStart) cells.push(i);
  for (let i = cells.length - 1; i > 0; i--) { const j = Math.floor(r() * (i + 1)); [cells[i], cells[j]] = [cells[j], cells[i]]; }
  const out: Spot[] = [];
  for (const c of cells) {
    const p = { x: (c % g.w) + 0.5, z: Math.floor(c / g.w) + 0.5 };
    if ([...out, ...avoid].some((q) => hypot(q.x - p.x, q.z - p.z) < apart)) continue;
    out.push(p);
    if (out.length >= n) break;
  }
  return out;
}
