// Copy of skrimfront src/lib/bullet (the game's rules), kept the same so the server can replay the daily level. Re-copy when the app rules change.
/**
 * Bullet Train Sprint — the station maker. Each station is made from its
 * line, its number in the line and a seed, so station 4,321 is the same for
 * everyone and 10,000 stations take no space. Something new arrives every 10
 * stations (a speed limit, a signal, a slope, two stops in a row …); every
 * 10th station is a challenge, every 100th a boss with more stops, and
 * station 1,000 is the line's finale. Each station's time to beat comes from
 * the careful driver (sim.ts), and the checker (checker.ts) proves the
 * careful driver can stop within a metre of every mark.
 */
import { hash, int, rng, type Rand } from '../arcade/rng.js';
import { carefulInputs, FPS, initState, step, withPar, type Goal, type Grade, type LineDef, type Signal, type Zone } from './sim.js';

export const LINE_SIZE = 1_000;
export type Thing = 'limit' | 'signal' | 'slope' | 'stops2' | 'rain' | 'tunnel' | 'night' | 'stops3' | 'junction';

const kmh = (k: number) => Math.round((k / 3.6) * 100) / 100;
/** each line's top speed (km/h) and the things it brings, in the order they arrive */
export const LINE_RULES: { top: number; things: Thing[]; rain?: boolean; night?: boolean; slopes?: boolean; tunnels?: boolean }[] = [
  { top: 250, things: ['limit', 'signal', 'slope', 'stops2', 'rain', 'stops3'] },
  { top: 280, things: ['limit', 'stops2', 'signal', 'rain', 'stops3', 'junction'] },
  { top: 300, things: ['limit', 'signal', 'stops2', 'slope', 'stops3', 'junction'] },
  { top: 280, things: ['limit', 'stops2', 'signal', 'slope', 'stops3', 'junction'] },
  { top: 260, things: ['tunnel', 'slope', 'limit', 'signal', 'stops2', 'stops3'], slopes: true, tunnels: true },
  { top: 280, things: ['limit', 'signal', 'stops2', 'slope', 'stops3', 'junction'], rain: true },
  { top: 300, things: ['limit', 'signal', 'stops2', 'slope', 'stops3', 'junction'], night: true },
  { top: 260, things: ['signal', 'junction', 'limit', 'stops2', 'slope', 'stops3'] },
  { top: 240, things: ['limit', 'slope', 'signal', 'stops2', 'tunnel', 'stops3'], slopes: true },
  { top: 320, things: ['limit', 'signal', 'slope', 'stops2', 'rain', 'stops3', 'junction', 'tunnel'] },
];

/** The things a line has by station `local` (one more every 10 stations, from station 11). */
export function thingsAt(line: number, local: number): Thing[] {
  const all = LINE_RULES[line - 1].things;
  const n = Math.min(all.length, Math.floor(Math.max(0, local - 1) / 10));
  return all.slice(0, n);
}

function goalFor(r: Rand, local: number, d: number): Goal {
  if (local % 100 === 0) return { kind: 'near', m: 1 };
  const k = local % 4;
  return k === 0 ? { kind: 'near', m: Math.max(0.8, Math.round((2.5 - d * 1.6) * 10) / 10) } : k === 1 ? { kind: 'time' } : k === 2 ? { kind: 'smooth' } : r() < 0.5 ? { kind: 'stop' } : { kind: 'near', m: 2 };
}

export function makeStation(line: number, local: number, seedOff = 0): LineDef {
  const r = rng(hash(`bullet:${line}:${local}:${seedOff}`));
  const rules = LINE_RULES[line - 1];
  const d = Math.min(1, local / LINE_SIZE);
  const things = thingsAt(line, local);
  const has = (t: Thing) => things.includes(t);
  const kind: LineDef['kind'] = local >= LINE_SIZE ? 'finale' : local % 100 === 0 ? 'boss' : local % 10 === 0 ? 'challenge' : 'normal';
  // how many stops: more with the stops2 / stops3 things, a boss has four, the finale five
  let nStops = 1;
  if (has('stops2') && r() < 0.25 + d * 0.2) nStops = 2;
  if (has('stops3') && r() < 0.1 + d * 0.15) nStops = 3;
  if (kind === 'challenge') nStops = Math.min(3, nStops + (r() < 0.5 ? 1 : 0));
  if (kind === 'boss') nStops = 3;
  if (kind === 'finale') nStops = 4;
  const top = kmh(rules.top - int(r, 0, 3) * 10);
  const stops: number[] = [];
  let x = 0;
  for (let i = 0; i < nStops; i++) { x += int(r, 8, 14 + Math.round(d * 5) - (nStops > 2 ? 2 : 0)) * 100; stops.push(x); }
  const end = x;
  // speed limits: curves and works between the stations
  const limits: Zone[] = [];
  if (has('limit')) {
    const n = int(r, 1, 1 + Math.round(d * 2) + (kind !== 'normal' ? 1 : 0));
    for (let i = 0; i < n; i++) {
      const from = int(r, 4, Math.max(5, Math.floor(end / 100) - 6)) * 100;
      const len = int(r, 3, 6 + Math.round(d * 4)) * 100;
      if (limits.some((z) => from < z.to + 300 && from + len > z.from - 300)) continue;
      limits.push({ from, to: from + len, limit: kmh(int(r, 9, 18) * 10) });
    }
    limits.sort((a, b) => a.from - b.from);
  }
  const grades: Grade[] = [];
  if (has('slope') || rules.slopes) {
    const n = int(r, 1, 2);
    for (let i = 0; i < n; i++) {
      const from = int(r, 2, Math.max(3, Math.floor(end / 100) - 8)) * 100, len = int(r, 6, 14) * 100;
      if (grades.some((g) => from < g.to && from + len > g.from)) continue;
      grades.push({ from, to: from + len, g: (r() < 0.5 ? -1 : 1) * Math.round((0.12 + r() * (0.15 + d * 0.15)) * 100) / 100 });
    }
  }
  const tunnels: { from: number; to: number }[] = [];
  if (has('tunnel') || rules.tunnels) {
    const from = int(r, 3, Math.max(4, Math.floor(end / 100) - 5)) * 100;
    tunnels.push({ from, to: from + int(r, 3, 9) * 100 });
  }
  const rain = !!rules.rain || (has('rain') && r() < 0.4);
  const night = !!rules.night;
  // signals: red until a little before or after a careful driver would get there, so a fast driver may have to wait for green
  const signals: Signal[] = [];
  if (has('signal')) {
    const plain = { id: 0, line, seed: seedOff, stops, limits, signals: [], grades, tunnels, rain, night, top, par: 0, goal: { kind: 'stop' } as Goal, kind };
    const reach = arrivals(plain);
    const n = has('junction') ? int(r, 1, 2 + Math.round(d * 2)) : 1;
    for (let i = 0; i < n; i++) {
      const at = int(r, 6, Math.max(7, Math.floor(end / 100) - 3)) * 100;
      if (stops.some((st) => Math.abs(st - at) < 250) || signals.some((sg) => Math.abs(sg.at - at) < 400)) continue;
      signals.push({ at, redUntil: Math.round(reach(at) * (0.8 + r() * 0.4)) });
    }
    signals.sort((p, q) => p.at - q.at);
  }
  const id = (line - 1) * LINE_SIZE + local;
  return withPar({ id, line, seed: seedOff, stops, limits, signals, grades, tunnels, rain, night, top, par: 0, goal: goalFor(r, local, d), kind });
}

/** When (seconds) the careful driver passes each point of a line with no signals. */
function arrivals(l: LineDef): (at: number) => number {
  // play the careful run again, noting the time at every 100 m
  const marks: number[] = [];
  const { inputs } = carefulInputs(l);
  const by = new Map<number, string[]>();
  for (const i of inputs) by.set(i.f, [...(by.get(i.f) ?? []), i.c]);
  const s = initState(l);
  while (!s.done) { step(l, s, by.get(s.f) ?? []); const k = Math.floor(s.x / 100); while (marks.length <= k) marks.push(s.f / FPS); }
  return (at) => marks[Math.min(marks.length - 1, Math.floor(at / 100))] ?? 60;
}
