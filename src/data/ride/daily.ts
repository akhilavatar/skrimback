// Copy of skrimfront src/lib/ghat (Ghat Road Rider's rules), kept the same so the server can replay the daily ride. Re-copy when the app rules change.
/**
 * Ghat Road Rider — the daily ride and the weekly challenge: the same ride
 * for everyone in India (a new one at 6 AM IST each day, and each Monday for
 * the week), made from the date and checked by the checker. The server keeps
 * a copy of these rules (skrimback src/data/ride/) and replays the moves you
 * send to check your score.
 */
import { hash } from '../arcade/rng.js';
import { decodeInputs, type Input } from '../arcade/inputs.js';
import { MAX_FRAMES, type RoadLevel } from '../road/sim.js';
import { rideAt } from './maker.js';

/** The day's ride: from one of the made routes, never a boss. */
export function dailyRide(day: string, made: number): RoadLevel {
  const h = hash(`ride-daily:${day}`);
  const route = 1 + (h % Math.max(1, made));
  let local = 150 + (Math.floor(h / 7) % 600);
  if (local % 10 === 0) local++;
  return { ...rideAt(route, local, 100), id: 0 };
}

/** This week's challenge (from Monday 6 AM IST): a challenge ride, the same for everyone. */
export function weeklyRide(week: string, made: number): RoadLevel {
  const h = hash(`ride-weekly:${week}`);
  const route = 1 + (h % Math.max(1, made));
  const local = 200 + (Math.floor(h / 11) % 70) * 10;
  return { ...rideAt(route, local, 200), id: 0 };
}

/** The recorded moves as the server reads them: g (gas), n (coast), b (brake), l, c, r (steer). */
export function decode(s: string): Input[] | null { return decodeInputs(s, MAX_FRAMES, (c) => c.length === 1 && 'gnblcr'.includes(c)); }
