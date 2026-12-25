// Copy of skrimfront src/lib/auto (Auto Wala's rules), kept the same so the server can replay the daily shift. Re-copy when the app rules change.
/**
 * Auto Wala — the daily shift and the weekly challenge: the same shift for
 * everyone in India (a new one at 6 AM IST each day, and each Monday for the
 * week), made from the date and checked by the checker. The server keeps a
 * copy of these rules (skrimback src/data/auto/) and replays the moves you
 * send to check your score.
 */
import { hash } from '../arcade/rng.js';
import { decodeInputs, type Input } from '../arcade/inputs.js';
import { MAX_FRAMES, type AutoLevel } from './sim.js';
import { shiftAt } from './maker.js';

/** The day's shift: from one of the made cities, never a boss. */
export function dailyShift(day: string, made: number): AutoLevel {
  const h = hash(`auto-daily:${day}`);
  const city = 1 + (h % Math.max(1, made));
  let local = 150 + (Math.floor(h / 7) % 600);
  if (local % 10 === 0) local++;
  return { ...shiftAt(city, local, 100), id: 0 };
}

/** This week's challenge (from Monday 6 AM IST): a challenge shift, the same for everyone. */
export function weeklyShift(week: string, made: number): AutoLevel {
  const h = hash(`auto-weekly:${week}`);
  const city = 1 + (h % Math.max(1, made));
  const local = 200 + (Math.floor(h / 11) % 70) * 10;
  return { ...shiftAt(city, local, 200), id: 0 };
}

/** The recorded moves as the server reads them: w0 or w1 (a way), g, n, b (gas, coast, brake), l, c, r (steer). */
export function decode(s: string): Input[] | null { return decodeInputs(s, MAX_FRAMES, (c) => c === 'w0' || c === 'w1' || (c.length === 1 && 'gnblcr'.includes(c))); }
