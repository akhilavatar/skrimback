// Copy of skrimfront src/lib/park (Gaadi Park Karo's rules), kept the same so the server can replay the daily spot. Re-copy when the app rules change.
/**
 * Gaadi Park Karo — the daily spot and the weekly challenge: the same spot
 * for everyone in India (a new one at 6 AM IST each day, and each Monday for
 * the week), made from the date and checked by the checker. The server keeps
 * a copy of these rules (skrimback src/data/park/) and replays the moves you
 * send to check your score.
 */
import { hash } from '../arcade/rng.js';
import { decodeInputs, type Input } from '../arcade/inputs.js';
import { MAX_FRAMES, type ParkLevel } from './sim.js';
import { spotAt } from './maker.js';

/** The day's spot: from one of the made places, never a boss. */
export function dailySpot(day: string, made: number): ParkLevel {
  const h = hash(`park-daily:${day}`);
  const place = 1 + (h % Math.max(1, made));
  let local = 150 + (Math.floor(h / 7) % 600);
  if (local % 10 === 0) local++;
  return { ...spotAt(place, local, 100), id: 0 };
}

/** This week's challenge (from Monday 6 AM IST): a challenge spot, the same for everyone. */
export function weeklySpotOf(week: string, made: number): ParkLevel {
  const h = hash(`park-weekly:${week}`);
  const place = 1 + (h % Math.max(1, made));
  const local = 200 + (Math.floor(h / 11) % 70) * 10;
  return { ...spotAt(place, local, 200), id: 0, kind: 'challenge' };
}

/** The recorded moves as the server reads them: f, v (gear), g, n, b (gas, coast, brake), l, r, z, c (the wheel). */
export function decode(s: string): Input[] | null { return decodeInputs(s, MAX_FRAMES, (c) => c.length === 1 && 'fvgnblrzc'.includes(c)); }
