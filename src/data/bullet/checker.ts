// Copy of skrimfront src/lib/bullet (the game's rules), kept the same so the server can replay the daily level. Re-copy when the app rules change.
/**
 * Bullet Train Sprint — the checker. The careful driver plays the station and
 * must stop within a metre of every mark inside the time to beat, so every
 * station can be won with all three stars. Stations it can't finish get
 * another seed (seeds.ts).
 */
import { carefulInputs, result, type LineDef } from './sim.js';

export interface Check { ok: boolean; stars: number }
export function check(l: LineDef): Check {
  const { state } = carefulInputs(l);
  const r = result(l, state);
  return { ok: r.won && r.worst <= 1 && r.secs <= l.par && (l.goal.kind !== 'smooth' || r.spills === 0), stars: r.stars };
}
