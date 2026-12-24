// Copied from the app (skrimfront src/lib/vanik). Keep the two in step:
// the server runs these same rules for games with friends.
/**
 * Vanik — the maps. Round 1 has the first Deccan plateau map: black-soil
 * country with cotton fields, jowar and handloom towns joined by cart roads,
 * and a river ferry. Neelgaon, Jowarwadi and Kalyani Haat stand on the
 * river. Every town is fictional.
 */
import { GOODS, type GoodId } from './goods.js';
import { hash, rng } from './rng.js';
import { regionOf } from './regions.js';
import type { Link, Town } from './sim.js';

export interface MapDef { id: string; region: number; towns: Town[]; links: Link[] }

const L = (id: number, a: number, b: number, cost: number, kind: Link['kind'] = 'cart'): Link => ({ id, a, b, kind, cost });

export const DECCAN_1: MapDef = {
  id: 'deccan-1',
  region: 1,
  towns: [
    { id: 0, name: 'tKapaspur', x: 2, y: 7, makes: ['kapas', 'jowar'], wants: { jowar: 2 } },
    { id: 1, name: 'tJowarwadi', x: 4.5, y: 8.5, makes: ['jowar'], wants: { kapas: 2, handloom: 1 }, river: true },
    { id: 2, name: 'tNeelgaon', x: 5, y: 5.5, makes: ['handloom', 'kapas'], wants: { jowar: 3, kapas: 2 }, river: true },
    { id: 3, name: 'tGhatpalli', x: 8, y: 6, makes: ['jowar'], wants: { handloom: 2, kapas: 3 } },
    { id: 4, name: 'tPattupeta', x: 7.5, y: 3, makes: ['handloom'], wants: { jowar: 3, kapas: 2 } },
    { id: 5, name: 'tBhimnagar', x: 3.5, y: 3, makes: ['kapas'], wants: { handloom: 2, jowar: 2 } },
    { id: 6, name: 'tSonapet', x: 1, y: 4, makes: ['jowar', 'handloom'], wants: { kapas: 3 } },
    { id: 7, name: 'tKalyaniHaat', x: 9.5, y: 8.5, makes: [], wants: { kapas: 3, jowar: 3, handloom: 2 }, river: true },
  ],
  links: [
    L(0, 0, 1, 20), L(1, 0, 2, 25), L(2, 1, 2, 20), L(3, 2, 3, 25), L(4, 2, 5, 20),
    L(5, 5, 6, 20), L(6, 0, 6, 25), L(7, 3, 4, 20), L(8, 4, 5, 30), L(9, 3, 7, 20),
    L(10, 1, 7, 35, 'boat'), L(11, 2, 4, 25),
  ],
};


// ---------------------------------------------------------------- the map maker


/** The age a map is set in: maps 1 to 4 Age 1, 5 to 7 Age 2, 8 to 10 Age 3. */
export const ageOfMap = (mapNo: number): 1 | 2 | 3 => (mapNo <= 4 ? 1 : mapNo <= 7 ? 2 : 3);

const cache = new Map<string, MapDef>();

/**
 * Map mapNo (1 to 10) of a region, made from a seed: 7 to 9 towns spread
 * over the plateau, joined so every town can be reached, two or three river
 * towns with boats between them, and goods made and wanted so every good
 * has somewhere to go.
 */
export function makeMap(region: number, mapNo: number): MapDef {
  if (region === 1 && mapNo === 1) return DECCAN_1;
  const key = `${region}-${mapNo}`;
  const hit = cache.get(key);
  if (hit) return hit;
  const reg = regionOf(region);
  const age = ageOfMap(mapNo);
  for (let attempt = 0; attempt < 40; attempt++) {
    const m = tryMap(region, mapNo, age, reg.goods.filter((g) => (GOODS[g].age ?? 1) <= age), reg.towns, reg.rivers, attempt);
    if (m) { cache.set(key, m); return m; }
  }
  throw new Error(`Map ${key} could not be made.`);
}

function tryMap(region: number, mapNo: number, age: number, goods: GoodId[], pool: string[], rivers: number, attempt: number): MapDef | null {
  const r = rng(hash(region, mapNo, 0x3a9, attempt));
  const n = 7 + Math.floor(r() * 3);
  // towns at least 2.2 apart
  const spots: { x: number; y: number }[] = [];
  for (let tries = 0; spots.length < n && tries < 400; tries++) {
    const x = 0.8 + r() * 9.2, y = 1 + r() * 8;
    if (spots.every((p) => Math.hypot(p.x - x, p.y - y) >= 2.2)) spots.push({ x: Math.round(x * 10) / 10, y: Math.round(y * 10) / 10 });
  }
  if (spots.length < n) return null;
  const names = [...pool];
  const towns: Town[] = spots.map((p, id) => ({ id, name: names.splice(Math.floor(r() * names.length), 1)[0], x: p.x, y: p.y, makes: [], wants: {} }));
  // roads: each town to its 2 nearest, then join any parts left apart
  const links: Link[] = [];
  const has = (a: number, b: number) => links.some((l) => (l.a === a && l.b === b) || (l.a === b && l.b === a));
  const dist = (a: number, b: number) => Math.hypot(towns[a].x - towns[b].x, towns[a].y - towns[b].y);
  const cost = (a: number, b: number) => Math.max(15, Math.round((10 + dist(a, b) * 5) / 5) * 5);
  for (const t of towns) {
    const near = towns.filter((o) => o.id !== t.id).sort((a, b) => dist(t.id, a.id) - dist(t.id, b.id)).slice(0, 2);
    for (const o of near) if (!has(t.id, o.id)) links.push({ id: links.length, a: t.id, b: o.id, kind: 'cart', cost: cost(t.id, o.id) });
  }
  for (;;) {
    const part = new Set<number>([0]);
    let grew = true;
    while (grew) { grew = false; for (const l of links) { if (part.has(l.a) !== part.has(l.b)) { part.add(l.a); part.add(l.b); grew = true; } } }
    if (part.size === n) break;
    let best: [number, number] | null = null;
    for (const a of part) for (const t of towns) if (!part.has(t.id) && (!best || dist(a, t.id) < dist(best[0], best[1]))) best = [a, t.id];
    links.push({ id: links.length, a: best![0], b: best![1], kind: 'cart', cost: cost(best![0], best![1]) });
  }
  // a river: the towns nearest a line across the map, with boats between them
  const angle = r() * Math.PI, cx = 5, cy = 5;
  const off = (t: Town) => Math.abs((t.x - cx) * Math.sin(angle) - (t.y - cy) * Math.cos(angle));
  const riverTowns = [...towns].sort((a, b) => off(a) - off(b)).slice(0, rivers).sort((a, b) => (a.x - cx) * Math.cos(angle) + (a.y - cy) * Math.sin(angle) - ((b.x - cx) * Math.cos(angle) + (b.y - cy) * Math.sin(angle)));
  for (const t of riverTowns) t.river = true;
  for (let i = 1; i < riverTowns.length; i++) {
    const a = riverTowns[i - 1].id, b = riverTowns[i].id;
    const l = links.find((x) => (x.a === a && x.b === b) || (x.a === b && x.b === a));
    if (l) l.kind = 'boat';
    else if (dist(a, b) < 5.5) links.push({ id: links.length, a, b, kind: 'boat', cost: cost(a, b) + 10 });
  }
  // one market town that makes nothing but wants a lot; the rest make 1 or 2 goods
  const market = Math.floor(r() * n);
  for (const t of towns) {
    if (t.id === market) continue;
    const k = 1 + (r() < 0.45 ? 1 : 0);
    const g = [...goods];
    for (let i = 0; i < k && g.length; i++) t.makes.push(g.splice(Math.floor(r() * g.length), 1)[0]);
  }
  for (const g of goods) if (!towns.some((t) => t.makes.includes(g))) towns[(market + 1 + goods.indexOf(g)) % n].makes.push(g);
  for (const t of towns) {
    const choices = goods.filter((g) => !t.makes.includes(g));
    const k = t.id === market ? Math.min(choices.length, 3) : Math.min(choices.length, 1 + Math.floor(r() * 2));
    for (let i = 0; i < k; i++) { const g = choices.splice(Math.floor(r() * choices.length), 1)[0]; t.wants[g] = 2 + Math.floor(r() * 2); }
  }
  // every good must be wanted by at least two towns, away from where it is made
  for (const g of goods) {
    let wanted = towns.filter((t) => (t.wants[g] ?? 0) > 0).length;
    for (const t of towns) { if (wanted >= 2) break; if (!t.makes.includes(g) && !t.wants[g]) { t.wants[g] = 2; wanted++; } }
    if (wanted < 2) return null;
  }
  void age;
  return { id: `r${region}-m${mapNo}`, region, towns, links };
}
