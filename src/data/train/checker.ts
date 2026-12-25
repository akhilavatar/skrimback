// Copy of skrimfront src/lib/train (Local Train Rush rules), kept the same so the server can replay the daily rush. Re-copy when the app rules change.
/**
 * Local Train Rush — the checker. It plays a station as a careful commuter,
 * with walking and the squeeze only (the first moves), and proves you can get
 * in and meet the goal. Stations it can't finish get another seed (seeds.ts).
 */
import { carefulInputs, goalMet, result, type StationDef } from './sim.js';

export interface Check { ok: boolean; stars: number; goal: boolean }
export function check(s: StationDef): Check {
  // try kindly first (needed for a kindness goal), then straight in
  for (const kind of s.goal.kind === 'kind' ? [true] : [true, false]) {
    const { state } = carefulInputs(s, kind);
    const r = result(s, state);
    if (r.won && goalMet(s, state)) return { ok: true, stars: r.stars, goal: true };
  }
  return { ok: false, stars: 0, goal: false };
}
