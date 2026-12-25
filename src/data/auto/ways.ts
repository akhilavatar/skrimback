// Copy of skrimfront src/lib/auto (Auto Wala's rules), kept the same so the server can replay the daily shift. Re-copy when the app rules change.
/**
 * Auto Wala — building a way through the city on the shared road engine:
 * straight streets and corners, the passenger's kerb near the start and
 * their drop near the end, signals timed to be red (or green) as a careful
 * driver gets there, and people on zebra crossings timed the same way.
 */
import type { Seg } from '../road/track.js';
import { timed, arrivals } from '../road/place.js';
import { FPS, type Ahead, type Bump, type Oncoming, type RoadLevel, type Signal, type Standing } from '../road/sim.js';

export const kmh = (k: number) => Math.round((k / 3.6) * 100) / 100;
export const AUTO_TOP = kmh(45);
/** a straight street */
export const st = (len: number, g = 0): Seg => ({ len, k: 0, g });
/** a city corner: a quarter turn of radius r, right (+1) or left (−1) */
export const corner = (dir: 1 | -1, r = 14): Seg => ({ len: Math.round((r * 3.14159) / 2), k: Math.round((dir * 1_000_000) / r) / 1_000_000, g: 0 });

export interface WayPlan {
  segs: Seg[];
  /** signals at x: red when you get there (true) or green */
  signals?: { x: number; red: boolean }[];
  zebras?: { x: number; wait: number }[];
  ahead?: Ahead[];
  standing?: Standing[];
  bumps?: Bump[];
  oncoming?: { x: number; v: number; kind: Oncoming['kind'] }[];
  wet?: boolean;
  night?: boolean;
}

export const PICKUP_AT = 40;

export function makeWay(id: number, part: number, p: WayPlan): RoadLevel {
  const len = p.segs.reduce((a, s) => a + s.len, 0);
  let l: RoadLevel = {
    id, part, seed: id * 7 + part, segs: p.segs, oncoming: [], ahead: p.ahead ?? [], standing: p.standing ?? [], crossing: [], bumps: p.bumps ?? [],
    top: AUTO_TOP, grip: p.wet ? 4.2 : 6, wet: !!p.wet, mist: false, night: !!p.night, snow: false, par: 60, goal: { kind: 'safe' }, kind: 'normal',
    stops: [PICKUP_AT, len - 25], signals: [],
  };
  l = timed(l, { crossing: (p.zebras ?? []).map((z) => ({ x: z.x, wait: z.wait, kind: 'people' as const })), oncoming: p.oncoming });
  // signals one at a time, nearest first, each timed to the careful driver's arrival with the ones before it
  const sigs: Signal[] = [];
  for (const g of [...(p.signals ?? [])].sort((a, b) => a.x - b.x)) {
    const at = arrivals({ ...l, signals: sigs })[Math.floor(g.x)] ?? 0;
    const period = 16 * FPS, green = 8 * FPS;
    // red: the light turned red a second before you get there; green: it stays green a while yet
    const phase = g.red ? green + FPS : FPS;
    sigs.push({ at: g.x, period, green, off: (((phase - at) % period) + period) % period });
  }
  return { ...l, signals: sigs };
}
