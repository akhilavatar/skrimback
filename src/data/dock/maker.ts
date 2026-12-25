// Copy of skrimfront src/lib/dock (Gaganyaan Docking's rules), kept the same so the server can replay the daily docking. Re-copy when the app rules change.
/**
 * Gaganyaan Docking — the docking maker. Each docking is made from its
 * mission, its number in the mission and a seed, so docking 4,321 is the
 * same for everyone and 10,000 dockings take no space. Dockings get harder
 * as you go: further out, more off to the side, already drifting, a port
 * that swings, panels and supply ships to keep clear of, less fuel, a weak
 * thruster. Something new arrives every 10 dockings. Every 10th is a
 * challenge, every 100th a boss. A docking is kept only if the careful pilot
 * (sim.ts) docks with 3 stars; otherwise the next seed is tried. The server
 * keeps a copy of these rules (skrimback src/data/dock/).
 */
import { hash, rng, type Rand } from '../arcade/rng.js';
import { carefulInputs, FPS, goalMet, result, type DockLevel, type Goal, type Panel } from './sim.js';
import { missionOf } from './missions.js';

export const PLACE_SIZE = 1_000;
export type Thing = 'side' | 'updown' | 'drift' | 'swing' | 'panels' | 'ships' | 'night' | 'lowfuel' | 'weak' | 'far';
const MISSION_THINGS: Thing[][] = [
  ['side', 'updown', 'drift', 'far'],
  ['side', 'updown', 'panels', 'far'],
  ['side', 'updown', 'drift', 'panels', 'far'],
  ['side', 'updown', 'swing', 'drift', 'far'],
  ['side', 'updown', 'night', 'drift', 'panels', 'far'],
  ['side', 'updown', 'ships', 'panels', 'drift', 'far'],
  ['side', 'updown', 'lowfuel', 'drift', 'swing', 'far'],
  ['side', 'updown', 'weak', 'drift', 'panels', 'far'],
  ['side', 'updown', 'panels', 'ships', 'swing', 'drift', 'far'],
  ['side', 'updown', 'drift', 'swing', 'panels', 'ships', 'lowfuel', 'weak', 'night', 'far'],
];
export function thingsAt(mission: number, local: number): Thing[] {
  const all = MISSION_THINGS[(mission - 1) % 10];
  return all.slice(0, Math.min(all.length, Math.floor(Math.max(0, local - 1) / 10)));
}
export function kindOfLocal(local: number): DockLevel['kind'] {
  return local >= PLACE_SIZE ? 'finale' : local % 100 === 0 ? 'boss' : local % 10 === 0 ? 'challenge' : 'normal';
}

const r1 = (r: Rand, a: number, b: number) => Math.round((a + (b - a) * r()) * 100) / 100;
const sign = (r: Rand) => (r() < 0.5 ? -1 : 1);

export function makeDocking(mission: number, local: number, seedOff = 0): DockLevel {
  const seed = hash(`dock:${mission}:${local}:${seedOff}`);
  const r = rng(seed ^ 0x1b873593);
  const kind = kindOfLocal(local);
  const has = (t: Thing) => thingsAt(mission, local).includes(t);
  const d = Math.min(1, local / PLACE_SIZE);
  const hard = Math.min(1, d + (kind === 'boss' || kind === 'finale' ? 0.3 : kind === 'challenge' ? 0.1 : 0) + r() * 0.1);
  const z = r1(r, 12 + hard * 10, 18 + hard * (has('far') ? 26 : 12));
  const x = has('side') ? sign(r) * r1(r, 1, 2 + hard * 4) : 0;
  const y = has('updown') ? sign(r) * r1(r, 0.5, 1 + hard * 3) : 0;
  const drift = has('drift') ? 0.02 + hard * 0.08 : 0;
  const start = { x, y, z, vx: drift ? sign(r) * r1(r, 0, drift) : 0, vy: drift ? sign(r) * r1(r, 0, drift * 0.7) : 0, vz: drift ? r1(r, -drift * 0.5, drift) : 0 };
  const panels: Panel[] = [];
  // panels and ships sit off the port's line, between you and the port, so you line up from the side first
  const safe = Math.max(4, z - 8);
  if (has('panels')) for (let i = 0; i < 1 + Math.round(hard * 2); i++) {
    const side = i % 2 ? -Math.sign(x || 1) : Math.sign(x || 1);
    panels.push({ kind: 'panel', x: side * r1(r, 2.2, 3.2), y: r1(r, -1.5, 1.5), z: r1(r, 4, safe), hx: r1(r, 1, 1.6), hy: 0.15, hz: r1(r, 1.5, 2.5) });
  }
  if (has('ships')) panels.push({ kind: 'ship', x: -Math.sign(x || 1) * r1(r, 3.2, 4), y: r1(r, -1, 1), z: r1(r, 5, safe), hx: 1, hy: 1, hz: 2.5 });
  const fuel = has('lowfuel') ? Math.round(32 + 10 * (1 - hard)) : 60;
  const swing = has('swing');
  const goals: Goal[] = [{ kind: 'gentle' }, { kind: 'centre' }, { kind: 'fuel', n: 0 }, { kind: 'time' }];
  const goal = kind === 'boss' || kind === 'finale' ? { kind: 'gentle' as const } : goals[Math.floor(r() * 4)];
  const m = missionOf(mission);
  return {
    id: (mission - 1) * PLACE_SIZE + local, part: mission, seed: seed % 100_000, start, fuel,
    swingA: swing ? r1(r, 0.4, 0.6 + hard * 0.8) : 0, swingT: swing ? Math.round(60 - hard * 20) : 0,
    weakRight: has('weak') ? r1(r, 0.45, 0.7) : 1, panels, night: has('night') || m.look === 'night', par: 120, goal, kind, look: m.look,
  };
}

/** Checks a docking and sets its time to beat and fuel goal; null unless the careful pilot docks with 3 stars. */
export function checked(l: DockLevel): DockLevel | null {
  const { state } = carefulInputs(l);
  if (state.outcome !== 'docked') return null;
  const par = Math.ceil((state.f / FPS) * 1.3) + 5;
  const fuelLeft = Math.floor((state.fuel * 100) / l.fuel);
  const out: DockLevel = { ...l, par, goal: l.goal.kind === 'fuel' ? { kind: 'fuel', n: Math.max(5, Math.floor((fuelLeft * 0.7) / 5) * 5) } : l.goal };
  return result(out, state).stars === 3 && goalMet(out, state) ? out : null;
}

export function dockingAt(mission: number, local: number, seedBase = 0): DockLevel {
  for (let off = seedBase; off < seedBase + 24; off++) { const c = checked(makeDocking(mission, local, off)); if (c) return c; }
  for (let off = seedBase; off < seedBase + 24; off++) { const c = checked(makeDocking(mission, Math.min(local, 9), off)); if (c) return { ...c, id: (mission - 1) * PLACE_SIZE + local, kind: kindOfLocal(local) }; }
  throw new Error(`No docking ${mission}:${local}`);
}
